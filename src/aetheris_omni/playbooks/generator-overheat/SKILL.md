---
name: Generator Overheat Response
description: Respond to rising generator winding temperature before insulation damage occurs. Use when drift_score >= 0.7 for the generator_overheat fault domain.
domain: generator_overheat
triggers:
  - gen_winding_temp_c residual exceeds its adaptive control band
  - drift_score >= 0.7 on fault_domain = generator_overheat
tools: [klyvaron.observe, smrita.recall]
---

# Generator Overheat Response

Sustained winding temperature above the learned baseline degrades winding
insulation, the failure mode that most often writes off a generator. Catching it
early is the difference between a cooling-system repair and a replacement.

## 1. Confirm the signal
- Recall history: `recall(turbine_id, query="gen_winding")`.
- Check `nacelle_temp_c`: a hot enclosure points at ventilation, not the generator.
- Check `power_kw` against `wind_speed`: over-generation at high load is expected
  heating, whereas rising heat at modest load is a fault.
- A healthy `gen_speed_rpm` rules out an electrical fault driving the heat.

## 2. Classify severity
| drift_score | Winding deviation | Action |
|-------------|-------------------|--------|
| 0.70 – 0.85 | moderate | Inspect cooling fan, filters and airflow; raise sampling rate. |
| 0.85 – 0.95 | large | Test converter and stator insulation; plan a short downtime window. |
| >= 0.95 | severe | Derate or stop; winding insulation is at immediate risk. |

## 3. Respond
- Online: open a generator cooling work order keyed by `event_id`.
- Offline: checkpoint engine state, increase sampling, queue the order in the
  outbox for automatic delivery on reconnect.

## 4. Verify
Winding temperature should settle back inside the control band within minutes of
restored cooling. If it does not, escalate to insulation testing.
