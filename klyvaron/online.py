"""Online smoothing / next-step prediction (no ML, pure Python).

Two estimators are provided:

* ``Ewma``            — single-parameter exponential smoothing (level only).
* ``HoltWinters``     — damped additive Holt-Winters with optional seasonality.
                       ``season_length = 1`` degenerates to damped Holt's linear
                       trend, which is what the drift replay test exercises.

Both update state *in place* on every call, so they are genuinely online: they
never revisit past samples and use O(1) memory per channel.
"""

from __future__ import annotations

__all__ = ["Ewma", "HoltWinters"]


class Ewma:
    """Exponentially Weighted Moving Average (level-only smoothing)."""

    def __init__(self, alpha: float = 0.3, level: float | None = None):
        if not 0.0 < alpha <= 1.0:
            raise ValueError("alpha must be in (0, 1]")
        self.alpha = alpha
        self.level = float(level) if level is not None else 0.0
        self._seeded = level is not None
        self.n = 0

    def update(self, value: float):
        value = float(value)
        if not self._seeded:
            self.level = value
            self._seeded = True
        else:
            self.level = self.alpha * value + (1.0 - self.alpha) * self.level
        self.n += 1
        residual = value - self.level
        return self.level, residual

    def predict_next(self) -> float:
        return self.level

    def seed(self, values: Sequence[float]) -> None:
        """Cold-start the level from a calibration window (no scoring yet).

        Sets the level to the window mean so the *first* live reading after
        calibration is not flagged as an anomaly simply because the model had
        no baseline. This is the engine half of Auto-Baseline Calibration.
        """
        if not values:
            return
        self.level = sum(values) / len(values)
        self._seeded = True
        self.n = len(values)


class HoltWinters:
    """Online damped additive Holt-Winters.

    State updated with the standard additive recursions. ``phi`` damps the trend
    so long-horizon forecasts do not run away. Initialisation uses the first
    ``season_length`` observations to centre the seasonal indices.
    """

    def __init__(
        self,
        alpha: float = 0.3,
        beta: float = 0.05,
        gamma: float = 0.1,
        season_length: int = 12,
        phi: float = 0.98,
    ):
        if not 0.0 < alpha <= 1.0:
            raise ValueError("alpha must be in (0, 1]")
        if not 0.0 <= beta <= 1.0:
            raise ValueError("beta must be in [0, 1]")
        if not 0.0 <= gamma <= 1.0:
            raise ValueError("gamma must be in [0, 1]")
        if season_length < 1:
            raise ValueError("season_length must be >= 1")
        if not 0.0 < phi <= 1.0:
            raise ValueError("phi must be in (0, 1]")

        self.alpha = alpha
        self.beta = beta
        self.gamma = gamma
        self.m = season_length
        self.phi = phi

        self.level = 0.0
        self.trend = 0.0
        self.seasonals: list[float] = []
        self._boot: list[float] = []
        self.t = 0
        self.forecast = 0.0
        self.residual = 0.0
        self._initialised = False

    def update(self, value: float):
        value = float(value)
        self.t += 1

        # Bootstrap: accumulate the first season, then centre it.
        if not self._initialised:
            self._boot.append(value)
            self.level = value
            self.forecast = value
            self.residual = 0.0
            if len(self._boot) >= self.m:
                avg = sum(self._boot) / self.m
                self.seasonals = [s - avg for s in self._boot]
                self.level = avg
                self.trend = 0.0
                self._initialised = True
            return self.forecast, self.residual

        idx = (self.t - 1) % self.m
        forecast = self.level + self.phi * self.trend + self.seasonals[idx]
        residual = value - forecast
        last_level = self.level
        self.level = self.alpha * (value - self.seasonals[idx]) + (1.0 - self.alpha) * (
            self.level + self.phi * self.trend
        )
        self.trend = self.beta * (self.level - last_level) + (1.0 - self.beta) * self.phi * self.trend
        self.seasonals[idx] = (
            self.gamma * (value - self.level) + (1.0 - self.gamma) * self.seasonals[idx]
        )
        self.forecast = forecast
        self.residual = residual
        return forecast, residual

    def predict_next(self) -> float:
        """One-step-ahead forecast using current state."""
        if not self._initialised:
            return self.level
        idx = self.t % self.m
        return self.level + self.phi * self.trend + self.seasonals[idx]

    def seed(self, values: Sequence[float]) -> None:
        """Cold-start the model from a calibration window (Auto-Baseline mode).

        Centres the level, trend and seasonal indices on the observed window so
        that live operation begins from a real baseline instead of a cold zero.
        Any residual calibration samples are replayed through ``update`` so the
        EWMA state is fully settled before scoring starts.
        """
        import statistics

        if not values:
            return
        self._boot = []
        self.seasonals = []
        self.t = 0
        self._initialised = False

        n = len(values)
        m = min(self.m, n)
        boot = list(values[:m])
        avg = sum(boot) / m
        self.seasonals = [s - avg for s in boot]
        self.level = avg
        # Rough trend estimate from first vs second half of the window.
        half = max(1, n // 2)
        first = sum(values[:half]) / half
        second = sum(values[half:2 * half]) / half if n >= 2 * half else first
        self.trend = (second - first) / half if half > 0 else 0.0
        self._initialised = True

        # Settle the EWMA state with any remaining calibration samples.
        for v in values[m:]:
            self.update(v)
        # But keep predict_next honest: the last update set forecast/residual
        # for a value we will not actually re-see.
        self.forecast = self.predict_next()
        self.residual = 0.0
