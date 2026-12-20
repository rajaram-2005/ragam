"""Klyvaron MCP bridge — stateless 2026 Model Context Protocol server.

Exposes three tools to any local or remote LLM host (Qwen / Hermes via Ollama or
LM Studio) over HTTP with **zero session handshake**:

    * klyvaron_predict — feed readings into the live online model and return the
                         next-step forecast, residual, adaptive threshold, drift
                         flag and the explanation of *why* the model adapted.
    * smrita_recall    — query the append-only memory (by channel / anomaly /
                         drift-reason).
    * sparsiz_compress — compress a telemetry buffer and report the byte saving.

Spec: MCP 2026-07-28, Python MCP SDK 2.x, streamable-http transport.
Run:  uv run mcp-server/server.py            (or)  python mcp-server/server.py
"""

from __future__ import annotations

import os
import sys

# Make the repo root importable (the directory name contains a hyphen and is not
# a valid Python package, so we run this file directly rather than as a module).
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from mcp.server.mcpserver import MCPServer  # MCP Python SDK 2.x (FastMCP was renamed)

from klyvaron import get_engine
from smrita import open_store
from sparsiz import compress_telemetry

DB_PATH = os.environ.get("SMRITA_DB", os.path.join(ROOT, "data", "smrita.db"))

engine = get_engine()


def _store():
    return open_store(DB_PATH)


mcp = MCPServer("klyvaron-bridge")


@mcp.tool()
def klyvaron_predict(
    readings: list,
    channel: str = "default",
    log: bool = True,
) -> dict:
    """Run readings through the live Klyvaron online model and return the result.

    Args:
        readings: a list of numbers, OR a list of {"value": float, "ts"?: float}
                  objects for richer control.
        channel:   sensor channel name (created automatically on first use).
        log:       if true, persist each event to Smrita memory.

    Returns the last event plus a summary (counts, last threshold / sigma).
    """
    events = []
    store = _store() if log else None
    for i, r in enumerate(readings):
        if isinstance(r, dict):
            value = float(r["value"])
            ts = r.get("ts")
        else:
            value = float(r)
            ts = None
        ev = engine.observe(channel, value, ts=ts)
        if store is not None:
            store.log_event(ev)
            store.log_threshold_shift(ev)
        events.append(ev)

    last = events[-1] if events else {}
    return {
        "channel": channel,
        "processed": len(events),
        "anomalies": sum(1 for e in events if e.get("is_anomaly")),
        "drifts": sum(1 for e in events if e.get("drift_detected")),
        "last": last,
        "summary": engine.summary().get(channel),
    }


@mcp.tool()
def smrita_recall(
    channel: str = "",
    limit: int = 20,
    anomaly_only: bool = False,
    reason: str = "",
) -> list:
    """Recall logged events from the Smrita memory layer.

    Args:
        channel:      restrict to one sensor channel (empty = all).
        limit:        max rows to return.
        anomaly_only: only return flagged anomalies.
        reason:       substring match against the drift/adaptation reason.

    Returns a list of event records (JSON-serialisable).
    """
    store = _store()
    if reason:
        rows = store.recall_by_reason(reason, limit=limit)
    else:
        rows = store.recall(
            channel=channel or None, anomaly_only=anomaly_only, limit=limit
        )
    return [dict(r) for r in rows]


@mcp.tool()
def sparsiz_compress(values: list, scale: float = 1000.0) -> dict:
    """Compress a telemetry buffer (AeroZip-SCADA delta + quantize + zlib).

    Args:
        values: list of sensor readings (numbers).
        scale:  quantisation resolution (samples are stored as round(x*scale)).

    Returns raw/compressed byte counts, the compression ratio, the number of
    redundant readings dropped, and the compressed blob as hex.
    """
    rep = compress_telemetry(values, scale=float(scale))
    blob = rep.pop("blob")
    rep["blob_hex"] = blob.hex()
    rep["wire_format"] = "zlib(deflate(header + int-deltas))"
    return rep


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
