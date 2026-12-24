---
name: Gearbox Overheat Response
description: Diagnose and respond to elevated gearbox bearing or oil temperature on a wind turbine drivetrain. Use when drift_score >= 0.7 for the gearbox_overheat fault domain.
domain: gearbox_overheat
triggers:
  - gearbox_bearing_temp_c residual exceeds its adaptive control band
  - gearbox_oil_temp_c residual exceeds its adaptive control band
  - drift_score >= 0.7 on fault_domain = gearbox_overheat
tools: [klyvaron.observe, smrita.recall, sparsiz.compress]
---

# Gearbox Overheat Response

The gearbox is the most failure-prone and expensive drivetrain component. A
rising bearing or oil temperature that diverges from the learned, regime-aware
baseline indicates lubrication loss, misalignment or bearing degradation.

## 1. Confirm the signal
- Recall recent history: `recall(turbine_id, query="gearbox")`.
- Confirm the excursion is sustained across several ticks, not a single transient.
- Compare `gearbox_bearing_temp_c` against `gearbox_oil_temp_c`: the bearing leads
  oil in a developing fault, so if oil follows, the fault is advancing.
- Cross-check `power_kw` and `wind_speed`: a healthy generator and steady output
  rule out a whole-train overload being misread as a thermal fault.

## 2. Classify severity
| drift_score | bearing/oil deviation | Action |
|-------------|----------------------|--------|
| 0.70 – 0.85 | moderate | Schedule inspection within 72h; raise sampling rate. |
| 0.85 – 0.95 | large | Dispatch technician; consider derating the turbine. |
| >= 0.95 | severe | Immediate derate or stop; bearing damage is imminent. |

## 3. Respond
- Online: open a maintenance work order referencing `event_id`; attach the Smrita
  diagnostic record so the field technician sees the evidence.
- Offline: checkpoint engine state, keep logging at a higher rate, and queue the
  work order in the outbox — it drains automatically on reconnect.

## 4. Verify
After corrective action, confirm the residual returns inside the control band. A
persistent offset after a component change means the baseline should re-adapt —
that is expected and is not a new fault.

## Notes
- Runs with zero cloud connectivity; the edge is sovereign.
- Work orders are keyed by `(turbine_id, event_id)`, so a re-sent batch never
  creates duplicates.
