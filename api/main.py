"""Klyvaron online gateway — FastAPI + WebSocket.

Exposes the live online model over HTTP and WebSockets:
  GET  /health            system + model + memory status
  POST /ingest            push one reading -> event (also logged to Smrita)
  GET  /predict           one-shot predict+observe for a value
  GET  /logs              recall Smrita events (by channel / anomaly / reason)
  GET  /compression       Sparsiz byte-reduction report on recent readings
  GET  /state             current per-channel model state
  WS   /ws                live stream of every model event as it happens

Run:  uv run api          (or)  uvicorn api.main:app --port 8000
"""

from __future__ import annotations

import asyncio
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from klyvaron import get_engine
from smrita import open_store
from sparsiz import compress_telemetry

DB_PATH = os.environ.get("SMRITA_DB", os.path.join(ROOT, "data", "smrita.db"))
engine = get_engine()
store = open_store(DB_PATH)

_SUBSCRIBERS: set[asyncio.Queue] = set()


def _on_event(event: dict) -> None:
    """Persist every event to Smrita and fan it out to WebSocket subscribers."""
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
    if os.environ.get("ENABLE_SIM_FEED") == "1":
        from telemetry.consumer import SimulatedSensorSource, run as run_telemetry

        task = asyncio.create_task(
            run_telemetry(SimulatedSensorSource(), db_path=DB_PATH)
        )
        yield
        task.cancel()
    else:
        yield


app = FastAPI(title="Klyvaron Online Gateway", version="0.1.0", lifespan=_lifespan)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "model": "klyvaron-online",
        "channels": engine.channels(),
        "engine": engine.summary(),
        "memory": store.stats(),
    }


@app.post("/ingest")
async def ingest(payload: dict):
    channel = payload.get("channel", "default")
    value = float(payload["value"])
    ts = payload.get("ts")
    event = engine.observe(channel, value, ts=ts)
    return event


@app.get("/predict")
async def predict(channel: str = "default", value: float = 0.0):
    return engine.observe(channel, float(value))


@app.get("/logs")
async def logs(
    channel: str = "",
    limit: int = 50,
    anomaly_only: bool = False,
    reason: str = "",
):
    if reason:
        rows = store.recall_by_reason(reason, limit=limit)
    else:
        rows = store.recall(channel=channel or None, anomaly_only=anomaly_only, limit=limit)
    return [dict(r) for r in rows]


@app.get("/compression")
async def compression(channel: str = "default", n: int = 256, scale: float = 1000.0):
    values = engine.recent(channel, n)
    if not values:
        return {"note": "no readings yet for this channel", "num_values": 0}
    rep = compress_telemetry(values, scale=float(scale))
    rep.pop("blob", None)
    return rep


@app.get("/state")
async def state(channel: str = ""):
    if channel:
        ch = engine._channels.get(channel)
        if not ch:
            return JSONResponse({"error": "unknown channel"}, status_code=404)
        return {
            "channel": channel,
            "observed": ch.n_observed,
            "anomalies": ch.n_anomalies,
            "drifts": ch.n_drifts,
            "last_threshold": ch.drift.threshold(),
            "last_sigma": ch.drift.sigma,
        }
    return {"channels": engine.summary()}


@app.websocket("/ws")
async def ws(websocket: WebSocket):
    await websocket.accept()
    q: asyncio.Queue = asyncio.Queue()
    _SUBSCRIBERS.add(q)
    try:
        # Send an initial snapshot so a client connects to something useful.
        await websocket.send_json({"type": "hello", "channels": engine.channels()})
        while True:
            event = await q.get()
            await websocket.send_json({"type": "event", **event})
    except WebSocketDisconnect:
        pass
    finally:
        _SUBSCRIBERS.discard(q)
