---
name: Wind Regime Anomaly Assessment
description: Assess anomalous wind speed readings including sensor faults, turbulence or extreme gusts requiring curtailment. Use when drift_score >= 0.7 for the wind_anomaly fault domain.
domain: wind_anomaly
triggers:
  - wind_speed residual exceeds its adaptive control band
  - drift_score >= 0.7 on fault_domain = wind_anomaly
tools: [klyvaron.observe, smrita.recall]
---

# Wind Regime Anomaly Assessment

`wind_speed` is both a measurement and the input that selects the operating
regime, so an anomaly here has two very different explanations and they demand
opposite responses: a broken anemometer (ignore the reading) or a real extreme
gust (protect the turbine). Distinguishing them is the whole job.

## 1. Sensor fault or real wind?
Compare `wind_speed` against the rest of the machine, which is a large, honest
integrator of the actual wind:

| Observation | Interpretation |
|-------------|----------------|
| Wind jumps but `power_kw` and `rotor_rpm` do not follow | **Anemometer / sensor fault.** |
| Wind, `power_kw` and `rotor_rpm` all move together | **Real wind event.** |
| Wind reads zero while power is produced | **Frozen or failed anemometer.** |
| Wind far above rated with rising `pitch_deg` | **Real high wind; feathering is correct.** |

Also recall history (`recall(turbine_id, query="wind_speed")`) — a single-sample
spike is usually electrical noise; a sustained shift is usually real.

## 2. Respond
| Case | Action |
|------|--------|
| Sensor fault | Flag the anemometer for calibration/replacement; continue operating on the regime baseline derived from power. Raise a data-quality note so the farm's power-curve analytics exclude this period. |
| Real gust below cut-out | No action — verify the regime baseline adapts (`adapted=true`) and that pitch control is responding. |
| Real gust approaching/above cut-out | Curtail or feather the turbine; this is a protective action and must be taken offline if necessary. |

## 3. Classify severity
| drift_score | Action |
|-------------|--------|
| 0.70 – 0.85 | Log and trend; compare with neighbouring turbines. |
| 0.85 – 0.95 | Raise a data-quality or curtailment review item. |
| >= 0.95 | If real, execute protective action; if a sensor fault, exclude from analytics immediately. |

## 4. Verify
A repaired anemometer should reconcile with neighbouring turbines. A real wind
event should see all channels return inside their control bands once the gust
passes.
