"""Klyvaron engine — per-channel online model facade.

``Klyvaron`` wires the three primitives (prediction, drift, scoring) together
into a single ``observe()`` call that returns one JSON-serialisable event per
sample. Channels are created lazily on first use, so a fresh process can be
fed a stream immediately. A process-wide singleton is exposed via
``get_engine()`` so the API gateway and the MCP bridge share one model.

The engine is transport-agnostic: it knows nothing about HTTP, WebSockets or
SQLite. Callers wire logging (Smrita) and streaming (WebSocket) through the
``register_hook`` callback list.
"""

from __future__ import annotations

import time
import threading
from dataclasses import dataclass, field
from typing import Callable, Optional

from .online import HoltWinters
from .drift import DynamicThreshold
from .anomaly import score_event, explain

__all__ = ["Reading", "Channel", "Klyvaron", "get_engine"]


@dataclass
class Reading:
    channel: str
    value: float
    ts: Optional[float] = None


class Channel:
    """Stateful online model for one sensor stream."""

    def __init__(
        self,
        name: str,
        *,
        season_length: int = 12,
        alpha: float = 0.3,
        beta: float = 0.05,
        gamma: float = 0.1,
        phi: float = 0.98,
        drift_base: float = 1.0,
        drift_k: float = 3.0,
        drift_limit: float = 4.0,
        max_history: int = 4096,
    ):
        self.name = name
        self.model = HoltWinters(
            alpha=alpha, beta=beta, gamma=gamma, season_length=season_length, phi=phi
        )
        self.drift = DynamicThreshold(base=drift_base, k=drift_k, limit=drift_limit)
        self.max_history = max_history
        self.history: list[tuple[float, float]] = []
        self.n_observed = 0
        self.n_anomalies = 0
        self.n_drifts = 0

    def observe(self, value: float, ts: float):
        forecast, residual = self.model.update(value)
        d = self.drift.update(residual)
        score, is_anomaly, severity = score_event(residual, d["threshold"])
        prediction_next = self.model.predict_next()

        event = {
            "channel": self.name,
            "ts": ts,
            "iso": _iso(ts),
            "value": value,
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
            "prediction_next": prediction_next,
            "explanation": explain(
                self.name,
                value=value,
                forecast=forecast,
                residual=residual,
                threshold=d["threshold"],
                score=score,
                is_anomaly=is_anomaly,
                drift=d["drift"],
                drift_reason=d["reason"],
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
    """Multi-channel online model."""

    def __init__(self):
        self._channels: dict[str, Channel] = {}
        self._hooks: list[Callable[[dict], None]] = []
        self._lock = threading.Lock()

    def register_hook(self, fn: Callable[[dict], None]) -> None:
        self._hooks.append(fn)

    def channel(
        self,
        name: str,
        *,
        season_length: int = 12,
        alpha: float = 0.3,
        beta: float = 0.05,
        gamma: float = 0.1,
        phi: float = 0.98,
        drift_base: float = 1.0,
        drift_k: float = 3.0,
        drift_limit: float = 4.0,
    ) -> Channel:
        with self._lock:
            if name not in self._channels:
                self._channels[name] = Channel(
                    name,
                    season_length=season_length,
                    alpha=alpha,
                    beta=beta,
                    gamma=gamma,
                    phi=phi,
                    drift_base=drift_base,
                    drift_k=drift_k,
                    drift_limit=drift_limit,
                )
            return self._channels[name]

    def observe(self, channel: str, value: float, ts: Optional[float] = None, **kw) -> dict:
        if ts is None:
            ts = time.time()
        ch = self.channel(channel, **kw)
        with self._lock:
            event = ch.observe(value, ts)
        for hook in self._hooks:
            try:
                hook(event)
            except Exception:  # hooks must never break ingestion
                pass
        return event

    def recent(self, channel: str, n: int = 256):
        ch = self._channels.get(channel)
        return ch.recent(n) if ch else []

    def channels(self) -> list[str]:
        return list(self._channels.keys())

    def summary(self) -> dict:
        with self._lock:
            return {
                name: {
                    "observed": c.n_observed,
                    "anomalies": c.n_anomalies,
                    "drifts": c.n_drifts,
                    "last_threshold": c.drift.threshold(),
                    "last_sigma": c.drift.sigma,
                }
                for name, c in self._channels.items()
            }


_engine: Optional[Klyvaron] = None


def get_engine() -> Klyvaron:
    """Process-wide singleton online model."""
    global _engine
    if _engine is None:
        _engine = Klyvaron()
    return _engine
