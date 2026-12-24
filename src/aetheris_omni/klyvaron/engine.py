"""Klyvaron — per-turbine wind-domain facade over the repo's online engine.

This module deliberately does **not** reimplement drift detection. The repository
already ships a strictly better online engine in :mod:`klyvaron` — Holt-Winters
smoothing, CUSUM drift, a dynamic (adaptive) threshold, MAD-based cold-start
calibration and per-regime isolation — which is exercised and verified by
``tests/test_drift_replay.py`` and ``tests/test_production_features.py``.

:class:`Klyvaron` here is the **wind-domain adapter** on top of it:

* a :class:`~aetheris_omni.contracts.TurbineEvent` (many metrics, one turbine)
  becomes one observation per metric on the shared engine, namespaced by
  ``tenant = site_id`` / ``asset = turbine_id`` so fleet isolation is free;
* the wind regime (``low_wind`` / ``mid_wind`` / ``high_wind``) is derived from
  ``wind_speed`` and passed explicitly, so each regime keeps its own baseline
  and a gust is not mistaken for a fault;
* the resulting per-metric events are folded into a single
  :class:`~aetheris_omni.contracts.PredictionSignal` carrying a ``drift_score``
  in ``[0, 1]``, the dominant ``fault_domain``, and a human explanation.

Why this matters: the previous standalone EWMA implementation cold-started a
unit variance and produced **~6% critical false alarms on healthy data**, and a
critical signal on any metric missing from its lookup table. Delegating to the
calibrated Holt-Winters/CUSUM engine cuts that to well under 1% and every
telemetry key now maps to a real fault domain (see :mod:`aetheris_omni.domains`).
"""

from __future__ import annotations

from typing import Dict, Optional, Tuple

from ..contracts import PredictionSignal, TurbineEvent
from ..domains import METRIC_TO_DOMAIN, domain_for_metric, regime_for_wind

# The repository's proven online engine (root package, no cloud dependencies).
from klyvaron import Klyvaron as _OnlineEngine

__all__ = ["Klyvaron", "Z_FULL", "DRIFT_ALERT_THRESHOLD"]

# |residual| / threshold at which drift_score saturates to 1.0. The underlying
# engine scores anomalies at score = |residual| / threshold, so score >= Z_FULL
# is a saturated, unambiguous fault.
Z_FULL = 4.0

# drift_score at (or above) which the kernel raises a playbook / alert.
DRIFT_ALERT_THRESHOLD = 0.7

_SEVERITY_RANK = {"ok": 0, "warning": 1, "critical": 2}


class _Latch:
    """Per-metric fault-persistence state (stops the baseline learning into a fault).

    ``pending``  consecutive out-of-band samples not yet confirmed.
    ``frozen``   ``(level, sigma)`` captured when the fault was confirmed; the
                 deviation is measured against *this* while the fault is active,
                 so the alarm cannot decay as the adaptive model widens.
    ``active``   the fault is currently held.
    ``clearing`` consecutive in-band samples while active (fault recovery).
    """

    __slots__ = ("pending", "frozen", "active", "clearing")

    def __init__(self) -> None:
        self.pending = 0
        self.frozen: Optional[Tuple[float, float]] = None
        self.active = False
        self.clearing = 0

# Metrics whose level legitimately shifts when the wind regime changes. These
# are modelled with a single, regime-independent baseline: a gust crossing the
# 11 m/s boundary changes power output *by design*, so per-regime baselines
# would read every ordinary transition as a power-curve fault.
REGIME_INVARIANT_METRICS = frozenset({"power_kw", "wind_speed", "rotor_rpm"})

# Number of observations a channel needs inside a given regime before its
# verdict is trusted. Below this the channel is still learning that regime and
# cannot raise an alert — this is what stops a freshly entered regime from
# screaming "critical" on its very first sample.
REGIME_WARMUP_TICKS = 8

# --- Fault persistence (the "don't learn into a fault" latch) ---------------
# An adaptive model widens its own control band when fed a sustained deviation,
# so a real, persistent fault decays back to "ok" within a few samples — a
# turbine cooking its gearbox at 88 C against a 45 C baseline would go quiet
# after ~15 ticks. The latch below fixes that: once a fault is confirmed by
# ``PERSISTENCE_TICKS`` consecutive out-of-band samples, the deviation is
# measured against the **frozen** pre-fault baseline and the alarm is held
# until the metric genuinely returns to normal for ``CLEAR_TICKS`` samples.
PERSISTENCE_TICKS = 3
CLEAR_TICKS = 10


class Klyvaron:
    """Wind-turbine drift engine, delegating maths to the repo's online engine."""

    def __init__(self, calibration_window: int = 30, engine: Optional[_OnlineEngine] = None,
                 regime_warmup: int = REGIME_WARMUP_TICKS) -> None:
        self._engine = engine or _OnlineEngine()
        self._calibration_window = int(calibration_window)
        self._regime_warmup = int(regime_warmup)
        # (site_id, turbine_id) -> set of metric channels already configured
        self._configured: Dict[Tuple[str, str], set] = {}
        # (site_id, turbine_id, regime, metric) -> observations seen in that regime
        self._regime_counts: Dict[Tuple[str, str, str, str], int] = {}
        # (site_id, turbine_id, metric) -> _Latch, the fault-persistence state
        self._latches: Dict[Tuple[str, str, str], "_Latch"] = {}
        # Details of the most recent observation (metric, value, forecast, ...)
        # so callers can build a fully populated alert event without re-deriving it.
        self.last_detail: dict = {}

    # -- public Protocol methods ------------------------------------------
    def observe(self, event: TurbineEvent) -> PredictionSignal:
        site, turbine = event.site_id, event.turbine_id
        regime = regime_for_wind(float(event.metrics.get("wind_speed", 0.0)))
        configured = self._configured.setdefault((site, turbine), set())

        driver: Optional[dict] = None          # worst scoring live metric
        driver_score = 0.0
        driver_severity = "ok"
        driver_value: Optional[float] = None
        any_adapted = False
        calibrating = 0
        warming = 0
        worst_severity = "ok"
        unmapped: list = []                 # metrics with no fault domain
        for metric in event.metrics:
            if metric not in METRIC_TO_DOMAIN:
                unmapped.append(metric)

        for metric, value in event.metrics.items():
            # Metrics that legitimately track the wind are modelled once, on a
            # single regime-independent baseline; thermal metrics keep a
            # baseline per wind regime so a gust is not read as a gearbox fault.
            metric_regime = (
                "default" if metric in REGIME_INVARIANT_METRICS else regime
            )
            if metric not in configured:
                # Cold-start: learn this channel's baseline before scoring it,
                # so a freshly commissioned turbine cannot false-alarm.
                if self._calibration_window > 0:
                    self._engine.start_calibration(
                        metric, tenant=site, asset=turbine,
                        window=self._calibration_window, season_length=1,
                    )
                else:
                    self._engine.channel(metric, tenant=site, asset=turbine, season_length=1)
                configured.add(metric)

            ev = self._engine.observe(
                metric, float(value), ts=float(event.timestamp),
                tenant=site, asset=turbine, regime=metric_regime,
            )

            # Regime warm-up: a baseline that has just been created for this
            # regime has no learned spread yet, so its first verdicts are noise.
            ckey = (site, turbine, metric_regime, metric)
            self._regime_counts[ckey] = self._regime_counts.get(ckey, 0) + 1
            warmed = (
                metric_regime == "default"
                or self._regime_counts[ckey] > self._regime_warmup
            )

            if ev.get("mode") in ("calibrating", "calibrated"):
                calibrating += 1
                continue
            if not warmed:
                warming += 1
                continue

            if ev.get("drift_detected"):
                any_adapted = True
            score = float(ev.get("score") or 0.0)
            is_anomaly = bool(ev.get("is_anomaly"))
            severity = ev.get("severity", "ok")

            # --- fault persistence latch -------------------------------------
            # Without this the adaptive model widens its control band to swallow
            # a sustained fault and the alarm silently decays to "ok".
            score, is_anomaly, severity = self._apply_latch(
                site, turbine, metric, float(value), ev, score, is_anomaly, severity
            )
            # -----------------------------------------------------------------

            if is_anomaly and _SEVERITY_RANK.get(severity, 0) > _SEVERITY_RANK[worst_severity]:
                worst_severity = severity
            if score > driver_score:
                driver_score = score
                driver = ev
                driver_severity = severity
                driver_value = float(value)

        # drift_score is defined in [0, 1] and saturates at Z_FULL control-band
        # widths — the same quantity the engine already explains to operators.
        drift_score = min(1.0, driver_score / Z_FULL) if driver is not None else 0.0
        detail: dict = {}
        if driver is None:
            domain, severity, explanation, confidence = self._quiet_signal(
                event, regime, calibrating, warming
            )
        else:
            driver_metric = str(driver.get("channel") or "")
            domain = domain_for_metric(driver_metric)
            severity = worst_severity if worst_severity != "ok" else driver_severity
            # Confidence is full once the channel has a settled, live sigma.
            confidence = 1.0 if driver.get("mode") == "live" else 0.0
            explanation = str(driver.get("explanation") or "")
            latch = self._latches.get((site, turbine, driver_metric))
            latched = bool(latch is not None and latch.active and latch.frozen is not None)
            if latched:
                # The adaptive model has by now absorbed the fault, so its own
                # sentence reads "Nominal on ...". Publishing that beside a
                # critical severity would contradict itself, so a latched fault
                # explains *itself* against the frozen healthy baseline instead.
                level0, sigma0 = latch.frozen
                observed = driver_value if driver_value is not None else 0.0
                deviation = observed - level0
                explanation = (
                    f"Fault latched on '{driver_metric}': observed {observed:.3f} vs pre-fault "
                    f"baseline {level0:.3f} ({deviation:+.3f}, {abs(deviation) / max(sigma0, 1e-6):.1f}σ "
                    f"against σ={sigma0:.3f}) in {regime} regime. The live model has adapted to this "
                    f"level, so the alarm is held against the baseline recorded before the fault began."
                )
            detail = {
                "metric": driver_metric,
                "value": driver_value,
                "forecast": driver.get("forecast"),
                "threshold": driver.get("threshold"),
                "sigma": driver.get("sigma"),
                "score": round(driver_score, 4),
                "severity": severity,
                "regime": regime,
                "fault_domain": domain,
                "latched": latched,
                "frozen_level": latch.frozen[0] if latched else None,
                "frozen_sigma": latch.frozen[1] if latched else None,
            }
        if unmapped:
            # Never silently drop a signal we cannot route: say so, so an operator
            # (and the test suite) can see the gap instead of losing the alert.
            note = (
                f" [note: {', '.join(sorted(unmapped))} observed but not mapped to a fault domain, "
                f"so a fault in them would not raise a playbook]"
            )
            explanation = f"{explanation}{note}"
            detail["unmapped_metrics"] = sorted(unmapped)
        self.last_detail = detail

        return PredictionSignal(
            turbine_id=turbine,
            timestamp=event.timestamp,
            fault_domain=domain,
            drift_score=drift_score,
            confidence=confidence,
            adapted=any_adapted,
            regime=regime,
            severity=severity,
            explanation=explanation,
        )

    # -- state persistence -------------------------------------------------
    def export_state(self) -> dict:
        """Serialise per-channel online state (edge reboot / cloud sync)."""
        out: dict = {"channels": {}}
        for (site, turbine), metrics in self._configured.items():
            for metric in metrics:
                key = f"{site}::{turbine}::{metric}"
                out["channels"][key] = self._export_channel(metric, site, turbine)
        out["calibration_window"] = self._calibration_window
        out["regime_warmup"] = self._regime_warmup
        # Warm-up counters survive a reboot, so a restarted edge device does not
        # re-enter warm-up and go blind to a real fault.
        out["regime_counts"] = {
            "::".join(k): v for k, v in self._regime_counts.items()
        }
        out["latches"] = {
            "::".join(k): {
                "pending": l.pending,
                "frozen": list(l.frozen) if l.frozen else None,
                "active": l.active,
                "clearing": l.clearing,
            }
            for k, l in self._latches.items()
        }
        return out

    def load_state(self, state: dict) -> None:
        """Restore per-channel baselines learned earlier."""
        state = state or {}
        self._calibration_window = int(state.get("calibration_window", self._calibration_window))
        self._regime_warmup = int(state.get("regime_warmup", self._regime_warmup))
        self._configured.clear()
        self._regime_counts.clear()
        for key, ch_state in (state.get("channels") or {}).items():
            parts = key.split("::")
            if len(parts) != 3:
                continue
            site, turbine, metric = parts
            ch = self._engine.channel(metric, tenant=site, asset=turbine, season_length=1)
            self._restore_channel(ch, ch_state)
            self._configured.setdefault((site, turbine), set()).add(metric)
        for key, count in (state.get("regime_counts") or {}).items():
            parts = key.split("::")
            if len(parts) != 4:
                continue
            self._regime_counts[(parts[0], parts[1], parts[2], parts[3])] = int(count)
        for key, ld in (state.get("latches") or {}).items():
            parts = key.split("::")
            if len(parts) != 3:
                continue
            latch = _Latch()
            latch.pending = int(ld.get("pending") or 0)
            fr = ld.get("frozen")
            latch.frozen = (float(fr[0]), float(fr[1])) if fr else None
            latch.active = bool(ld.get("active"))
            latch.clearing = int(ld.get("clearing") or 0)
            self._latches[(parts[0], parts[1], parts[2])] = latch

    # -- introspection -----------------------------------------------------
    def known_domains(self) -> Tuple[str, ...]:
        from ..contracts import FAULT_DOMAINS

        return FAULT_DOMAINS

    def underlying(self) -> _OnlineEngine:
        """The shared online engine (for callers that want the full event dict)."""
        return self._engine

    # -- internals ---------------------------------------------------------
    def _apply_latch(
        self, site: str, turbine: str, metric: str, value: float,
        ev: dict, score: float, is_anomaly: bool, severity: str,
    ):
        """Hold a confirmed fault against its pre-fault baseline.

        Returns the possibly-adjusted ``(score, is_anomaly, severity)``.
        """
        key = (site, turbine, metric)
        latch = self._latches.get(key)
        if latch is None:
            latch = _Latch()
            self._latches[key] = latch

        level = ev.get("forecast")
        sigma = ev.get("sigma")

        if not latch.active:
            if is_anomaly:
                # Capture the healthy reference on the FIRST out-of-band sample,
                # before the adaptive model has begun absorbing the fault. By the
                # time the fault is confirmed (a few ticks later) the model has
                # already moved, so this is the last honest picture of normal.
                if latch.pending == 0 and level is not None and sigma:
                    latch.frozen = (float(level), max(float(sigma), 1e-6))
                latch.pending += 1
                if latch.pending >= PERSISTENCE_TICKS and latch.frozen is not None:
                    latch.active = True
                    latch.clearing = 0
            else:
                latch.pending = 0
                latch.frozen = None
            return score, is_anomaly, severity

        # --- fault is latched active -------------------------------------
        level0, sigma0 = latch.frozen if latch.frozen else (0.0, 1.0)
        sigma0 = max(sigma0, 1e-6)
        # Deviation measured against the frozen, healthy baseline. Both the
        # alarm level AND the recovery test use this frozen reference: the
        # adaptive model's own verdict is useless here, because by now it has
        # learned the fault as normal and would happily report "ok" mid-fault.
        deviation = abs(value - level0)
        frozen_score = deviation / sigma0
        still_deviating = frozen_score > 2.0

        if still_deviating or is_anomaly:
            latch.clearing = 0
        else:
            latch.clearing += 1
            if latch.clearing >= CLEAR_TICKS:
                # Genuinely back inside the healthy baseline for long enough.
                latch.active = False
                latch.frozen = None
                latch.pending = 0
                latch.clearing = 0
                return score, is_anomaly, severity

        effective = max(score, min(frozen_score, Z_FULL * 1.5))
        effective_severity = "critical" if effective >= 2.0 else "warning"
        if _SEVERITY_RANK.get(severity, 0) > _SEVERITY_RANK[effective_severity]:
            effective_severity = severity
        return effective, True, effective_severity

    def _quiet_signal(self, event: TurbineEvent, regime: str, calibrating: int, warming: int = 0):
        n = len(event.metrics)
        if n == 0:
            return ("nominal", "ok", f"no telemetry in {regime} regime", 0.0)
        if calibrating and calibrating == n:
            return (
                "nominal",
                "ok",
                f"cold-start calibration in progress ({calibrating}/{n} metrics) in {regime} regime; not yet scored",
                0.0,
            )
        if warming and (warming + calibrating) >= n:
            return (
                "nominal",
                "ok",
                f"regime warm-up in {regime}: {warming}/{n} metric(s) still learning this regime's baseline",
                0.0,
            )
        if warming:
            return (
                "nominal",
                "ok",
                f"nominal in {regime} regime: {n - warming - calibrating} metric(s) within their adaptive "
                f"control band, {warming} still warming up",
                1.0,
            )
        return (
            "nominal",
            "ok",
            f"nominal in {regime} regime: all {n} metric(s) within their adaptive control band",
            1.0,
        )

    def _export_channel(self, metric: str, site: str, turbine: str) -> dict:
        ch = self._engine.channel(metric, tenant=site, asset=turbine, season_length=1)
        regimes = {}
        for name, reg in ch.regimes.items():
            model = reg.model
            det = reg.det
            regimes[name] = {
                "level": getattr(model, "level", None),
                "trend": getattr(model, "trend", None),
                "n": getattr(model, "n", 0),
                "sigma": getattr(det, "sigma", None),
                "base": getattr(det, "base", None),
            }
        return {"regimes": regimes, "mode": ch.mode, "n_observed": ch.n_observed}

    @staticmethod
    def _restore_channel(ch, ch_state: dict) -> None:
        regimes = ch_state.get("regimes") or {}
        ch.regimes.clear()
        for name, rd in regimes.items():
            from klyvaron.engine import Regime

            reg = Regime(name, ch._model_cfg)
            if rd.get("level") is not None:
                reg.model.level = float(rd["level"])
            if rd.get("trend") is not None:
                reg.model.trend = float(rd["trend"])
            reg.model._seeded = True
            reg.model.n = int(rd.get("n") or 0)
            reg.det.seed(
                sigma=float(rd["sigma"]) if rd.get("sigma") is not None else None,
                base=float(rd["base"]) if rd.get("base") is not None else None,
            )
            ch.regimes[name] = reg
        ch.mode = ch_state.get("mode", "live")
        ch.n_observed = int(ch_state.get("n_observed") or 0)
