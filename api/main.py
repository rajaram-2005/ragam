"""Klyvaron online gateway — FastAPI + WebSocket.

Exposes the live online model over HTTP and WebSockets. This revision adds the
production features on top of the deterministic core:

  GET  /health            system + model + memory + alerting status
  POST /ingest            push one reading (tenant / asset / regime / shadow aware)
  GET  /predict           one-shot predict+observe for a value
  GET  /logs              recall Smrita events (channel / tenant / asset / reason)
  GET  /compression       Sparsiz byte-reduction (adaptive bandwidth aware)
  GET  /state             current per-channel model state
  GET  /fleet             multi-tenant rollup (tenant -> asset -> channels)
  POST /replay            time-travel: replay past telemetry through a fresh model
  GET  /incidents         live de-duplicated incident timeline
  GET/POST /connectors    one-click alert connectors (Slack/Telegram/email/SCADA)
  POST /shadow            toggle shadow / dry-run mode for a channel
  WS   /ws                live stream of every model event as it happens

Run:  uv run api          (or)  uvicorn api.main:app --port 8000
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import time

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from contextlib import asynccontextmanager

from fastapi import FastAPI, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from klyvaron import get_engine
from klyvaron.replay import replay as time_travel
from smrita import open_store
from sparsiz import compress_telemetry, compress_adaptive
from alerts.dispatcher import get_dispatcher

DB_PATH = os.environ.get("SMRITA_DB", os.path.join(ROOT, "data", "smrita.db"))
engine = get_engine()
store = open_store(DB_PATH)

# Alerting layer (connectors auto-loaded from env / /data/connectors.json).
dispatcher = get_dispatcher()
dispatcher.store = store
dispatcher.consolidator.store = store

_SUBSCRIBERS: set[asyncio.Queue] = set()


def _on_event(event: dict) -> None:
    """Persist every event to Smrita, de-duplicate into incidents, dispatch alerts."""
    try:
        # Resolve incident id first so the stored event carries it.
        res = dispatcher.dispatch(event)
        event["incident_id"] = res.get("incident_id")
    except Exception:
        pass
    try:
        store.log_event(event)
        store.log_threshold_shift(event)
    except Exception:
        pass
    for q in list(_SUBSCRIBERS):
        try:
            q.put_nowait(event)
        except Exception:
            pass


engine.register_hook(_on_event)


@asynccontextmanager
async def _lifespan(app: FastAPI):
    # Optional in-process simulated feed so /ws shows live data without external
    # telemetry. Disabled by default; enable with ENABLE_SIM_FEED=1.
    sim_task = None
    if os.environ.get("ENABLE_SIM_FEED") == "1":
        from telemetry.consumer import SimulatedSensorSource, run as run_telemetry

        sim_task = asyncio.create_task(run_telemetry(SimulatedSensorSource(), db_path=DB_PATH))

    # Background ticker: close incidents quiet longer than the consolidation window.
    stop = asyncio.Event()

    async def _tick():
        while not stop.is_set():
            await asyncio.sleep(30)
            try:
                dispatcher.tick(time.time())
            except Exception:
                pass

    tick_task = asyncio.create_task(_tick())
    try:
        yield
    finally:
        stop.set()
        if sim_task:
            sim_task.cancel()
        tick_task.cancel()


app = FastAPI(title="Klyvaron Online Gateway", version="0.2.0", lifespan=_lifespan)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "model": "klyvaron-online",
        "shadow_mode": engine._shadow,
        "channels": engine.channels(),
        "engine": engine.summary(),
        "memory": store.stats(),
        "alerting": {
            "connectors": [c.name for c in dispatcher.connectors],
            "min_severity": dispatcher.min_severity,
            "shadow_suppress": dispatcher.shadow_suppress,
        },
    }


@app.get("/metrics")
async def metrics():
    """Minimal Prometheus text-exposition endpoint for the incident alert rule.

    Exposes open-incident count and memory/engine gauges so an operator can alert
    the moment Klyvaron opens an incident (or anomaly volume spikes) without
    building a custom exporter.
    """
    stats = store.stats()
    open_incidents = len(store.incidents(status="open"))
    mem = engine.summary()
    lines = [
        "# HELP klyvaron_open_incidents Number of currently open (un-closed) incidents",
        "# TYPE klyvaron_open_incidents gauge",
        f"klyvaron_open_incidents {open_incidents}",
        "# HELP klyvaron_total_anomalies Total anomalies recorded in memory",
        "# TYPE klyvaron_total_anomalies counter",
        f"klyvaron_total_anomalies {stats['anomalies']}",
        "# HELP klyvaron_total_events Total events recorded in memory",
        "# TYPE klyvaron_total_events counter",
        f"klyvaron_total_events {stats['events']}",
        "# HELP klyvaron_threshold_shifts Total threshold adaptations recorded",
        "# TYPE klyvaron_threshold_shifts counter",
        f"klyvaron_threshold_shifts {stats['threshold_shifts']}",
        "# HELP klyvaron_channels Number of live model channels",
        "# TYPE klyvaron_channels gauge",
        f"klyvaron_channels {len(mem)}",
        "# HELP klyvaron_shadow_mode Whether the engine is in dry-run/shadow mode",
        "# TYPE klyvaron_shadow_mode gauge",
        f"klyvaron_shadow_mode {1 if engine._shadow else 0}",
    ]
    return Response("\n".join(lines) + "\n", media_type="text/plain")


@app.post("/ingest")
async def ingest(payload: dict):
    channel = payload.get("channel", "default")
    value = float(payload["value"])
    ts = payload.get("ts")
    event = engine.observe(
        channel, value, ts=ts,
        tenant=payload.get("tenant"),
        asset=payload.get("asset"),
        regime=payload.get("regime"),
        shadow=payload.get("shadow"),
        calibration_window=payload.get("calibration_window", 0),
        regime_bands=payload.get("regime_bands"),
    )
    return event


@app.get("/predict")
async def predict(
    channel: str = "default", value: float = 0.0, ts: float = None,
    tenant: str = "", asset: str = "", regime: str = "", shadow: bool = False,
):
    return engine.observe(
        channel, float(value), ts=ts or None,
        tenant=tenant or None, asset=asset or None,
        regime=regime or None, shadow=shadow or None,
    )


@app.get("/logs")
async def logs(
    channel: str = "", tenant: str = "", asset: str = "",
    limit: int = 50, anomaly_only: bool = False, reason: str = "",
):
    if reason:
        rows = store.recall_by_reason(reason, limit=limit)
    else:
        rows = store.recall(
            channel=channel or None, tenant=tenant or None, asset=asset or None,
            anomaly_only=anomaly_only, limit=limit,
        )
    return [dict(r) for r in rows]


@app.get("/compression")
async def compression(
    channel: str = "default", n: int = 256, scale: float = 1000.0,
    link_quality: float = 1.0, anomaly_score: float = 0.0, adaptive: bool = False,
    tenant: str = "", asset: str = "",
):
    values = _recent(channel, tenant or None, asset or None, n)
    if not values:
        return {"note": "no readings yet for this channel", "num_values": 0}
    if adaptive:
        rep = compress_adaptive(
            values, link_quality=link_quality, anomaly_score=anomaly_score,
            scale=float(scale),
        )
    else:
        rep = compress_telemetry(values, scale=float(scale))
    rep.pop("blob", None)
    return rep


def _recent(channel: str, tenant: Optional[str], asset: Optional[str], n: int = 256):
    """Resolve a channel by (tenant, asset, name) and return its recent values."""
    if tenant or asset:
        return engine.recent(channel, tenant=tenant, asset=asset, n=n)
    # No tenant/asset: match by raw channel name across all composite keys.
    for k in engine.channels():
        c = engine._channels[k]
        if c.name == channel:
            return c.recent(n)
    return []


@app.get("/state")
async def state(channel: str = "", tenant: str = "", asset: str = ""):
    if channel:
        key = None
        # Resolve composite key (tenant/asset aware).
        for k in engine.channels():
            c = engine._channels[k]
            if c.name == channel and (tenant or "") == (c.tenant or "") \
               and (asset or "") == (c.asset or ""):
                key = k
                break
        ch = engine._channels.get(key) if key else None
        if not ch:
            return JSONResponse({"error": "unknown channel"}, status_code=404)
        return {
            "channel": channel,
            "tenant": ch.tenant,
            "asset": ch.asset,
            "mode": ch.mode,
            "calibration_progress": ch.calibration_progress(),
            "observed": ch.n_observed,
            "anomalies": ch.n_anomalies,
            "drifts": ch.n_drifts,
            "regimes": list(ch.regimes.keys()),
            "last_threshold": ch.drift.threshold() if ch.drift else None,
            "last_sigma": ch.drift.sigma if ch.drift else None,
        }
    return {"channels": engine.summary()}


@app.get("/fleet")
async def fleet():
    """Multi-tenant rollup: tenant -> asset -> channel health."""
    return {"fleet": engine.fleet()}


@app.post("/replay")
async def replay(payload: dict):
    """Time-travel: replay past telemetry through a fresh model.

    Body: {readings:[{ts,value,channel?,tenant?,asset?,regime?}...],
           failure_ts?:number, channel?, tenant?, asset?, limit?}
    """
    readings = payload.get("readings", [])
    if not readings:
        return JSONResponse({"error": "no readings supplied"}, status_code=400)
    out = time_travel(
        readings,
        channel=payload.get("channel", "replay"),
        tenant=payload.get("tenant"),
        asset=payload.get("asset"),
        failure_ts=payload.get("failure_ts"),
    )
    summary = out["summary"]
    # Keep the payload small: only surface a few example anomaly events.
    sample = [e for e in out["events"] if e.get("is_anomaly")][:5]
    return {"summary": summary, "sample_anomalies": sample}


@app.get("/incidents")
async def incidents(
    channel: str = "", tenant: str = "", asset: str = "",
    status: str = "", limit: int = 50,
):
    rows = store.incidents(
        channel=channel or None, tenant=tenant or None, asset=asset or None,
        status=status or None, limit=limit,
    )
    return [dict(r) for r in rows]


@app.get("/connectors")
async def list_connectors():
    return {
        "connectors": [
            {"name": c.name, "kind": c.kind} for c in dispatcher.connectors
        ],
        "min_severity": dispatcher.min_severity,
        "shadow_suppress": dispatcher.shadow_suppress,
    }


@app.post("/connectors")
async def add_connector(payload: dict):
    """One-click connector registration (persisted to /data/connectors.json)."""
    from alerts.dispatcher import _build_connector

    c = _build_connector(payload)
    if c is None:
        return JSONResponse({"error": "invalid connector spec"}, status_code=400)
    dispatcher.add(c)
    _persist_connector(payload)
    return {"added": c.name, "kind": c.kind,
            "total": len(dispatcher.connectors)}


def _persist_connector(spec: dict) -> None:
    path = os.environ.get(
        "KLYVARON_CONNECTORS_FILE",
        os.path.join(os.environ.get("DATA_DIR", "/data"), "connectors.json"),
    )
    try:
        existing = json.load(open(path)) if os.path.exists(path) else []
    except Exception:
        existing = []
    existing.append(spec)
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as fh:
            json.dump(existing, fh, indent=2)
    except Exception:
        pass


@app.post("/shadow")
async def shadow(payload: dict):
    """Toggle shadow / dry-run mode for a channel (no real alerts fire)."""
    channel = payload["channel"]
    enabled = bool(payload.get("enabled", True))
    engine.set_shadow(
        channel, tenant=payload.get("tenant"), asset=payload.get("asset"),
        value=enabled,
    )
    return {"channel": channel, "shadow": enabled}


@app.websocket("/ws")
async def ws(websocket: WebSocket):
    await websocket.accept()
    q: asyncio.Queue = asyncio.Queue()
    _SUBSCRIBERS.add(q)
    try:
        await websocket.send_json({
            "type": "hello",
            "channels": engine.channels(),
            "shadow_mode": engine._shadow,
        })
        while True:
            event = await q.get()
            await websocket.send_json({"type": "event", **event})
    except WebSocketDisconnect:
        pass
    finally:
        _SUBSCRIBERS.discard(q)
