---
name: Gearbox Overheat Response
description: >-
  Diagnose and respond to elevated gearbox bearing or oil temperature on a wind
  turbine drivetrain. Use when Klyvaron reports drift_score >= 0.7 for the
  gearbox_overheat fault domain.
domain: gearbox_overheat
triggers:
  - gearbox_bearing_temp_c residual exceeds baseline by > ~6σ
  - gearbox_oil_temp_c residual exceeds baseline by > ~6σ
  - drift_score >= 0.7 on fault_domain = gearbox_overheat
tools: [klyvaron.observe, smrita.recall, sparsiz.compress]
---

# Gearbox Overheat Response

The gearbox is the most failure-prone and expensive drivetrain component. A
rising bearing or oil temperature that diverges from the learned baseline is an
early indicator of lubrication loss, misalignment, or bearing degradation.

## 1. Confirm the signal (don't cry wolf)
- Pull the last 50 ticks for this turbine from Smrita (`recall(turbine_id, query="gearbox")`).
- Confirm the residual is sustained across ≥ 3 ticks, not a single transient.
- Compare `gearbox_bearing_temp_c` vs `gearbox_oil_temp_c`: bearing leads oil in
  a developing fault; if oil is also climbing, the fault is advancing.
- Check cross-signals: a healthy generator and steady `power_kw` rule out a
  whole-train overload misread.

## 2. Classify severity
| drift_score | bearing/oil Δ | Action |
|-------------|---------------|--------|
| 0.7 – 0.85  | +15 … +30 °C  | Schedule inspection within 72h; increase sampling to 1s. |
| 0.85 – 0.95 | +30 … +45 °C  | Dispatch technician; consider derate. |
| ≥ 0.95      | > +45 °C      | Immediate derate / stop; bearing risk imminent. |

## 3. Respond
- **Online:** open a maintenance work order referencing the event_id; attach the
  Smrita diagnostic blob so the field tech sees the evidence.
- **Offline:** checkpoint engine state, keep logging at higher rate, and queue
  the work order in the outbox — it drains on reconnect.

## 4. Verify
After action, confirm `gearbox_bearing_temp_c` residual returns toward 0 once
lubrication/load is corrected. If it does not, re-escalate: the baseline may
need to re-adapt to a new (degraded) regime — that is expected and not an error.

## Notes
- Keep the edge sovereign: all of the above runs with zero cloud connectivity.
- Idempotency: the work order is keyed by `(turbine_id, event_id)`; a reconnect
  that re-sends the batch will not create duplicates.
