# Klyvaron — offline-first / online edge-AI subsystem (Aetheris-omni · ragam)

A self-hosted, zero-paid-cloud stack for live adaptive monitoring of industrial
telemetry (wind-turbine vibration, current, temperature, …). No ML weights, no
GPU, no external model API — everything is deterministic, explainable, and runs
from a single `docker compose up -d`.

## Components

| Path | Role |
|------|------|
| `klyvaron/` | Core online model: EWMA / damped additive Holt-Winters prediction, online CUSUM + dynamic-threshold concept-drift detection, deterministic anomaly scorer with JSON "why" events. Adds **cold-start auto-baseline calibration**, **load/regime-aware adaptation**, **drift explanation cards**, and **shadow / dry-run mode**. |
| `smrita/` | Append-only memory (SQLite WAL, no server). Logs every anomaly, threshold shift and snapshot; queryable recall by channel / tenant / asset / anomaly / reason. Adds **incident timeline** + **alert dispatch log**. |
| `sparsiz/` | Telemetry compression: delta + quantize + zlib ("AeroZip SCADA" style). Drops redundant readings; reports raw vs compressed bytes. Adds **adaptive bandwidth throttling** (weak link coarser; anomaly burst full-res). |
| `alerts/` | One-click alert connectors (Slack / Telegram / email / SCADA / generic webhook, stdlib only) + **live de-duplication** (incident consolidation) + a dispatcher that suppresses shadow-mode events. |
| `mcp-server/` | Stateless 2026 MCP bridge (Python MCP SDK `mcp==2.4.0`, streamable-http + `stateless_http`). Tools: `klyvaron_predict`, `klyvaron_replay`, `klyvaron_fleet`, `klyvaron_incidents`, `smrita_recall`, `sparsiz_compress`, `klyvaron_connectors`. |
| `telemetry/` | Async ingest: simulated source (offline, optionally regime-tagged) + optional MQTT / Modbus, streaming packets into Klyvaron + Smrita + the alert layer. |
| `api/` | FastAPI + WebSocket gateway: `/health`, `/ingest`, `/predict`, `/logs`, `/compression`, `/state`, `/fleet`, `/replay`, `/incidents`, `/connectors`, `/shadow`, and live `/ws`. |
| `tests/test_drift_replay.py` | Deterministic replay: synthetic spike → detects anomaly + adapts threshold, logs to Smrita, compresses with measurable reduction. |
| `tests/test_production_features.py` | Deterministic coverage of all 9 production features (calibration, regimes, cards, shadow, replay, adaptive bandwidth, dedup, connectors, multi-tenant fleet). |

## Production features (what makes it pilot-ready)

1. **Auto-Baseline Calibration (cold-start).** Start a channel in calibration
   mode (`calibration_window=N`); Klyvaron buffers the first N live samples,
   learns level + a robust MAD-based scale, then begins scoring — so plugging
   into a new turbine never false-alarms on the first reading.
2. **Seasonal & load-aware adaptation.** Each operating *regime* (e.g.
   `low_wind` vs `high_wind`, or an explicit load tag) keeps its own isolated
   Holt-Winters + dynamic-threshold state, so a normal gust under high wind is
   not mistaken for a fault.
3. **Drift explanation cards ("Why I Adapted").** Every threshold shift emits a
   structured `adaptation` object with a plain-English `plain_english` sentence,
   before/after bounds, and the % change — full explainability, zero black box.
4. **Shadow / dry-run mode.** Run live beside an existing SCADA system; the model
   computes scores but marks events `shadow=true` / `actionable=false` and the
   alert layer never fires — prove accuracy before switching it on.
5. **Time-Travel Replay (smrita).** Feed a past day of telemetry back through a
   fresh model to show *how early* Klyvaron would have caught a fault (lead time
   before a known `failure_ts`) — a powerful B2B demo.
6. **Adaptive Bandwidth Throttling (sparsiz).** On a weak link, coarsen
   quantisation (smaller payload); the instant an anomaly crosses the warning
   band, switch to a full-resolution *burst* with no detail dropped.
7. **Live Alert De-duplication.** Rapid repeated breaches collapse into one
   *incident* timeline, so operators get one notification, not alert fatigue.
8. **One-Click Webhook & Alert Connectors.** Route high-severity events to
   Slack / Telegram / email / a plant SCADA endpoint / any webhook — configured
   via env or a mounted `/data/connectors.json`, no core-code changes.
9. **Multi-Tenant Fleet View.** Namespace every stream by `tenant` + `asset`;
   state and thresholds are isolated per (tenant, asset, channel); `/fleet`
   rolls everything up.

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
# Simulated live feed (optionally regime-tagged via SIM_REGIME_CYCLE=N)
uv run python telemetry/consumer.py
```

## Verifying behaviour (no Docker, stdlib only)

```bash
python tests/test_drift_replay.py          # core drift replay
python tests/test_production_features.py    # all 9 production features
```

## Alert connectors (one-click, no code changes)

Set `KLYVARON_CONNECTORS` (JSON list) or mount `/data/connectors.json`:

```json
[
  {"type":"slack",      "webhook_url":"https://hooks.slack.com/services/xxx"},
  {"type":"telegram",   "token":"123:ABC", "chat_id":"-100123"},
  {"type":"email",      "smtp_host":"smtp.example.com", "smtp_port":587,
   "to":"ops@example.com", "from":"klyvaron@example.com", "user":"...", "password":"..."},
  {"type":"scada",      "url":"https://scada.plant.example/ingest"},
  {"type":"webhook",    "url":"https://alerts.example.com/klyvaron"}
]
```

Register at runtime via `POST /connectors` (or the `klyvaron_connectors` MCP
tool); they persist to `/data/connectors.json`. Shadow-mode events are never
dispatched.

## Design notes / guarantees

- **Online & network-reachable:** the model updates in place on every observation
  and is exposed over HTTP, WebSocket and MCP — it is not offline-only.
- **Zero paid cloud lock-in:** self-hosted, single `docker compose up -d`.
- **No heavy ML / GPU:** prediction & drift use deterministic recursions (EWMA,
  Holt-Winters, CUSUM) — explainable and reproducible.
- **Memory is serverless & append-only:** SQLite WAL; no UPDATE/DELETE path.


## Wind-turbine package (`aetheris_omni`)

`src/aetheris_omni/` is a **separate, zero-dependency package** for wind-turbine
predictive maintenance. It is not a second implementation of the subsystem above —
it is a wind-domain layer built *on top of* it:

| Concern | Reused from this subsystem | Added by `aetheris_omni` |
|---|---|---|
| Online model / drift | `klyvaron` (Holt-Winters + CUSUM + dynamic threshold + cold-start calibration) | wind regimes, fault domains, `PredictionSignal` |
| Compression | `sparsiz` (delta + quantise + zlib, reversible) | per-metric deadband frame, token-budgeted packing |
| Memory | `smrita` (append-only SQLite, WAL) | offline **outbox** + FTS5 recall |
| Alerting | `alerts` (incident consolidator + connectors) | an event dict the root pipeline consumes unchanged |

```bash
python tests/test_offline_online.py     # 23 acceptance + regression tests, stdlib only
```

### The naming trap (read this before importing)

Both layers use the names **Klyvaron**, **Smrita** and **Sparsiz**, and they are
*not* the same objects:

```python
from klyvaron import Klyvaron          # root online model: observe(channel, value, ts, ...) -> dict
from aetheris_omni import Klyvaron     # wind facade:       observe(TurbineEvent)        -> PredictionSignal
```

When both are importable, `from klyvaron import Klyvaron` binds the **root** one
regardless of `sys.path` order — guessing is not safe. Use
`aetheris_omni.describe_layers()` to see which is which and
`aetheris_omni.assert_distinct()` to assert they have not collapsed together.
