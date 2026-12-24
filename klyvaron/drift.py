"""Online concept-drift detection: CUSUM + self-adapting dynamic threshold.

The detector maintains:
  * ``sigma``   — an EWMA of ``|residual|``, a robust, always-current scale
                  estimate (no batch statistics, no ML weights).
  * ``threshold`` = ``base + k * sigma`` — a *dynamic* threshold that tracks the
                  current noise floor and is therefore robust to slow drift.
  * two one-sided CUSUM accumulators (positive / negative) that integrate
                  sustained deviations.

When a CUSUM accumulator crosses its control ``limit`` the detector declares a
concept-drift event, *adapts* (raises ``base`` so a genuine persistent shift does
not keep tripping alarms), resets the accumulators, and returns a plain-language
``reason`` so the event is explainable.
"""

from __future__ import annotations

__all__ = ["Cusum", "DynamicThreshold"]


class Cusum:
    """Two-sided cumulative-sum chart for sustained deviation from zero.

    ``slack`` lets small benign wobble be ignored; ``limit`` is the control
    boundary that triggers a drift declaration.
    """

    def __init__(self, limit: float = 4.0, slack: float = 0.0):
        if limit <= 0:
            raise ValueError("limit must be positive")
        self.limit = float(limit)
        self.slack = float(slack)
        self.pos = 0.0
        self.neg = 0.0

    def update(self, residual: float):
        self.pos = max(0.0, self.pos + (residual - self.slack))
        self.neg = max(0.0, self.neg - (residual + self.slack))
        return self.pos, self.neg

    def exceeded(self) -> bool:
        return self.pos > self.limit or self.neg > self.limit

    def reset(self):
        self.pos = 0.0
        self.neg = 0.0


class DynamicThreshold:
    """Self-tuning threshold around an adaptive scale estimate.

    `update(residual)` returns a dict describing the new state and, when a drift
    is detected, the *before/after* of the adaptation plus a human-readable
    ``reason``. This is the "why did the threshold move" payload consumed by the
    anomaly scorer and the memory layer.
    """

    def __init__(
        self,
        base: float = 1.0,
        k: float = 3.0,
        alpha: float = 0.05,
        limit: float = 4.0,
        slack: float = 0.0,
        adapt_factor: float = 1.3,
        max_base: float = 12.0,
    ):
        if base <= 0:
            raise ValueError("base must be positive")
        if k <= 0:
            raise ValueError("k must be positive")
        if not 0.0 < alpha <= 1.0:
            raise ValueError("alpha must be in (0, 1]")
        self.base = float(base)
        self.k = float(k)
        self.alpha = float(alpha)
        self.limit = float(limit)
        self.slack = float(slack)
        self.adapt_factor = float(adapt_factor)
        self.max_base = float(max_base)

        self.sigma = 0.0
        self.cusum = Cusum(limit=self.limit, slack=self.slack)
        self.n_seen = 0  # samples observed since last adaptation (for cards)

    def threshold(self) -> float:
        return self.base + self.k * self.sigma

    def seed(self, *, sigma: float | None = None, base: float | None = None) -> None:
        """Cold-start calibration hook.

        Seed the scale estimate (``sigma``) from observed baseline variability so
        the very first live threshold is sensible instead of collapsing to the
        floor. ``base`` optionally lifts the floor for naturally-noisy channels.
        """
        if sigma is not None:
            self.sigma = float(sigma)
        if base is not None:
            self.base = min(float(base), self.max_base)
        self.n_seen = 0

    def update(self, residual: float):
        residual = float(residual)

        # Robust, always-current scale: EWMA of |residual| (≈ MAD/1.4826 for
        # symmetric noise, but we avoid the constant and keep it monotonic).
        if self.sigma == 0.0:
            self.sigma = abs(residual) if residual != 0.0 else 1e-3
        else:
            self.sigma = (1.0 - self.alpha) * self.sigma + self.alpha * abs(residual)

        threshold = self.threshold()
        pos, neg = self.cusum.update(residual)
        self.n_seen += 1

        drift = False
        reason = ""
        base_before = self.base
        sigma_before = self.sigma
        threshold_before = threshold
        trigger = None
        if self.cusum.exceeded():
            drift = True
            trigger = "positive" if pos > self.limit else "negative"
            mag = max(pos, neg)
            new_base = min(self.max_base, self.base * self.adapt_factor)
            reason = (
                f"CUSUM {trigger} accumulator {mag:.3f} exceeded control limit "
                f"{self.limit:.3f}; adaptive sigma={self.sigma:.3f}; base threshold "
                f"raised {self.base:.3f}->{new_base:.3f} to avoid alarm fatigue while "
                f"retaining sensitivity to genuine shifts."
            )
            self.base = new_base
            self.cusum.reset()
            self.n_seen = 0
            threshold = self.threshold()

        return {
            "sigma": self.sigma,
            "threshold": threshold,
            "cusum_pos": pos,
            "cusum_neg": neg,
            "drift": drift,
            "reason": reason,
            "base_before": base_before,
            "base_after": self.base,
            # Structured fields for the "Why I Adapted" card (backward compatible):
            "trigger": trigger,
            "sigma_before": sigma_before,
            "sigma_after": self.sigma,
            "threshold_before": threshold_before,
            "threshold_after": threshold,
            "n_since_adapt": self.n_seen,
        }
