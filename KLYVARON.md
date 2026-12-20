# Klyvaron — offline-first / online edge-AI subsystem (Aetheris-omni · ragam)

A self-hosted, zero-paid-cloud stack for live adaptive monitoring of industrial
telemetry (wind-turbine vibration, current, temperature, …). No ML weights, no
GPU, no external model API — everything is deterministic, explainable, and runs
from a single `docker compose up -d`.

## Components

| Path | Role |
|------|------|
| `klyvaron/` | Core online model: EWMA / damped additive Holt-Winters prediction, online CUSUM + dynamic-threshold concept-drift detection, deterministic anomaly scorer with JSON "why" events. |
| `smrita/` | Append-only memory (SQLite WAL, no server). Logs every anomaly, threshold shift and snapshot; queryable recall by channel / anomaly / reason. |
| `sparsiz/` | Telemetry compression: delta + quantize + zlib ("AeroZip SCADA" style). Drops redundant readings; reports raw vs compressed bytes. |
| `mcp-server/` | Stateless 2026 MCP bridge (Python MCP SDK `mcp==2.4.0`, streamable-http + `stateless_http`). Tools: `klyvaron_predict`, `smrita_recall`, `sparsiz_compress`. |
| `telemetry/` | Async ingest: simulated source (offline) + optional MQTT / Modbus, streaming packets into Klyvaron + Smrita. |
| `api/` | FastAPI + WebSocket gateway: `/health`, `/ingest`, `/predict`, `/logs`, `/compression`, `/state`, and live `/ws`. |
| `tests/test_drift_replay.py` | Deterministic replay: synthetic spike → detects anomaly + adapts threshold, logs to Smrita, compresses with measurable reduction. |

## Quick start (WSL2 Kali / any Docker host)

```bash
# 1. Build & launch everything
docker compose up -d --build

# 2. Health
curl -s http://localhost:8000/health | head

# 3. Push a reading (also logged to Smrita)
curl -s -X POST http://localhost:8000/ingest \
     -H 'content-type: application/json' \
     -d '{"channel":"vibration","value":42.0}'

# 4. Recall logged events (or use the MCP tool)
curl -s "http://localhost:8000/logs?anomaly_only=true" | head

# 5. Live stream (WebSocket)
#    wscat -c ws://localhost:8000/ws
```

## Run without Docker (uv)

```bash
uv venv && uv pip install -r <(uv pip compile pyproject.toml)   # or: uv sync
export SMRITA_DB=./data/smrita.db && mkdir -p data

# Gateway
uv run python -m api                      # http://localhost:8000
# MCP bridge (Qwen/Hermes via Ollama/LM Studio call this over HTTP)
uv run --with "mcp==2.4.0" python mcp-server/server.py --transport streamable-http --port 9000
# Simulated live feed
uv run python telemetry/consumer.py
```

## Verifying behaviour (no Docker, stdlib only)

```bash
python tests/test_drift_replay.py
```

Streams a synthetic sensor series with a sudden spike and asserts Klyvaron detects
the anomaly and adapts its threshold, Smrita logs & recalls it, and Sparsiz reports
a measurable byte reduction.

## Design notes / guarantees

- **Online & network-reachable:** the model updates in place on every observation
  and is exposed over HTTP, WebSocket and MCP — it is not offline-only.
- **Zero paid cloud lock-in:** self-hosted, single `docker compose up -d`.
- **No heavy ML / GPU:** prediction & drift use deterministic recursions (EWMA,
  Holt-Winters, CUSUM) — explainable and reproducible.
- **Memory is serverless & append-only:** SQLite WAL; no UPDATE/DELETE path.
