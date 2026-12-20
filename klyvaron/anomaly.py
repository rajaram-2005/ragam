"""Deterministic anomaly scorer + explanation text.

The score is deliberately simple and fully explainable:

    score = |residual| / threshold

so ``score > 1`` means the observation sits outside the current (adaptive)
control band. Severity bands make downstream routing trivial.
"""

from __future__ import annotations

__all__ = ["score_event", "severity_of"]

OK = "ok"
WARNING = "warning"
CRITICAL = "critical"


def severity_of(score: float, is_anomaly: bool) -> str:
    if not is_anomaly:
        return OK
    return CRITICAL if score > 2.0 else WARNING


def score_event(residual: float, threshold: float):
    """Return ``(score, is_anomaly, severity)`` for a residual vs threshold."""
    if threshold <= 0:
        threshold = 1e-9
    score = abs(residual) / threshold
    is_anomaly = score > 1.0
    return score, is_anomaly, severity_of(score, is_anomaly)


def explain(
    channel: str,
    *,
    value: float,
    forecast: float,
    residual: float,
    threshold: float,
    score: float,
    is_anomaly: bool,
    drift: bool,
    drift_reason: str,
) -> str:
    if is_anomaly:
        text = (
            f"Anomaly on '{channel}': observed {value:.3f} vs forecast "
            f"{forecast:.3f} (residual {residual:+.3f}) exceeds dynamic threshold "
            f"{threshold:.3f} (score {score:.2f}, {severity_of(score, is_anomaly)})."
        )
    else:
        text = (
            f"Nominal on '{channel}': residual {residual:+.3f} within dynamic "
            f"threshold {threshold:.3f} (score {score:.2f})."
        )
    if drift:
        text += " " + drift_reason
    return text
