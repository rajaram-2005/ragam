"""Deterministic tests for the Klyvaron production features.

Covers, with NO external services and NO network:
  1. Auto-Baseline Calibration (cold-start mode)
  2. Seasonal & load-aware adaptation (regime buckets)
  3. Drift explanation cards ("Why I Adapted")
  4. Shadow / dry-run mode
  5. Time-Travel Replay (smrita)
  6. Adaptive Bandwidth Throttling (sparsiz)
  7. Live Alert De-duplication (incidents)
  8. One-Click Webhook / Alert Connectors
  9. Multi-Tenant Fleet View

Run directly:   python tests/test_production_features.py
Run with pytest: pytest tests/test_production_features.py
"""

from __future__ import annotations

import os
import sys
import tempfile

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from klyvaron import Klyvaron, get_engine
from klyvaron.replay import replay
from smrita import open_store
from sparsiz import compress_telemetry, compress_adaptive, BandwidthGovernor
from alerts.connectors import WebhookConnector, build_alert_payload
from alerts.dispatcher import Dispatcher, SEVERITY_RANK
from alerts.incidents import IncidentConsolidator

PASS = []


def _temp_store():
    d = tempfile.mkdtemp(prefix="kly-test-")
    return open_store(os.path.join(d, "smrita.db"))


# ---------------------------------------------------------------------------
# 1. Auto-Baseline Calibration (cold-start mode)
# ---------------------------------------------------------------------------
def test_cold_start_calibration():
    eng = Klyvaron()
    ch = eng.start_calibration("turbine", window=10)
    assert ch.mode == "calibrating"

    # During calibration nothing is scored / flagged.
    cal_events = [eng.observe("turbine", 10.0 + 0.05 * i, ts=float(i)) for i in range(10)]
    assert all(e["mode"] in ("calibrating", "calibrated") for e in cal_events)
    assert cal_events[-1]["mode"] == "calibrated"
    assert "threshold" in cal_events[-1]["calibration"]

    # A baseline reading right after calibration must NOT be a false alarm.
    e = eng.observe("turbine", 10.2, ts=10.0)
    assert e["mode"] == "live"
    assert e["is_anomaly"] is False, "cold-start baseline should not false-alarm"

    # But a genuine spike is still caught.
    spike = eng.observe("turbine", 50.0, ts=11.0)
    assert spike["is_anomaly"] is True
    PASS.append("1. Auto-Baseline Calibration (cold-start)")


# ---------------------------------------------------------------------------
# 2. Seasonal & load-aware adaptation (regime buckets)
# ---------------------------------------------------------------------------
def test_load_aware_regimes():
    eng = Klyvaron()

    def warm(regime, base, n=20):
        for i in range(n):
            eng.observe("motor", base + (i % 3) * 0.1, ts=float(1000 + i),
                        regime=regime)

    warm("low_wind", 10.0)
    warm("high_wind", 60.0)

    # Same absolute value, two regimes -> opposite verdicts.
    low = eng.observe("motor", 60.0, ts=2000.0, regime="low_wind")
    high = eng.observe("motor", 60.0, ts=2001.0, regime="high_wind")
    assert high["is_anomaly"] is False, "60 is normal under high_wind regime"
    assert low["is_anomaly"] is True, "60 is a fault under low_wind regime"
    # The two regimes keep independent state.
    assert low["regime"] == "low_wind" and high["regime"] == "high_wind"
    PASS.append("2. Seasonal & load-aware adaptation")


# ---------------------------------------------------------------------------
# 3. Drift explanation cards ("Why I Adapted")
# ---------------------------------------------------------------------------
def test_drift_explanation_card():
    eng = Klyvaron()
    for i in range(40):
        eng.observe("vib", 10.0 + (0.1 if i < 38 else 0), ts=float(i))
    # Sustained shift to force a CUSUM drift -> adaptation card.
    card = None
    for i in range(40, 80):
        e = eng.observe("vib", 25.0, ts=float(i))
        if e.get("adaptation"):
            card = e["adaptation"]
            break
    assert card is not None, "a drift should emit an adaptation card"
    for k in ("type", "plain_english", "threshold_before", "threshold_after",
              "sigma_before", "sigma_after", "regime"):
        assert k in card, f"adaptation card missing {k}"
    assert card["type"] == "threshold_adaptation"
    assert "shifted" in card["plain_english"].lower()
    assert card["threshold_after"] >= card["threshold_before"]
    PASS.append("3. Drift explanation cards")


# ---------------------------------------------------------------------------
# 4. Shadow / dry-run mode
# ---------------------------------------------------------------------------
def test_shadow_mode():
    eng = Klyvaron(shadow=True)
    store = _temp_store()
    disp = Dispatcher(store=store, shadow_suppress=True)
    disp.store = store
    disp.consolidator.store = store

    # Warm the channel so the model has a baseline, then inject a huge spike.
    for i in range(20):
        eng.observe("pump", 10.0 + 0.05 * i, ts=float(i))
    e = eng.observe("pump", 999.0, ts=20.0)  # huge anomaly
    assert e["is_anomaly"] is True
    assert e["shadow"] is True
    assert e["actionable"] is False

    res = disp.dispatch(e)
    assert res["dispatched"] is False, "shadow events must not be dispatched"
    logs = store.alerts(status="suppressed")
    assert logs, "shadow suppression should be logged"
    PASS.append("4. Shadow / dry-run mode")


# ---------------------------------------------------------------------------
# 5. Time-Travel Replay
# ---------------------------------------------------------------------------
def test_time_travel_replay():
    readings = []
    for i in range(60):
        readings.append({"ts": float(i), "value": 10.0 + 0.05 * (i % 2)})
    for i in range(60, 64):
        readings.append({"ts": float(i), "value": 28.0})  # fault window
    for i in range(64, 104):
        readings.append({"ts": float(i), "value": 10.0})

    out = replay(readings, channel="replay_v", failure_ts=63.0)
    s = out["summary"]
    assert s["anomalies"] > 0, "replay should detect the fault"
    assert s["caught_failure"] is True
    assert s["lead_seconds"] and s["lead_seconds"] > 0
    assert "lead" in s["narrative"].lower() or "detected" in s["narrative"].lower()
    PASS.append("5. Time-Travel Replay")


# ---------------------------------------------------------------------------
# 6. Adaptive Bandwidth Throttling
# ---------------------------------------------------------------------------
def test_adaptive_bandwidth():
    data = [float(50 + i * 0.01) for i in range(500)]
    gov = BandwidthGovernor(default_scale=1000.0, weak_scale=100.0)
    gov.update(1.0)
    assert gov.choose_scale() == 1000.0
    gov.update(0.1)  # weak link
    assert gov.choose_scale() < 1000.0

    normal = compress_adaptive(data, link_quality=1.0, anomaly_score=0.0)
    weak = compress_adaptive(data, link_quality=0.1, anomaly_score=0.0)
    burst = compress_adaptive(data, link_quality=0.1, anomaly_score=2.0)

    assert normal["mode"] in ("normal", "throttled")
    assert weak["mode"] == "throttled"
    assert burst["mode"] == "burst"
    # Throttling on a weak link must compress at least as well as normal.
    assert weak["compressed_bytes"] <= normal["compressed_bytes"] + 1
    # A burst keeps every sample (no redundant dropping during an incident).
    assert burst["redundant_dropped"] == 0
    PASS.append("6. Adaptive Bandwidth Throttling")


# ---------------------------------------------------------------------------
# 7. Live Alert De-duplication (incidents)
# ---------------------------------------------------------------------------
def test_alert_dedup():
    store = _temp_store()
    disp = Dispatcher(store=store, min_severity="warning", alert_on="open")
    disp.store = store
    disp.consolidator.store = store

    fake = _FakeConnector()
    disp.add(fake)

    # 5 rapid anomalies on the same asset -> ONE incident, ONE alert send.
    for i in range(5):
        ev = {
            "channel": "turbine-1", "tenant": "siteA", "asset": "t1",
            "regime": "default", "is_anomaly": True, "severity": "critical",
            "score": 3.0, "value": 99.0, "ts": float(i), "iso": "",
            "explanation": "test",
        }
        disp.dispatch(ev)

    incidents = store.incidents(status="open")
    assert len(incidents) == 1, "rapid repeats must collapse into one incident"
    assert incidents[0]["count"] == 5
    assert fake.calls == 1, "only the incident-open should dispatch"

    # After the window lapses, the incident closes on tick.
    closed = disp.tick(now=10_000.0)
    assert closed and closed[0] == incidents[0]["id"]
    assert store.incidents(status="open") == []
    PASS.append("7. Live Alert De-duplication")


# ---------------------------------------------------------------------------
# 8. One-Click Webhook / Alert Connectors (must never break ingestion)
# ---------------------------------------------------------------------------
def test_connectors():
    # A dead local port: connector must return 'failed' without raising.
    c = WebhookConnector("http://127.0.0.1:1/never", name="dead")
    status, detail = c.send(build_alert_payload({"channel": "x", "severity": "critical", "score": 3}))
    assert status == "failed"
    assert isinstance(detail, str)

    # A bad spec yields no connector (never raises).
    from alerts.dispatcher import _build_connector

    assert _build_connector({"type": "slack"}) is None
    good = _build_connector({"type": "slack", "webhook_url": "https://example.invalid/x"})
    assert good is not None and good.kind == "slack"

    # Fake connector is exercised by the dedup test above (single send).
    PASS.append("8. One-Click Webhook / Alert Connectors")


# ---------------------------------------------------------------------------
# 9. Multi-Tenant Fleet View
# ---------------------------------------------------------------------------
def test_multi_tenant_fleet():
    eng = Klyvaron()
    # Site A gets a sustained shift (adapts); Site B stays nominal.
    for i in range(40):
        eng.observe("vib", 10.0, ts=float(i), tenant="siteA", asset="turbine-1")
    for i in range(40, 80):
        eng.observe("vib", 40.0, ts=float(i), tenant="siteA", asset="turbine-1")
    for i in range(80, 120):
        eng.observe("vib", 10.0, ts=float(i), tenant="siteB", asset="turbine-9")

    fleet = eng.fleet()
    assert "siteA" in fleet and "siteB" in fleet
    # State is isolated: siteA adapted, siteB did not.
    a_summary = eng.summary()
    siteA_key = "siteA::turbine-1::vib"
    siteB_key = "siteB::turbine-9::vib"
    assert siteA_key in a_summary and siteB_key in a_summary
    assert a_summary[siteA_key]["drifts"] > 0
    assert a_summary[siteB_key]["drifts"] == 0
    PASS.append("9. Multi-Tenant Fleet View")


class _FakeConnector:
    def __init__(self):
        self.name = "fake"
        self.kind = "fake"
        self.calls = 0

    def send(self, payload):
        self.calls += 1
        return "sent", "ok"


if __name__ == "__main__":
    test_cold_start_calibration()
    test_load_aware_regimes()
    test_drift_explanation_card()
    test_shadow_mode()
    test_time_travel_replay()
    test_adaptive_bandwidth()
    test_alert_dedup()
    test_connectors()
    test_multi_tenant_fleet()
    print("Production-feature checks passed:")
    for p in PASS:
        print("  [OK]", p)
    print(f"\nALL {len(PASS)} PRODUCTION FEATURES VERIFIED")
