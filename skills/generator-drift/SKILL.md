---
name: Generator Drift Investigation
description: >-
  Investigate generator speed / winding-temperature drift that diverges from the
  learned nominal relationship. Use when Klyvaron reports drift_score >= 0.7 for
  the generator_drift fault domain.
domain: generator_drift
triggers:
  - gen_winding_temp_c residual exceeds baseline by > ~6σ
  - gen_speed_rpm diverges from expected rotor-coupled speed
  - drift_score >= 0.7 on fault_domain = generator_drift
tools: [klyvaron.observe, smrita.recall, sparsiz.compress]
---

# Generator Drift Investigation

The generator converts mechanical rotation to electrical power. Drift in
`gen_winding_temp_c` or `gen_speed_rpm` relative to the learned baseline hints at
cooling loss, rotor/stator faults, or a failing converter — often before any
alarm trips.

## 1. Confirm the signal
- Recall the last 50 ticks for this turbine (`recall(turbine_id, query="generator")`).
- Separate **thermal drift** (`gen_winding_temp_c` climbing) from **speed drift**
  (`gen_speed_rpm` diverging from the rotor-coupled expectation `rotor_rpm × gear ratio`).
- Check `power_kw`: a drifting generator while `power_kw` is nominal suggests a
  cooling or electrical issue rather than a load issue.

## 2. Classify severity
| drift_score | Winding Δ | Action |
|-------------|-----------|--------|
| 0.7 – 0.85  | +10 … +20 °C | Inspect cooling fan / airflow; sample at 1s. |
| 0.85 – 0.95 | +20 … +35 °C | Test converter & stator insulation; plan downtime. |
| ≥ 0.95      | > +35 °C     | Derate / stop; winding insulation at risk. |

## 3. Respond
- **Online:** open a generator inspection work order keyed by `event_id`.
- **Offline:** checkpoint engine state, raise sampling, and queue the order in
  the Smrita outbox; it drains on reconnect.

## 4. Verify
After corrective action, confirm `gen_winding_temp_c` / `gen_speed_rpm` residuals
return toward 0. A persistent offset means the baseline should re-adapt to a new
regime — expected after a component change, not a fault.

## Notes
- Pure edge reasoning: no cloud SDK, no ML framework required.
- Idempotency key is `(turbine_id, event_id)`; re-sent batches never duplicate.
