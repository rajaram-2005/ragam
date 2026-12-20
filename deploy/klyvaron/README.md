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
