"""Interoperability between the wind layer and the repository's root stack.

Two integration problems this module exists to solve explicitly, rather than
leaving them as traps for whoever wires the code up next.

**1. The naming collision.** The repository ships top-level packages
``klyvaron``, ``smrita`` and ``sparsiz``. This package ships subpackages with the
*same names*: ``aetheris_omni.klyvaron``, ``aetheris_omni.smrita``,
``aetheris_omni.sparsiz``. They are not the same objects and they do not have the
same API — the root :class:`klyvaron.Klyvaron` is a multi-channel online model
(``observe(channel, value, ts, ...) -> dict``) while
:class:`aetheris_omni.Klyvaron` is a wind-domain facade
(``observe(TurbineEvent) -> PredictionSignal``). If both are importable, then
``from klyvaron import Klyvaron`` silently binds the root one whatever the
``sys.path`` order, so guessing is not safe. :func:`describe_layers` and
:func:`assert_distinct` make the relationship explicit and testable.

**2. The direction of travel.** :func:`signal_to_event_dict` (also available as
:meth:`aetheris_omni.Kernel.as_event_dict`) converts a wind signal into the event
dict the root ``alerts`` dispatcher, ``smrita.Store`` and ``api`` gateway already
consume. :func:`event_dict_to_turbine_event` goes the other way, so a packet
arriving through the root telemetry pipeline can be fed into the wind kernel.

All standard library; no cloud dependencies.
"""

from __future__ import annotations

from typing import Dict, Optional

from .contracts import PredictionSignal, TurbineEvent
from .domains import METRIC_TO_DOMAIN, regime_for_wind

__all__ = [
    "signal_to_event_dict",
    "event_dict_to_turbine_event",
    "describe_layers",
    "assert_distinct",
    "root_stack_available",
]


def root_stack_available() -> bool:
    """True when the repository's root edge stack can be imported."""
    try:  # pragma: no cover - trivial
        import klyvaron  # noqa: F401
        import smrita  # noqa: F401
        import sparsiz  # noqa: F401
    except Exception:
        return False
    return True


def describe_layers() -> Dict[str, str]:
    """Map each shared name to the module that owns it, in both layers.

    Useful in a REPL or a health endpoint when you cannot remember which
    ``Klyvaron`` you are holding.
    """
    from . import Klyvaron as OmniKlyvaron
    from . import Sparsiz as OmniSparsiz
    from . import SQLiteSmritaStore

    described = {
        "aetheris_omni.Klyvaron": f"{OmniKlyvaron.__module__}.{OmniKlyvaron.__name__} — wind facade: observe(TurbineEvent) -> PredictionSignal",
        "aetheris_omni.SQLiteSmritaStore": f"{SQLiteSmritaStore.__module__}.{SQLiteSmritaStore.__name__} — offline outbox + FTS5",
        "aetheris_omni.Sparsiz": f"{OmniSparsiz.__module__}.{OmniSparsiz.__name__} — reversible deadband/delta compression",
    }
    try:
        import klyvaron
        import smrita
        import sparsiz

        described["klyvaron.Klyvaron"] = (
            f"{klyvaron.Klyvaron.__module__}.{klyvaron.Klyvaron.__name__} — root online model: "
            f"observe(channel, value, ts, ...) -> dict"
        )
        described["smrita.Store"] = f"{smrita.Store.__module__}.{smrita.Store.__name__} — root append-only event log"
        described["sparsiz.compress_telemetry"] = f"{sparsiz.compress_telemetry.__module__} — root delta+zlib compression"
    except Exception:
        described["<root stack>"] = "not importable in this environment"
    return described


def assert_distinct() -> bool:
    """Raise if the two layers ever collapse onto one object; else return True.

    Guards the assumption this package is built on: the wind facade is a
    *different class* from the root engine it delegates to.
    """
    from . import Klyvaron as OmniKlyvaron

    if not root_stack_available():
        return True
    from klyvaron import Klyvaron as RootKlyvaron

    if OmniKlyvaron is RootKlyvaron:
        raise AssertionError(
            "aetheris_omni.Klyvaron and klyvaron.Klyvaron are the same object — "
            "the wind facade must stay distinct from the root engine"
        )
    if OmniKlyvaron.__module__ == RootKlyvaron.__module__:
        raise AssertionError("the two Klyvaron classes report the same module")
    return True


def signal_to_event_dict(
    event: TurbineEvent,
    signal: PredictionSignal,
    detail: Optional[dict] = None,
) -> dict:
    """Convert a wind signal into the root alert/API event dict shape.

    Prefer :meth:`aetheris_omni.Kernel.as_event_dict`, which fills ``detail`` from
    the engine automatically. This standalone form is for callers that already
    hold a signal and want the same conversion without a kernel.
    """
    detail = detail or {}
    is_anomaly = signal.drift_score >= 0.7
    return {
        "channel": detail.get("metric") or signal.fault_domain,
        "tenant": event.site_id,
        "asset": event.turbine_id,
        "regime": signal.regime,
        "ts": float(event.timestamp),
        "iso": _iso(float(event.timestamp)),
        "value": detail.get("value"),
        "forecast": detail.get("forecast"),
        "threshold": detail.get("threshold"),
        "sigma": detail.get("sigma"),
        "mode": "live",
        "score": round(signal.drift_score * 4.0, 4),
        "drift_score": round(signal.drift_score, 4),
        "fault_domain": signal.fault_domain,
        "confidence": round(signal.confidence, 4),
        "adapted": signal.adapted,
        "latched": bool(detail.get("latched")),
        "is_anomaly": is_anomaly,
        "severity": signal.severity,
        "actionable": is_anomaly,
        "shadow": False,
        "explanation": signal.explanation,
        "incident_id": None,
    }


def event_dict_to_turbine_event(
    event: dict,
    *,
    turbine_id: Optional[str] = None,
    site_id: Optional[str] = None,
    event_id: Optional[str] = None,
) -> TurbineEvent:
    """Convert a root-pipeline event dict (or telemetry packet) into a TurbineEvent.

    Accepts either a full Klyvaron event dict (``channel``/``value``/``ts``) or a
    packet carrying several metrics under ``metrics``. Anything it cannot map to a
    known wind telemetry key is kept, so nothing is silently dropped — it will be
    surfaced by the engine as an unmapped metric rather than vanish.
    """
    metrics: Dict[str, float] = {}
    raw = event.get("metrics")
    if isinstance(raw, dict):
        for key, value in raw.items():
            try:
                metrics[str(key)] = float(value)
            except (TypeError, ValueError):
                continue
    else:
        channel = event.get("channel")
        value = event.get("value")
        if channel is not None and value is not None:
            try:
                metrics[str(channel)] = float(value)
            except (TypeError, ValueError):
                pass
    if not metrics:
        raise ValueError("event dict carries no usable metrics")

    tid = turbine_id or event.get("asset") or event.get("turbine_id")
    sid = site_id or event.get("tenant") or event.get("site_id")
    if not tid or not sid:
        raise ValueError("event dict needs an asset/turbine_id and a tenant/site_id")

    kwargs = {}
    if event_id:
        kwargs["event_id"] = event_id
    return TurbineEvent(
        turbine_id=str(tid),
        site_id=str(sid),
        timestamp=float(event.get("ts") or event.get("timestamp") or 0.0),
        metrics=metrics,
        **kwargs,
    )


def known_wind_metrics() -> tuple:
    """The telemetry keys this package can route to a fault domain."""
    return tuple(METRIC_TO_DOMAIN.keys())


def regime_of_event(event: dict) -> str:
    """Wind regime for a root event dict, using its ``wind_speed`` if present."""
    raw = event.get("metrics")
    if isinstance(raw, dict) and "wind_speed" in raw:
        return regime_for_wind(float(raw["wind_speed"]))
    if event.get("channel") == "wind_speed" and event.get("value") is not None:
        return regime_for_wind(float(event["value"]))
    return str(event.get("regime") or "default")


def _iso(ts: float) -> str:
    import datetime

    try:
        return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).isoformat()
    except (OverflowError, OSError, ValueError):
        return ""
