---
name: Nacelle Thermal Excursion
description: Investigate nacelle enclosure temperature excursions affecting power electronics and control systems. Use when drift_score >= 0.7 for the nacelle_thermal fault domain.
domain: nacelle_thermal
triggers:
  - nacelle_temp_c residual exceeds its adaptive control band
  - drift_score >= 0.7 on fault_domain = nacelle_thermal
tools: [klyvaron.observe, smrita.recall]
---

# Nacelle Thermal Excursion

The nacelle houses the converter and control electronics. An enclosure
temperature excursion drives thermal derating and shortens component life, and it
frequently shows up as a power-curve deviation before anyone looks inside.

## 1. Confirm the signal
- Recall history: `recall(turbine_id, query="nacelle")`.
- Compare against `gen_winding_temp_c` and `gearbox_oil_temp_c`: if all nacelle
  temperatures rise together, the enclosure cooling is the problem. If only one
  rises, that component is the source.
- Compare against `power_kw`: a converter under heavy load legitimately heats the
  enclosure; heat at low load is a ventilation failure.

## 2. Classify severity
| drift_score | Enclosure deviation | Action |
|-------------|--------------------|--------|
| 0.70 – 0.85 | mild | Inspect filters, fans and louvres at next service. |
| 0.85 – 0.95 | significant | Clean or repair cooling; expect derating until resolved. |
| >= 0.95 | severe | Derate to protect power electronics; dispatch urgently. |

## 3. Respond
- Online: open an enclosure cooling work order keyed by `event_id`.
- Offline: checkpoint state and queue the order in the outbox.

## 4. Verify
Enclosure temperature should track ambient plus load again. If derating was
applied, confirm full power is restored once temperatures recover.
