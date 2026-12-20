# syntax=docker/dockerfile:1
# Klyvaron subsystem — multi-stage, slim runtime.
# Build context is the repo root (compose mounts it); only the needed dirs are copied.
FROM python:3.12-slim AS builder
ENV UV_COMPILE_BYTECODE=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1
RUN pip install --no-cache-dir uv
WORKDIR /build
# Install runtime deps into an isolated venv (uv keeps it reproducible & fast).
RUN uv venv /opt/venv
RUN uv pip install --python /opt/venv/bin/python \
    fastapi "uvicorn[standard]" websockets "mcp>=2.0.0" paho-mqtt pymodbus

FROM python:3.12-slim AS runtime
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    SMRITA_DB=/data/smrita.db \
    PYTHONPATH=/app
WORKDIR /app
COPY --from=builder /opt/venv /opt/venv
# Application source (pure-Python; no build step required).
COPY klyvaron smrita sparsiz mcp-server telemetry api ./
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 8000 9000
# Default: API gateway. Compose overrides the command per service.
CMD ["python", "-m", "api"]
