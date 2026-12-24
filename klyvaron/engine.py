"""Klyvaron engine — per-channel online model facade.

``Klyvaron`` wires the three primitives (prediction, drift, scoring) together
into a single ``observe()`` call that returns one JSON-serialisable event per
sample. Channels are created lazily on first use, so a fresh process can be
fed a stream immediately. A process-wide singleton is exposed via ``get_engine()``
so the API gateway and the MCP bridge share one model.

Production features layered on top of the deterministic core
-----------------------------------------------------------
* **Auto-Baseline Calibration (cold-start)** — when a channel is started in
  calibration mode it buffers the first ``calibration_window`` samples, learns a
  robust baseline (level + MAD-based scale) and only *then* begins scoring, so
  plugging into a new turbine never trips a false alarm on the first reading.
* **Seasonal & load-aware adaptation** — each operating *regime* (e.g. low-wind
  vs high-wind, or an explicit load tag) keeps its own isolated Holt-Winters +
  dynamic-threshold state, so a normal gust under high wind is not mistaken for
  a fault.
* **Drift explanation cards** — every threshold shift emits a structured
  ``adaptation`` object with a plain-English ``plain_english`` sentence.
* **Shadow / dry-run mode** — the model computes scores but marks events
  ``shadow=True`` / ``actionable=False`` so it can run live beside an existing
  SCADA system without firing real alerts, proving accuracy first.
* **Multi-tenant fleet** — ``tenant`` / ``asset`` namespace every channel; state
  and thresholds are isolated per (tenant, asset, channel).

The engine is transport-agnostic: it knows nothing about HTTP, WebSockets or
SQLite. Callers wire logging (Smrita) and streaming (WebSocket) through the
``register_hook`` callback list.
"""

from __future__ import annotations

import os
import time
import threading
from dataclasses import dataclass, field
from typing import Callable, Optional

from .online import HoltWinters
from .drift import DynamicThreshold, Cusum
from .anomaly import score_event, severity_of, explain, adaptation_card

__all__ = ["Reading", "Channel", "Klyvaron", "get_engine"]


@dataclass
class Reading:
    channel: str
    value: float
    ts: Optional[float] = None


def _chan_key(channel: str, tenant: Optional[str], asset: Optional[str]) -> str:
    """Composite, collision-free key that namespaces a stream by tenant/asset."""
    if tenant or asset:
        return f"{tenant or '_'}::{asset or '_'}::{channel}"
    return channel


class Regime:
    """Isolated online model + detector for one operating regime of a channel."""

    def __init__(self, name: str, cfg: dict):
        self.name = name
        self.model = HoltWinters(
            alpha=cfg["alpha"], beta=cfg["beta"], gamma=cfg["gamma"],
            season_length=cfg["season_length"], phi=cfg["phi"],
        )
        self.det = DynamicThreshold(
            base=cfg["drift_base"], k=cfg["drift_k"], limit=cfg["drift_limit"],
        )

    def update(self, value: float):
        forecast, residual = self.model.update(value)
        d = self.det.update(residual)
        return forecast, residual, d


class Channel:
    """Stateful, regime-aware, cold-startable online model for one sensor stream."""

    def __init__(
        self,
        name: str,
        *,
        tenant: Optional[str] = None,
        asset: Optional[str] = None,
        season_length: int = 12,
        alpha: float = 0.3,
        beta: float = 0.05,
        gamma: float = 0.1,
        phi: float = 0.98,
        drift_base: float = 1.0,
        drift_k: float = 3.0,
        drift_limit: float = 4.0,
        max_history: int = 4096,
        calibration_window: int = 0,
        regime_bands: Optional[list[float]] = None,
        shadow: bool = False,
    ):
        self.name = name
        self.tenant = tenant
        self.asset = asset
        self.max_history = max_history
        self.regime_bands = sorted(regime_bands) if regime_bands else None
        self.shadow = shadow

        self._model_cfg = dict(
            season_length=season_length, alpha=alpha, beta=beta,
            gamma=gamma, phi=phi, drift_base=drift_base,
            drift_k=drift_k, drift_limit=drift_limit,
        )

        # Per-regime isolated state (the load-aware adaptation mechanism).
        self.regimes: dict[str, Regime] = {}
        self.history: list[tuple[float, float]] = []
        self.n_observed = 0
        self.n_anomalies = 0
        self.n_drifts = 0

        # Cold-start calibration.
        self.calibration_window = int(calibration_window)
        self._cal_buf: list[float] = []
        self.mode = "calibrating" if self.calibration_window > 0 else "live"

    # -- backward-compatible convenience handles (default regime) ------------
    @property
    def drift(self) -> Optional[DynamicThreshold]:
        reg = self.regimes.get("default")
        return reg.det if reg else None

    @property
    def model(self):
        reg = self.regimes.get("default")
        return reg.model if reg else None

    # -- cold-start calibration ----------------------------------------------
    def calibration_progress(self) -> float:
        if self.calibration_window <= 0:
            return 1.0
        return min(1.0, len(self._cal_buf) / self.calibration_window)

    def finish_calibration(self) -> dict:
        """Learn baseline from the buffered window, then switch to live scoring."""
        import statistics

        buf = self._cal_buf
        n = len(buf)
        mean = sum(buf) / n if n else 0.0
        med = statistics.median(buf) if n else 0.0
        mad = statistics.median([abs(x - med) for x in buf]) if n else 0.0
        sigma0 = max(mad * 1.4826, 1e-3) if n else 1e-3

        reg = Regime("default", self._model_cfg)
        reg.model.seed(buf)
        reg.det.seed(sigma=sigma0, base=self._model_cfg["drift_base"])
        self.regimes["default"] = reg

        self.mode = "live"
        self._cal_buf = []
        return {
            "calibrated": True,
            "samples": n,
            "level": mean,
            "sigma": sigma0,
            "threshold": reg.det.threshold(),
        }

    # -- regime resolution ---------------------------------------------------
    def regime_of(self, value: float, explicit: Optional[str]) -> str:
        if explicit is not None:
            return str(explicit)
        if self.regime_bands:
            for i, edge in enumerate(self.regime_bands):
                if value < edge:
                    return f"band{i}"
            return f"band{len(self.regime_bands)}"
        return "default"

    # -- main entry point ----------------------------------------------------
    def observe(self, value: float, ts: float, *, regime: Optional[str] = None,
                shadow: Optional[bool] = None) -> dict:
        value = float(value)

        # Cold-start: buffer and report progress; score only after calibration.
        if self.mode == "calibrating":
            self._cal_buf.append(value)
            if len(self._cal_buf) >= self.calibration_window:
                cal = self.finish_calibration()
                return {
                    "channel": self.name,
                    "tenant": self.tenant,
                    "asset": self.asset,
                    "ts": ts,
                    "iso": _iso(ts),
                    "value": value,
                    "mode": "calibrated",
                    "calibration": cal,
                    "explanation": (
                        f"Cold-start calibration complete on '{self.name}': "
                        f"baseline level {cal['level']:.3f}, adaptive sigma "
                        f"{cal['sigma']:.3f}, threshold {cal['threshold']:.3f}."
                    ),
                }
            return {
                "channel": self.name,
                "tenant": self.tenant,
                "asset": self.asset,
                "ts": ts,
                "iso": _iso(ts),
                "value": value,
                "mode": "calibrating",
                "calibration_progress": self.calibration_progress(),
                "explanation": (
                    f"Cold-start calibration in progress on '{self.name}': "
                    f"{len(self._cal_buf)}/{self.calibration_window} samples "
                    f"buffered; not yet scored."
                ),
            }

        rkey = self.regime_of(value, regime)
        reg = self.regimes.get(rkey)
        if reg is None:
            reg = Regime(rkey, self._model_cfg)
            self.regimes[rkey] = reg
        forecast, residual, d = reg.update(value)

        score, is_anomaly, severity = score_event(residual, d["threshold"])
        prediction_next = reg.model.predict_next()

        is_shadow = self.shadow if shadow is None else shadow
        actionable = (not is_shadow) and is_anomaly

        adaptation = None
        if d["drift"]:
            adaptation = adaptation_card(
                channel=self.name,
                trigger=d["trigger"],
                sigma_before=d["sigma_before"],
                sigma_after=d["sigma_after"],
                base_before=d["base_before"],
                base_after=d["base_after"],
                threshold_before=d["threshold_before"],
                threshold_after=d["threshold_after"],
                regime=rkey,
                ts=ts,
                n_since_adapt=d["n_since_adapt"],
                drift_reason=d["reason"],
            )

        event = {
            "channel": self.name,
            "tenant": self.tenant,
            "asset": self.asset,
            "regime": rkey,
            "ts": ts,
            "iso": _iso(ts),
            "value": value,
            "mode": "live",
            "forecast": forecast,
            "residual": residual,
            "sigma": d["sigma"],
            "threshold": d["threshold"],
            "cusum_pos": d["cusum_pos"],
            "cusum_neg": d["cusum_neg"],
            "drift_detected": d["drift"],
            "drift_reason": d["reason"],
            "base_before": d["base_before"],
            "base_after": d["base_after"],
            "score": score,
            "is_anomaly": is_anomaly,
            "severity": severity,
            "actionable": actionable,
            "shadow": is_shadow,
            "prediction_next": prediction_next,
            "adaptation": adaptation,
            "explanation": explain(
                self.name,
                value=value, forecast=forecast, residual=residual,
                threshold=d["threshold"], score=score, is_anomaly=is_anomaly,
                drift=d["drift"], drift_reason=d["reason"],
            ),
        }

        self.history.append((ts, value))
        if len(self.history) > self.max_history:
            self.history.pop(0)
        self.n_observed += 1
        if is_anomaly:
            self.n_anomalies += 1
        if d["drift"]:
            self.n_drifts += 1
        return event

    def recent(self, n: int):
        return [v for _, v in self.history[-n:]]


def _iso(ts: float) -> str:
    import datetime

    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).isoformat()


class Klyvaron:
    """Multi-channel, multi-tenant, regime-aware online model."""

    def __init__(self, shadow: bool = False):
        self._channels: dict[str, Channel] = {}
        self._hooks: list[Callable[[dict], None]] = []
        self._lock = threading.Lock()
        self._shadow = shadow

    def register_hook(self, fn: Callable[[dict], None]) -> None:
        self._hooks.append(fn)

    def set_shadow(self, channel: str, tenant: Optional[str] = None,
                   asset: Optional[str] = None, value: bool = True) -> None:
        ch = self._channels.get(_chan_key(channel, tenant, asset))
        if ch is not None:
            ch.shadow = value

    def channel(
        self,
        name: str,
        *,
        tenant: Optional[str] = None,
        asset: Optional[str] = None,
        season_length: int = 12,
        alpha: float = 0.3,
        beta: float = 0.05,
        gamma: float = 0.1,
        phi: float = 0.98,
        drift_base: float = 1.0,
        drift_k: float = 3.0,
        drift_limit: float = 4.0,
        calibration_window: int = 0,
        regime_bands: Optional[list[float]] = None,
        shadow: Optional[bool] = None,
    ) -> Channel:
        key = _chan_key(name, tenant, asset)
        with self._lock:
            if key not in self._channels:
                self._channels[key] = Channel(
                    name, tenant=tenant, asset=asset,
                    season_length=season_length, alpha=alpha, beta=beta,
                    gamma=gamma, phi=phi, drift_base=drift_base,
                    drift_k=drift_k, drift_limit=drift_limit,
                    calibration_window=calibration_window,
                    regime_bands=regime_bands,
                    shadow=self._shadow if shadow is None else shadow,
                )
            return self._channels[key]

    def start_calibration(
        self, name: str, *, tenant: Optional[str] = None,
        asset: Optional[str] = None, window: int = 60, **cfg,
    ) -> Channel:
        """Explicitly put a (new) channel into cold-start calibration mode."""
        ch = self.channel(name, tenant=tenant, asset=asset, **cfg)
        # Force calibration mode even if the channel already existed live.
        ch.calibration_window = int(window)
        ch._cal_buf = []
        ch.mode = "calibrating"
        return ch

    def observe(self, channel: str, value: float, ts: Optional[float] = None,
                *, tenant: Optional[str] = None, asset: Optional[str] = None,
                regime: Optional[str] = None, shadow: Optional[bool] = None,
                **kw) -> dict:
        if ts is None:
            ts = time.time()
        key = _chan_key(channel, tenant, asset)
        # Get-or-create the channel OUTSIDE the lock (channel() takes its own lock)
        # to avoid re-entrant deadlock on this non-reentrant Lock.
        ch = self._channels.get(key)
        if ch is None:
            ch = self.channel(
                channel, tenant=tenant, asset=asset,
                calibration_window=kw.pop("calibration_window", 0),
                regime_bands=kw.pop("regime_bands", None),
                shadow=shadow if shadow is not None else self._shadow,
                **kw,
            )
        with self._lock:
            event = ch.observe(value, ts, regime=regime, shadow=shadow)
        for hook in self._hooks:
            try:
                hook(event)
            except Exception:  # hooks must never break ingestion
                pass
        return event

    def recent(self, channel: str, tenant: Optional[str] = None,
               asset: Optional[str] = None, n: int = 256):
        ch = self._channels.get(_chan_key(channel, tenant, asset))
        return ch.recent(n) if ch else []

    def channels(self) -> list[str]:
        return list(self._channels.keys())

    def summary(self) -> dict:
        with self._lock:
            return {
                name: {
                    "tenant": c.tenant,
                    "asset": c.asset,
                    "mode": c.mode,
                    "regimes": list(c.regimes.keys()),
                    "observed": c.n_observed,
                    "anomalies": c.n_anomalies,
                    "drifts": c.n_drifts,
                    "last_threshold": c.drift.threshold() if c.drift else None,
                    "last_sigma": c.drift.sigma if c.drift else None,
                }
                for name, c in self._channels.items()
            }

    def fleet(self) -> dict:
        """Multi-tenant rollup grouped by (tenant -> asset -> channels)."""
        with self._lock:
            fleet: dict = {}
            for c in self._channels.values():
                t = c.tenant or "_"
                a = c.asset or "_"
                fleet.setdefault(t, {}).setdefault(a, []).append({
                    "channel": c.name,
                    "mode": c.mode,
                    "regimes": list(c.regimes.keys()),
                    "observed": c.n_observed,
                    "anomalies": c.n_anomalies,
                    "drifts": c.n_drifts,
                    "last_threshold": c.drift.threshold() if c.drift else None,
                })
            return fleet


_engine: Optional[Klyvaron] = None


def get_engine() -> Klyvaron:
    """Process-wide singleton online model (shadow mode from env if set)."""
    global _engine
    if _engine is None:
        shadow = os.environ.get("KLYVARON_SHADOW", "").lower() in ("1", "true", "yes")
        _engine = Klyvaron(shadow=shadow)
    return _engine
