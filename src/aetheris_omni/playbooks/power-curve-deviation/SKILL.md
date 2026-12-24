---
name: Power Curve Deviation Triage
description: Triage power output departing from the expected wind-speed power curve. Use when drift_score >= 0.7 for the power_curve_deviation fault domain.
domain: power_curve_deviation
triggers:
  - power_kw residual exceeds its adaptive control band for the current wind regime
  - rotor_rpm diverges from its regime baseline
  - drift_score >= 0.7 on fault_domain = power_curve_deviation
tools: [klyvaron.observe, smrita.recall]
---

# Power Curve Deviation Triage

Power output that departs from the expected curve for the measured wind speed is
the single highest-value signal in a wind farm: it is lost revenue, and it is
usually diagnosable. Common causes are blade icing, yaw misalignment, curtailment,
soiling and pitch miscalibration.

## 1. Establish whether it is under- or over-production
- Recall history: `recall(turbine_id, query="power")`.
- Under-production at normal wind: suspect icing, yaw error, soiling or derating.
- Over-production at normal wind: suspect an anemometer reading low (see the
  wind-anomaly playbook) or a power-meter calibration fault.
- Zero power with healthy wind and rotation: suspect curtailment or a converter
  trip — check `alarm_code` on the event.

## 2. Cross-check before dispatching
| Signal | Suggests |
|--------|----------|
| `pitch_deg` abnormal | Pitch miscalibration — see the pitch-fault playbook. |
| `wind_speed` abnormal | Anemometer fault — see the wind-anomaly playbook. |
| `nacelle_temp_c` high | Thermal derating — see the nacelle-thermal playbook. |
| All else nominal | Icing, soiling or grid curtailment. |

## 3. Classify and respond
| drift_score | Action |
|-------------|--------|
| 0.70 – 0.85 | Trend it; compare against neighbouring turbines at the same site. |
| 0.85 – 0.95 | Schedule inspection (icing / yaw / blade condition). |
| >= 0.95 | Raise a production-loss incident; consider forced curtailment check. |

- Online: open a performance work order keyed by `event_id`, attaching the
  diagnostic record.
- Offline: checkpoint state and queue the order; the outbox drains on reconnect.

## 4. Verify
Power should return onto the curve for the observed wind regime. If it does not,
the baseline itself may need re-learning after a blade or sensor change.
