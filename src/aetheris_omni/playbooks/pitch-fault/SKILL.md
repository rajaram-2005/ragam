---
name: Pitch System Fault Response
description: Respond to blade pitch angle faults including runaway pitch, a stuck blade or asymmetric pitch. Use when drift_score >= 0.7 for the pitch_fault fault domain.
domain: pitch_fault
triggers:
  - pitch_deg residual exceeds its adaptive control band
  - drift_score >= 0.7 on fault_domain = pitch_fault
tools: [klyvaron.observe, smrita.recall]
---

# Pitch System Fault Response

The pitch system is the turbine's primary aerodynamic brake. A pitch fault is a
safety-relevant condition, not merely a performance one, so this playbook errs
toward protective action.

## 1. Confirm the signal
- Recall history: `recall(turbine_id, query="pitch")`.
- Compare `pitch_deg` against `wind_speed`: pitch should increase toward feather
  as wind rises above rated. A static pitch angle across changing wind indicates
  a stuck blade or a failed actuator.
- Compare `power_kw`: runaway pitch toward feather collapses output while wind is
  healthy.
- Note the wind regime — a pitch change at the low/high wind boundary is expected
  control behaviour, not a fault.

## 2. Classify severity
| drift_score | Interpretation | Action |
|-------------|----------------|--------|
| 0.70 – 0.85 | Slow or asymmetric pitch | Schedule pitch-system inspection; monitor closely. |
| 0.85 – 0.95 | Stuck or unresponsive pitch | Restrict operation; dispatch technician. |
| >= 0.95 | Runaway pitch | Execute safe stop immediately; notify the site. |

## 3. Respond
- This is the one domain where offline operation must still act: if a safe stop is
  warranted, command it locally. Do not wait for connectivity.
- Persist the event and the diagnostic regardless of connectivity; queue the
  notification in the outbox.

## 4. Verify
After intervention, pitch angle must track wind speed again within the expected
schedule. Verify the turbine restarts cleanly in the correct regime.
