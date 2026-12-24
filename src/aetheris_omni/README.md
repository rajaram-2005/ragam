# Aetheris-Omni

Offline-first **wind-turbine predictive maintenance & diagnostics** for the edge.

- Zero required cloud dependencies — the core is pure Python standard library
  (SQLite + FTS5, deterministic signal processing).
- Dual operation: **OFFLINE** (edge keeps working, telemetry lands in a local
  outbox) and **ONLINE** (a pluggable transport idempotently drains the outbox).
- Strictly typed, modular, and Protocol-driven so every component can be swapped
  for a stub or a test double.

## Layout
```
src/aetheris_omni/
  contracts.py      # frozen, slotted dataclasses + Modality / RuntimeMode literals
  interfaces.py     # runtime_checkable Protocols (dependency inversion)
  kernel.py         # the 6-step offline-first loop (validate→compress→observe→persist→match→flush)
  klyvaron/engine.py    # per-turbine, per-regime EWMA drift engine
  smrita/sqlite_fts.py  # SQLite + FTS5 local memory with a synced=0 outbox
  sparsiz/compressor.py # delta/deadband compression + token-budgeted packing
  sync/bridge.py        # OfflineOnlineBridge (idempotent key: turbine_id, event_id)
```

## Quick start
```python
from aetheris_omni import Kernel, TurbineEvent

kernel = Kernel(mode="auto")  # offline-first; flushes when connectivity allows
signal = kernel.ingest(TurbineEvent(
    turbine_id="WTG-01", site_id="SITE-A", timestamp=0.0,
    metrics={"wind_speed": 8.0, "gearbox_bearing_temp_c": 88.0, ...},
))
if signal.drift_score >= 0.7:
    skill = kernel.match_skill(signal.fault_domain)  # agentskills.io playbook
```

## Test
```bash
python tests/test_offline_online.py   # 50-tick offline/online acceptance scenario
```

## Packaging note
This package lives beside the repo's existing Klyvaron subsystem. Because a
`pyproject.toml` already describes Klyvaron at the repo root, `aetheris_omni`
ships its **own** src-layout manifest here (`src/aetheris_omni/pyproject.toml`).
Install it with:

```bash
cd src/aetheris_omni && pip install -e .
```
