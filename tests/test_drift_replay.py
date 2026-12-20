"""Deterministic drift-replay test for the Klyvaron / Smrita / Sparsiz stack.

Streams synthetic sensor data with a sudden spike and verifies, with NO external
services and NO network:

  1. Klyvaron detects the anomaly and adapts its threshold *online*.
  2. Smrita logs the event and the recall reason is queryable.
  3. Sparsiz reports a measurable byte reduction on redundant telemetry.

Run directly:   python tests/test_drift_replay.py
Run with pytest: pytest tests/test_drift_replay.py
"""

from __future__ import annotations

import os
import sys
import tempfile

# Make the repo root importable regardless of the current working directory.
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from klyvaron import Klyvaron
from smrita import open_store
from sparsiz import compress_telemetry


CHANNEL = "turbine_vibration"
SPIKE_AT = 60          # index of the first spiked sample
SPIKE_DELTA = 15.0     # magnitude of the sudden change
BASELINE = 10.0
NOISE = 0.08


def build_stream(n_baseline=SPIKE_AT, n_spike=4, n_tail=40, seed=7):
    """Return a list of (value) with a clear, sudden spike."""
    import random

    rng = random.Random(seed)
    out = []
    for _ in range(n_baseline):
        out.append(round(BASELINE + rng.uniform(-NOISE, NOISE), 4))
    for _ in range(n_spike):
        out.append(round(BASELINE + SPIKE_DELTA + rng.uniform(-NOISE, NOISE), 4))
    for _ in range(n_tail):
        out.append(round(BASELINE + rng.uniform(-NOISE, NOISE), 4))
    return out


def run_replay():
    """Execute the full replay and return all artifacts for assertions."""
    stream = build_stream()

    tmp = tempfile.mkdtemp(prefix="smrita-test-")
    db_path = os.path.join(tmp, "smrita.db")
    store = open_store(db_path)
    engine = Klyvaron()

    # Wire Smrita logging exactly as the API gateway does.
    def recorder(event):
        store.log_event(event)
        store.log_threshold_shift(event)

    engine.register_hook(recorder)

    events = [engine.observe(CHANNEL, v, ts=float(i)) for i, v in enumerate(stream)]

    # (3) a redundant telemetry buffer for Sparsiz
    redundant_buffer = [BASELINE] * 200 + [
        round(BASELINE + i * 0.01, 4) for i in range(60)
    ]
    report = compress_telemetry(redundant_buffer, scale=1000.0)

    return {
        "stream": stream,
        "events": events,
        "store": store,
        "report": report,
        "db_path": db_path,
    }


def test_klyvaron_detects_and_adapts():
    r = run_replay()
    anomalies = [e for e in r["events"] if e["is_anomaly"]]
    drifts = [e for e in r["events"] if e["drift_detected"]]

    assert anomalies, "expected at least one anomaly during the spike"
    assert drifts, "expected at least one concept-drift event during the spike"

    # The drift event must carry the adaptation explanation + before/after.
    d = drifts[0]
    assert d["base_after"] > d["base_before"], "threshold base must adapt upward on drift"
    assert "CUSUM" in d["drift_reason"], "drift reason must explain the trigger"
    assert d["explanation"], "event must carry a human explanation"

    # The spiked sample must be flagged (score > 1).
    spike_event = r["events"][SPIKE_AT]
    assert spike_event["is_anomaly"], "the spiked sample must be an anomaly"
    assert spike_event["score"] > 1.0
    print(f"  [1] Klyvaron: {len(anomalies)} anomaly(es), {len(drifts)} drift(s); "
          f"threshold base {d['base_before']:.3f} -> {d['base_after']:.3f}; "
          f"spike score {spike_event['score']:.2f}")


def test_smrita_logs_and_recalls():
    r = run_replay()
    store = r["store"]

    recalled = store.recall(channel=CHANNEL, anomaly_only=True, limit=100)
    assert recalled, "Smrita must recall the logged anomaly events"
    assert all(row["is_anomaly"] == 1 for row in recalled)
    assert any("CUSUM" in (row["recall_text"] or "") for row in recalled), \
        "recall_text must contain the drift reason"

    by_reason = store.recall_by_reason("CUSUM", limit=100)
    assert by_reason, "recall_by_reason('CUSUM') must return the drift event"

    shifts = store.threshold_shifts(channel=CHANNEL, limit=10)
    assert shifts, "threshold shift must be persisted"
    # At least one shift must show the base threshold genuinely adapting upward.
    assert any(s["base_after"] > s["base_before"] for s in shifts), \
        "at least one threshold shift must adapt the base upward"
    print(f"  [2] Smrita: {len(recalled)} anomaly event(s) recalled; "
          f"{len(shifts)} threshold shift(s) persisted; recall-by-reason OK")


def test_sparsiz_reports_reduction():
    r = run_replay()
    rep = r["report"]
    assert rep["redundant_dropped"] > 0, "redundant readings must be dropped"
    assert rep["compressed_bytes"] < rep["raw_bytes"], "compressed must be smaller than raw"
    assert rep["compression_ratio"] > 1.0, "compression ratio must exceed 1x"
    print(f"  [3] Sparsiz: {rep['redundant_dropped']} redundant readings dropped; "
          f"{rep['raw_bytes']} -> {rep['compressed_bytes']} bytes "
          f"({rep['compression_ratio']:.2f}x)")


if __name__ == "__main__":
    print("Running Klyvaron drift-replay test (stdlib only)...")
    test_klyvaron_detects_and_adapts()
    test_smrita_logs_and_recalls()
    test_sparsiz_reports_reduction()
    print("\nALL CHECKS PASSED")
