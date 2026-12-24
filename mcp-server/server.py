"""Klyvaron MCP bridge — stateless 2026 Model Context Protocol server.

Exposes tools to any local or remote LLM host (Qwen / Hermes via Ollama or
LM Studio) over HTTP with **zero session handshake**:

    * klyvaron_predict   — feed readings into the live online model; returns
                           forecast, residual, adaptive threshold, drift flag,
                           the "why I adapted" card, and (multi-tenant aware)
                           tenant / asset / regime scoping.
    * klyvaron_replay    — time-travel: replay past telemetry through a fresh
                           model and report lead-time before a known failure.
    * klyvaron_fleet     — multi-tenant fleet rollup (tenant -> asset -> channel).
    * klyvaron_incidents — live de-duplicated incident timeline.
    * smrita_recall      — query the append-only memory (channel / tenant /
                           asset / anomaly / drift-reason).
    * sparsiz_compress   — compress a telemetry buffer (adaptive bandwidth aware).
    * klyvaron_connectors— list / register one-click alert connectors.

Spec: MCP 2026-07-28, Python MCP SDK 2.x, streamable-http transport.
Run:  uv run mcp-server/server.py            (or)  python mcp-server/server.py
"""

from __future__ import annotations

import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from mcp.server.mcpserver import MCPServer  # MCP Python SDK 2.x (FastMCP was renamed)

from klyvaron import get_engine
from klyvaron.replay import replay as time_travel
from smrita import open_store
from sparsiz import compress_telemetry, compress_adaptive
from alerts.dispatcher import get_dispatcher, _build_connector

DB_PATH = os.environ.get("SMRITA_DB", os.path.join(ROOT, "data", "smrita.db"))

engine = get_engine()
dispatcher = get_dispatcher()  # connectors auto-loaded from env / /data/connectors.json


def _store():
    return open_store(DB_PATH)


mcp = MCPServer("klyvaron-bridge")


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


@mcp.tool()
def klyvaron_predict(
    readings: list,
    channel: str = "default",
    tenant: str = "",
    asset: str = "",
    regime: str = "",
    shadow: bool = False,
    calibrate: bool = False,
    window: int = 60,
    log: bool = True,
) -> dict:
    """Run readings through the live Klyvaron online model and return the result.

    Args:
        readings: list of numbers, OR list of {"value": float, "ts"?: float}.
        channel:  sensor channel name (created automatically on first use).
        tenant:   optional fleet/tenant namespace (isolated state).
        asset:    optional asset/site namespace within a tenant.
        regime:   optional operating-regime tag (e.g. "high_wind") for load-aware
                  thresholds; omit for the default regime.
        shadow:   if true, run dry-run (scores computed, no real alerts fire).
        calibrate: if true, put the channel into cold-start calibration for the
                   first ``window`` samples before live scoring begins.
        window:   calibration window size (used when calibrate=true).
        log:      if true, persist each event to Smrita memory.

    Returns the last event plus a summary (counts, last threshold / sigma).
    """
    tn = tenant or None
    as_ = asset or None
    rg = regime or None

    if calibrate:
        engine.start_calibration(channel, tenant=tn, asset=as_, window=int(window))

    events = []
    store = _store() if log else None
    for i, r in enumerate(readings):
        if isinstance(r, dict):
            value = float(r["value"])
            ts = r.get("ts")
        else:
            value = float(r)
            ts = None
        ev = engine.observe(
            channel, value, ts=ts, tenant=tn, asset=as_, regime=rg, shadow=shadow,
        )
        if store is not None:
            try:
                store.log_event(ev)
                store.log_threshold_shift(ev)
            except Exception:
                pass
        events.append(ev)

    last = events[-1] if events else {}
    return {
        "channel": channel,
        "tenant": tn,
        "asset": as_,
        "processed": len(events),
        "anomalies": sum(1 for e in events if e.get("is_anomaly")),
        "drifts": sum(1 for e in events if e.get("drift_detected")),
        "last": last,
        "summary": engine.summary().get(
            f"{tn or '_'}::{as_ or '_'}::{channel}", {}
        ),
    }


@mcp.tool()
def klyvaron_replay(
    readings: list,
    channel: str = "replay",
    tenant: str = "",
    asset: str = "",
    failure_ts: float = 0.0,
) -> dict:
    """Time-travel: replay past telemetry through a fresh model.

    Args:
        readings: list of {"ts": float, "value": float, ...} or (ts, value) tuples.
        channel:  channel name for the replay.
        tenant/asset: optional namespaces.
        failure_ts: timestamp of a known failure; lead-time is measured from the
                    first detected anomaly to this timestamp.

    Returns a summary including how many anomalies/drifts would have been raised
    and the early-warning lead time before the failure.
    """
    out = time_travel(
        readings,
        channel=channel,
        tenant=tenant or None,
        asset=asset or None,
        failure_ts=failure_ts or None,
    )
    return out["summary"]


@mcp.tool()
def klyvaron_fleet() -> dict:
    """Multi-tenant fleet rollup: tenant -> asset -> per-channel health."""
    return {"fleet": engine.fleet()}


@mcp.tool()
def klyvaron_incidents(
    channel: str = "", tenant: str = "", asset: str = "",
    status: str = "", limit: int = 50,
) -> list:
    """Recall the live de-duplicated incident timeline from Smrita memory."""
    store = _store()
    rows = store.incidents(
        channel=channel or None, tenant=tenant or None, asset=asset or None,
        status=status or None, limit=limit,
    )
    return [dict(r) for r in rows]


@mcp.tool()
def smrita_recall(
    channel: str = "",
    tenant: str = "",
    asset: str = "",
    limit: int = 20,
    anomaly_only: bool = False,
    reason: str = "",
) -> list:
    """Recall logged events from the Smrita memory layer.

    Args:
        channel/tenant/asset: scope the recall (empty = all).
        limit:          max rows to return.
        anomaly_only:   only return flagged anomalies.
        reason:         substring match against the drift/adaptation reason.

    Returns a list of event records (JSON-serialisable).
    """
    store = _store()
    if reason:
        rows = store.recall_by_reason(reason, limit=limit)
    else:
        rows = store.recall(
            channel=channel or None, tenant=tenant or None, asset=asset or None,
            anomaly_only=anomaly_only, limit=limit,
        )
    return [dict(r) for r in rows]


@mcp.tool()
def sparsiz_compress(
    values: list, scale: float = 1000.0,
    link_quality: float = 1.0, anomaly_score: float = 0.0, adaptive: bool = False,
) -> dict:
    """Compress a telemetry buffer (AeroZip-SCADA delta + quantize + zlib).

    Args:
        values:        list of sensor readings (numbers).
        scale:         quantisation resolution (samples stored as round(x*scale)).
        link_quality:  0..1 link estimate; when ``adaptive`` is true a weak link
                       coarsens compression automatically.
        anomaly_score: current score; when ``adaptive`` and >= 1.0 a full-res
                       burst is sent instead (no detail dropped).
        adaptive:      enable link-aware bandwidth throttling.

    Returns raw/compressed byte counts, the compression ratio, redundant readings
    dropped, the mode used, and the compressed blob as hex.
    """
    if adaptive:
        rep = compress_adaptive(
            values, link_quality=link_quality, anomaly_score=anomaly_score,
            scale=float(scale),
        )
    else:
        rep = compress_telemetry(values, scale=float(scale))
    blob = rep.pop("blob")
    rep["blob_hex"] = blob.hex()
    rep["wire_format"] = "zlib(deflate(header + int-deltas))"
    return rep


@mcp.tool()
def klyvaron_connectors(action: str = "list", spec: dict = None) -> dict:
    """List or register one-click alert connectors (Slack/Telegram/email/SCADA/webhook).

    Args:
        action: "list" or "add".
        spec:   connector definition for "add", e.g.
                {"type":"slack","webhook_url":"https://hooks.slack.com/..."}

    Connectors registered here are persisted to /data/connectors.json so they
    survive restarts — no core code changes required.
    """
    if action == "add":
        if not spec:
            return {"error": "spec required for add"}
        c = _build_connector(spec)
        if c is None:
            return {"error": "invalid connector spec"}
        dispatcher.add(c)
        _persist_connector(spec)
        return {"added": c.name, "kind": c.kind,
                "total": len(dispatcher.connectors)}
    return {
        "connectors": [{"name": c.name, "kind": c.kind} for c in dispatcher.connectors],
        "min_severity": dispatcher.min_severity,
        "shadow_suppress": dispatcher.shadow_suppress,
    }


def main(transport: str = "streamable-http", host: str = "0.0.0.0", port: int = 9000):
    # streamable-http + stateless_http = no session handshake required by clients
    # (exactly the 2026-07-28 stateless MCP profile local/remote LLMs expect).
    mcp.run(
        transport=transport,
        host=host,
        port=port,
        stateless_http=(transport == "streamable-http"),
    )


if __name__ == "__main__":
    import argparse

    p = argparse.ArgumentParser(description="Klyvaron MCP bridge")
    p.add_argument("--transport", default="streamable-http",
                   choices=["streamable-http", "stdio", "sse"])
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=9000)
    args = p.parse_args()
    main(transport=args.transport, host=args.host, port=args.port)
