# Klyvaron subsystem — deployment

This folder holds deployment extras for the offline-first / online edge-AI stack
under `klyvaron/`, `smrita/`, `sparsiz/`, `mcp-server/`, `telemetry/`, `api/`.

## Files
- `compose.override.yml` — optional: enables the in-process simulated sensor feed
  on the API container so `/ws` streams live data without external telemetry.
- `prometheus.yml` — optional scrape config for the gateway (exposes `/health`).

## One-command launch (from repo root, WSL2 Kali / any Docker host)
```bash
docker compose up -d
```
Then:
- Gateway:     http://localhost:8000/health
- MCP bridge:  http://localhost:9000/mcp   (streamable-http, stateless)

## Shared memory
All services mount the `klyvaron-data` volume at `/data` and open
`/data/smrita.db` (SQLite WAL). Events logged by the API or the telemetry feed
are recallable through the MCP `smrita_recall` tool and the `/logs` endpoint.

## Images
Built from the repo-root `Dockerfile` (multi-stage, `python:3.12-slim`). The same
image runs every service; the `command` in `docker-compose.yml` selects the role.

## Alert connectors & shadow mode
Route high-severity events to Slack / Telegram / email / a plant SCADA endpoint /
any webhook with **no core-code changes**. Set the `KLYVARON_CONNECTORS` env var
(JSON list) or mount a `connectors.json` at `/data`, e.g.:

```json
[{"type":"slack","webhook_url":"https://hooks.slack.com/services/xxx"},
 {"type":"scada","url":"https://scada.plant.example/ingest"}]
```

The gateway also exposes `POST /connectors` and the `klyvaron_connectors` MCP tool
to register connectors at runtime (they persist to `/data/connectors.json`). Rapid
repeated breaches are de-duplicated into a single incident timeline. Set
`KLYVARON_SHADOW=1` on the API/MCP services to boot in dry-run mode: scores are
computed but no real alerts fire — ideal for proving accuracy before cut-over.

