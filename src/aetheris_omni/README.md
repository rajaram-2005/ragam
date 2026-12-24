# Aetheris-Omni

Offline-first **wind-turbine predictive maintenance & diagnostics** for the edge.

- **Zero required cloud dependencies** — the core is pure Python standard library
  plus SQLite (FTS5).
- **Built on the repository's own proven components**, not a parallel reimplementation.
- Dual operation: **OFFLINE** (the edge keeps working; telemetry lands in a local
  outbox) and **ONLINE** (a pluggable transport idempotently drains the outbox).
- Strictly typed and Protocol-driven, so every component can be swapped for a
  stub or a test double.

## Architecture: a wind-domain layer over the existing edge stack

This package deliberately **does not** reimplement drift detection, storage or
compression. The repository already ships tested implementations of all three;
`aetheris_omni` adapts them to the wind-turbine domain:

| Concern | Implementation reused | What this package adds |
|---|---|---|
| Online model / drift | `klyvaron` — Holt-Winters + CUSUM + dynamic threshold + cold-start calibration + shadow mode + multi-tenant | wind regimes, fault domains, `PredictionSignal` |
| Telemetry compression | `sparsiz` — delta + quantise + zlib, reversible, adaptive bandwidth | per-metric deadband frame, token-budgeted packing |
| Anomaly / incident memory | `smrita` — append-only SQLite (WAL), incidents, threshold shifts, snapshots | offline **outbox** with idempotent sync, FTS5 recall |
| Alert de-duplication | `alerts` — incident consolidator + webhook/Slack/Telegram/email connectors | an event dict the root pipeline consumes unchanged |

`Kernel.as_event_dict()` emits the same dict shape the root `alerts` dispatcher,
`smrita.Store` and `api` gateway already consume, so a turbine fault flows into
the existing incident de-duplication and connectors with **no translation layer**
(covered by `test_interop_with_root_pipeline`).

## Layout
```
src/aetheris_omni/
  contracts.py        # frozen, slotted dataclasses + Modality / RuntimeMode literals
  interfaces.py       # runtime_checkable Protocols (dependency inversion)
  domains.py          # THE JOIN: telemetry keys -> fault domains -> playbooks
  skills.py           # agentskills.io loader: resolves + parses SKILL.md from disk
  interop.py          # two-way conversion + the shared-name hazard, made explicit
  kernel.py           # the 6-step offline-first loop
  klyvaron/engine.py      # wind-domain facade over the repo's online engine
  smrita/sqlite_fts.py    # SQLite + FTS5 local memory with a synced=0 outbox
  sparsiz/compressor.py   # reversible deadband/delta compression + token packing
  sync/bridge.py          # OfflineOnlineBridge (idempotent key: turbine_id, event_id)
  playbooks/*/SKILL.md    # seven fault playbooks, shipped inside the distribution
```

## The domain join

Three vocabularies must agree or a real fault silently goes unrouted:

```
WIND_TELEMETRY_KEYS (9)  ->  FAULT_DOMAINS (7 + nominal)  ->  playbooks (7)
```

`assert_domain_coverage()` enforces this invariant and the test suite calls it, so
adding a telemetry key without a domain — or a domain without a playbook — fails
in CI instead of in the field.

## Quick start
```python
from aetheris_omni import Kernel, TurbineEvent

kernel = Kernel(mode="auto")          # offline-first; flushes when connectivity allows
signal = kernel.ingest(TurbineEvent(
    turbine_id="WTG-01", site_id="SITE-A", timestamp=0.0,
    metrics={"wind_speed": 8.0, "gearbox_bearing_temp_c": 88.0, ...},
))
if signal.drift_score >= 0.7:
    playbook = kernel.load_skill(signal.fault_domain)   # real SKILL.md from disk
    print(playbook.name, "->", playbook.path)
```

## Behaviour guarantees (all covered by `tests/test_offline_online.py`)

| Guarantee | Test |
|---|---|
| No false alarm before cold-start calibration completes | `test_cold_start_does_not_false_alarm` |
| Healthy stream stays under **1 %** critical false alarms | `test_healthy_stream_false_alarm_ceiling` |
| Real fault detected and correctly attributed | `test_fault_detected_and_correctly_labelled` |
| A sustained fault **does not decay** back to "ok" | `test_sustained_fault_does_not_decay` |
| The alarm **does** clear once the turbine is healthy | `test_fault_recovers_when_healthy` |
| A single-sample glitch does not latch a fault | `test_transient_spike_does_not_latch` |
| Every telemetry key reaches a real, skill-backed domain | `test_all_metrics_route_to_a_real_domain` |
| Compression is reversible and never swallows a real change | `test_compressor_round_trip` |
| Store is thread-safe (file and in-memory) | `test_store_is_thread_safe` |
| FTS index never leaks orphan terms | `test_fts_integrity_on_replace` |
| Re-ingesting an event creates no duplicates | `test_reingest_is_idempotent` |
| Outbox accumulates offline and drains to zero on reconnect | `test_offline_online_acceptance` |
| Kernel events are accepted by the root incident/alert stack | `test_interop_with_root_pipeline` |
| Alert event dict names the metric that faulted and carries a real value | `test_event_dict_is_usable_by_the_root_alert_stack` |
| A latched alarm never describes itself as "Nominal" | `test_latched_fault_explanation_is_not_contradictory` |
| Unmapped telemetry keys are surfaced, never silently unroutable | `test_unmapped_metric_is_surfaced` |
| Malformed events (NaN/Inf timestamp or metric, empty metrics) are rejected | `test_malformed_events_rejected` |
| The two layers sharing the names Klyvaron/Smrita/Sparsiz stay distinct | `test_layers_are_distinct_and_documented` |
| Root `IncidentConsolidator.flush()` reports the ids it closed | `test_root_incident_flush_reports_closed_ids` |
| Retention reclaims space but never drops unsent records | `test_store_retention_never_drops_unsent_records` |
| A long-running kernel stays bounded in memory and on disk | `test_kernel_history_is_bounded` |

## Test
```bash
python tests/test_offline_online.py    # 25 acceptance + regression tests, stdlib only
```

## Packaging
A `pyproject.toml` already describes the existing Klyvaron subsystem at the repo
root, so `aetheris_omni` ships its **own** src-layout manifest here rather than
clobbering the root one:

```bash
cd src/aetheris_omni && pip install -e .
```

The playbooks are declared as `package-data`, so they resolve via
`importlib.resources` from the source tree, from an installed wheel, or from a
turbine controller image.
