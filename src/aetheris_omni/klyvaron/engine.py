"""Klyvaron — per-turbine online drift / anomaly engine.

Pure-Python, offline-first, zero ML or cloud dependencies. For each turbine we
keep a small online model **per wind regime** (low/mid/high wind) using EWMA
baselines and EWMA variance (so ``sigma`` tracks the local spread). Every
observation produces a :class:`PredictionSignal` with a ``drift_score`` in
``[0, 1]``.

Design notes
------------
* Cold-start safe: the first time a metric is seen its baseline is initialised
  to the observed value, so there is no false alarm before calibration.
* Regime-aware: baselines are kept per (turbine, regime). A change of regime
  makes ``adapted=True`` on that tick (the engine has shifted its baseline).
* Drift score is a capped ``|z| / Z_FULL`` ratio, hence always in ``[0, 1]``.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, Optional, Tuple

from ..contracts import (
    FAULT_DOMAINS,
    PredictionSignal,
    TurbineEvent,
)
from ..interfaces import KlyvaronEngine

# Tunables
ALPHA_MU = 0.05     # baseline (mean) smoothing
ALPHA_VAR = 0.02    # variance (spread) smoothing
INIT_VAR = 1.0      # initial variance before we have signal
SIGMA_FLOOR = 0.1   # avoid divide-by-zero / over-sensitive baselines
Z_FULL = 4.0        # |z| at which drift_score saturates to 1.0
CALIB_TICKS = 20    # ticks before a metric's confidence saturates to 1.0
REGIME_WIND_LOW = 4.0
REGIME_WIND_HIGH = 11.0

# Which fault domain each telemetry metric primarily drives.
_METRIC_TO_DOMAIN: Dict[str, str] = {
    "gearbox_bearing_temp_c": "gearbox_overheat",
    "gearbox_oil_temp_c": "gearbox_overheat",
    "gen_winding_temp_c": "generator_drift",
    "gen_speed_rpm": "generator_drift",
    "power_kw": "power_curve_deviation",
    "pitch_deg": "pitch_fault",
}


@dataclass
class _MetricState:
    mu: float = 0.0
    var: float = INIT_VAR
    n: int = 0


@dataclass
class _TurbineState:
    regimes: Dict[str, Dict[str, _MetricState]] = field(default_factory=dict)
    last_regime: Optional[str] = None


def _regime(wind_speed: float) -> str:
    if wind_speed < REGIME_WIND_LOW:
        return "low_wind"
    if wind_speed > REGIME_WIND_HIGH:
        return "high_wind"
    return "mid_wind"


class Klyvaron:
    """Online drift engine for wind-turbine telemetry."""

    def __init__(self) -> None:
        self._turbines: Dict[str, _TurbineState] = {}

    # -- public Protocol methods ------------------------------------------
    def observe(self, event: TurbineEvent) -> PredictionSignal:
        st = self._turbines.setdefault(event.turbine_id, _TurbineState())
        regime = _regime(float(event.metrics.get("wind_speed", 0.0)))
        rstate = st.regimes.setdefault(regime, {})

        adapted = st.last_regime is not None and st.last_regime != regime

        driver_metric = None
        driver_z = 0.0
        driver_resid = 0.0
        driver_sigma = SIGMA_FLOOR
        worst_n = 0

        for key, val in event.metrics.items():
            m = rstate.get(key)
            if m is None:
                m = _MetricState(mu=float(val), var=INIT_VAR, n=0)
                rstate[key] = m
            resid = float(val) - m.mu
            m.var = ALPHA_VAR * (resid * resid) + (1.0 - ALPHA_VAR) * m.var
            sigma = max(math.sqrt(m.var), SIGMA_FLOOR)
            m.mu = ALPHA_MU * float(val) + (1.0 - ALPHA_MU) * m.mu
            m.n += 1
            worst_n = max(worst_n, m.n)

            z = resid / sigma
            if abs(z) > abs(driver_z):
                driver_z = z
                driver_metric = key
                driver_resid = resid
                driver_sigma = sigma

        st.last_regime = regime

        drift_score = min(1.0, abs(driver_z) / Z_FULL) if driver_metric else 0.0
        domain = _METRIC_TO_DOMAIN.get(driver_metric, "nominal") if driver_metric else "nominal"
        confidence = min(1.0, worst_n / CALIB_TICKS)
        severity = "ok"
        if drift_score >= 0.7:
            severity = "critical"
        elif drift_score >= 0.4:
            severity = "warning"

        if driver_metric:
            explanation = (
                f"{driver_metric} residual {driver_resid:+.2f} "
                f"({abs(driver_z):.1f}σ, σ={driver_sigma:.2f}) in {regime} regime"
            )
        else:
            explanation = f"no telemetry in {regime} regime"

        return PredictionSignal(
            turbine_id=event.turbine_id,
            timestamp=event.timestamp,
            fault_domain=domain,
            drift_score=drift_score,
            confidence=confidence,
            adapted=adapted,
            regime=regime,
            severity=severity,
            explanation=explanation,
        )

    def export_state(self) -> dict:
        out: dict = {}
        for tid, st in self._turbines.items():
            regimes = {}
            for regime, metrics in st.regimes.items():
                regimes[regime] = {
                    k: {"mu": m.mu, "var": m.var, "n": m.n} for k, m in metrics.items()
                }
            out[tid] = {"last_regime": st.last_regime, "regimes": regimes}
        return out

    def load_state(self, state: dict) -> None:
        self._turbines.clear()
        for tid, tdata in (state or {}).items():
            st = _TurbineState(last_regime=tdata.get("last_regime"))
            for regime, metrics in tdata.get("regimes", {}).items():
                rstate = {}
                for k, md in metrics.items():
                    rstate[k] = _MetricState(
                        mu=float(md.get("mu", 0.0)),
                        var=float(md.get("var", INIT_VAR)),
                        n=int(md.get("n", 0)),
                    )
                st.regimes[regime] = rstate
            self._turbines[tid] = st

    # -- introspection ----------------------------------------------------
    def known_domains(self) -> Tuple[str, ...]:
        return FAULT_DOMAINS
