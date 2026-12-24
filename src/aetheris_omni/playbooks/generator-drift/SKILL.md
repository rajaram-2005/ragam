---
name: Generator Drift Investigation
description: Investigate generator speed drift diverging from the learned nominal rotor-coupled relationship. Use when drift_score >= 0.7 for the generator_drift fault domain.
domain: generator_drift
triggers:
  - gen_speed_rpm diverges from its regime baseline
  - drift_score >= 0.7 on fault_domain = generator_drift
tools: [klyvaron.observe, smrita.recall]
---

# Generator Drift Investigation

Generator speed should track rotor speed through the gearbox ratio. Drift away
from that relationship indicates a slipping coupling, a tachometer fault, or
converter-side trouble — usually before any alarm trips.

## 1. Confirm the signal
- Recall history: `recall(turbine_id, query="gen_speed")`.
- Compare against `rotor_rpm`: if both drift together in the same proportion the
  cause is mechanical input, not the generator.
- Compare `power_kw`: nominal power with drifting speed suggests a sensor fault;
  drifting power with drifting speed suggests a real drivetrain problem.
- Confirm the excursion persists across ticks rather than a single sample.

## 2. Classify severity
| drift_score | Speed deviation | Action |
|-------------|-----------------|--------|
| 0.70 – 0.85 | small | Log and trend; verify tachometer calibration at next service. |
| 0.85 – 0.95 | moderate | Inspect coupling and encoder; schedule downtime. |
| >= 0.95 | large | Derate; risk of overspeed protection trip or mechanical damage. |

## 3. Respond
- Online: raise a drivetrain inspection order keyed by `event_id`.
- Offline: checkpoint engine state and queue the order in the outbox.

## 4. Verify
After correction, `gen_speed_rpm` should return inside the control band relative
to the current regime baseline.
