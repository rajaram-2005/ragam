"""Time-Travel Replay — run historical telemetry back through Klyvaron.

Given a stored day of sensor readings (or any log of ``(ts, value)`` pairs), this
replays them through a *fresh* online model and reports how Klyvaron would have
behaved: how many anomalies / drifts it would have raised, and — crucially for
B2B sales demos — the **lead time** between the first detection and a known
failure event, i.e. "we would have flagged this fault N minutes before it broke".

Pure stdlib; deterministic given the same input + engine configuration.
"""

from __future__ import annotations

import json
from typing import Iterable, Optional, Sequence

from .engine import Klyvaron, _chan_key

__all__ = ["replay", "replay_from_store"]


def _normalise(reading):
    """Accept many shapes: (ts,value), {"ts","value",...}, {"value"}."""
    if isinstance(reading, (tuple, list)):
        if len(reading) >= 2:
            ts, value = reading[0], reading[1]
            extra = reading[2] if len(reading) > 2 else {}
            return float(ts), float(value), (extra if isinstance(extra, dict) else {})
        raise ValueError("reading tuple needs at least (ts, value)")
    if isinstance(reading, dict):
        return (
            float(reading.get("ts", 0.0)),
            float(reading["value"]),
            reading,
        )
    raise ValueError("unsupported reading shape")


def replay(
    readings: Sequence,
    *,
    engine: Optional[Klyvaron] = None,
    channel: str = "replay",
    tenant: Optional[str] = None,
    asset: Optional[str] = None,
    failure_ts: Optional[float] = None,
    log: bool = False,
    store=None,
    season_length: int = 1,
) -> dict:
    """Replay ``readings`` through Klyvaron and summarise the outcome.

    Args:
        readings:  iterable of (ts, value) tuples or dicts with at least
                   ``value`` (and optionally ``ts``, ``channel``, ``tenant``,
                   ``asset``, ``regime``).
        engine:    a Klyvaron instance to replay into (a fresh one is created if
                   omitted, keeping the demo isolated from live state).
        failure_ts: timestamp of a known failure; lead-time is measured from the
                    first detected anomaly to this timestamp.
        season_length: Holt-Winters season length used for the replay model.
                    Defaults to 1 (responsive from the first sample) so short
                    historical windows still produce a meaningful verdict.

    Returns a dict with the full event list plus a human summary.
    """
    if engine is None:
        engine = Klyvaron()

    # Pre-create channels with the chosen season length so scoring begins
    # immediately even for short windows (no long bootstrap delay in a demo).
    _seen_keys: set = set()

    events: list[dict] = []
    first_anomaly_ts = None
    anomaly_count = 0
    drift_count = 0
    peak_score = 0.0
    per_channel: dict[str, int] = {}

    for raw in readings:
        ts, value, meta = _normalise(raw)
        ch = meta.get("channel", channel)
        tn = meta.get("tenant", tenant)
        as_ = meta.get("asset", asset)
        regime = meta.get("regime")
        key = _chan_key(ch, tn, as_)
        if key not in _seen_keys:
            _seen_keys.add(key)
            engine.channel(ch, tenant=tn, asset=as_, season_length=season_length)
        ev = engine.observe(
            ch, value, ts=ts, tenant=tn, asset=as_, regime=regime
        )
        events.append(ev)
        if store is not None and log:
            try:
                store.log_event(ev)
                store.log_threshold_shift(ev)
            except Exception:
                pass
        if ev.get("is_anomaly"):
            anomaly_count += 1
            key = _chan_key(ch, tn, as_)
            per_channel[key] = per_channel.get(key, 0) + 1
            peak_score = max(peak_score, ev.get("score", 0.0))
            if first_anomaly_ts is None:
                first_anomaly_ts = ts
        if ev.get("drift_detected"):
            drift_count += 1

    lead_seconds = None
    if first_anomaly_ts is not None and failure_ts is not None:
        lead_seconds = failure_ts - first_anomaly_ts

    summary = {
        "readings": len(events),
        "anomalies": anomaly_count,
        "drifts": drift_count,
        "peak_score": round(peak_score, 3),
        "per_channel_anomalies": per_channel,
        "first_anomaly_ts": first_anomaly_ts,
        "failure_ts": failure_ts,
        "lead_seconds": round(lead_seconds, 3) if lead_seconds is not None else None,
        "caught_failure": (lead_seconds is not None and lead_seconds > 0),
        "narrative": _narrative(
            anomaly_count, drift_count, lead_seconds, failure_ts
        ),
    }
    return {"events": events, "summary": summary}


def _narrative(anomalies: int, drifts: int, lead_seconds, failure_ts) -> str:
    if anomalies == 0:
        return "No anomalies would have been raised on this window."
    base = (
        f"Klyvaron would have raised {anomalies} anomaly event(s) and "
        f"{drifts} threshold adaptation(s)."
    )
    if failure_ts is not None and lead_seconds is not None and lead_seconds > 0:
        return (
            base + f" First detection was {lead_seconds:.1f}s before the recorded "
            f"failure — a demonstrable early-warning lead time."
        )
    return base


def replay_from_store(
    store,
    *,
    channel: Optional[str] = None,
    tenant: Optional[str] = None,
    asset: Optional[str] = None,
    since: Optional[float] = None,
    until: Optional[float] = None,
    failure_ts: Optional[float] = None,
    **kw,
) -> dict:
    """Replay readings pulled back out of the Smrita memory layer.

    This is the literal "time-travel": take events Klyvaron already logged, feed
    their raw values back through a fresh model, and see what *would* have been
    caught (useful when you later improve the model and want to back-test it).
    """
    rows = store.recall(channel=channel, since=since, limit=10_000_000)
    readings = []
    for r in rows:
        ts = r["ts"]
        if until is not None and ts > until:
            continue
        if tenant and r.get("tenant") != tenant:
            continue
        if asset and r.get("asset") != asset:
            continue
        readings.append({
            "ts": ts,
            "value": r["value"],
            "channel": r["channel"],
            "tenant": r.get("tenant"),
            "asset": r.get("asset"),
            "regime": r.get("regime"),
        })
    return replay(readings, failure_ts=failure_ts, **kw)
