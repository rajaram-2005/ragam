"""Offline/online acceptance test for the aetheris_omni wind-turbine package.

Scenario
--------
Stream 50 ticks of telemetry for turbine WTG-01, starting **online**: the edge
flushes its outbox continuously. Mid-stream we pull the plug (**offline**): the
local Smrita outbox keeps growing. During the offline window a gearbox bearing
temperature spike drives Klyvaron's drift_score past 0.7, so the
gearbox-overheat agentskills.io playbook fires **while still offline** and the
engine state is checkpointed locally. Reconnecting (back **online**) drains the
outbox to zero — idempotently.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from aetheris_omni import (
    Kernel,
    Klyvaron,
    SQLiteSmritaStore,
    Sparsiz,
    OfflineOnlineBridge,
)
from aetheris_omni.contracts import TurbineEvent


TURBINE = "WTG-01"
SITE = "SITE-A"
SPIKE_TICK = 35
GO_OFFLINE_AT = 25
TOTAL_TICKS = 50


def _metrics(i: int, spike: bool) -> dict:
    """Plausible SCADA frame for tick ``i`` (deterministic, no numpy)."""
    base = {
        "wind_speed": 8.0,                 # steady mid_wind regime
        "rotor_rpm": 12.0 + 0.3 * math.sin(i / 3.0),
        "power_kw": 1500.0 + 30.0 * math.sin(i / 4.0),
        "pitch_deg": 2.0 + 0.2 * math.cos(i / 5.0),
        "gearbox_bearing_temp_c": 45.0 + 0.5 * math.sin(i / 6.0),
        "gearbox_oil_temp_c": 50.0 + 0.4 * math.sin(i / 6.0),
        "gen_speed_rpm": 1500.0 + 5.0 * math.sin(i / 7.0),
        "gen_winding_temp_c": 70.0 + 0.6 * math.sin(i / 7.0),
        "nacelle_temp_c": 25.0 + 0.3 * math.sin(i / 8.0),
    }
    if spike:
        base["gearbox_bearing_temp_c"] = 88.0  # hard overheat (>40C above baseline)
    return base


def _build_kernel() -> Kernel:
    store = SQLiteSmritaStore(":memory:")
    bridge = OfflineOnlineBridge(store, mode="online")
    return Kernel(
        compressor=Sparsiz(),
        engine=Klyvaron(),
        store=store,
        bridge=bridge,
        mode="online",
    )


def test_offline_online_wind_turbine_lifecycle():
    kernel = _build_kernel()
    assert kernel.bridge.is_online()

    offline_records_seen = 0
    skill_fired_offline = False
    spike_signal_drift = None

    for i in range(TOTAL_TICKS):
        if i == GO_OFFLINE_AT:
            # Pull the plug mid-stream: the edge keeps working, outbox grows.
            kernel.bridge.set_mode("offline")

        spike = i == SPIKE_TICK
        event = TurbineEvent(
            turbine_id=TURBINE,
            site_id=SITE,
            timestamp=float(i),
            metrics=_metrics(i, spike),
            event_id=f"t{i:03d}",
        )
        signal = kernel.ingest(event)

        if not kernel.bridge.is_online():
            offline_records_seen = kernel.store.unsynced_count()
            if spike:
                spike_signal_drift = signal.drift_score
                # skill must fire WHILE offline
                if kernel.last_matched_skill is not None:
                    skill_fired_offline = True

    # --- acceptance assertions -----------------------------------------
    # 1. The gearbox spike produced a strong drift signal.
    assert spike_signal_drift is not None, "spike tick must have been ingested"
    assert spike_signal_drift >= 0.7, f"drift_score {spike_signal_drift} < 0.7"

    # 2. The gearbox-overheat playbook fired DURING the offline window.
    assert skill_fired_offline, "gearbox-overheat skill did not fire offline"
    assert kernel.last_matched_skill.trigger_domain == "gearbox_overheat"
    assert "gearbox-overheat" in kernel.last_matched_skill.file_path

    # 3. While offline, records accumulated in the outbox (synced=0).
    assert offline_records_seen > 0, "offline outbox should have grown"

    # 4. Reconnecting drained the outbox to zero (idempotent flush).
    kernel.bridge.set_mode("online")
    sent = kernel.bridge.flush()
    assert sent > 0, "reconnect should have flushed the outbox"
    assert kernel.store.unsynced_count() == 0, "outbox must drain to 0 after reconnect"

    # 5. The offline-fired skill/checkpoint records were persisted locally.
    diag = kernel.store.recall(turbine_id=TURBINE, query="gearbox")
    assert any("gearbox-overheat" in d.text for d in diag), "skill match not recalled"

    print("\nOFFLINE/ONLINE ACCEPTANCE TEST PASSED")
    print(f"  spike drift_score      = {spike_signal_drift:.3f}")
    print(f"  offline outbox peak    = {offline_records_seen} records")
    print(f"  flushed on reconnect   = {sent} records")
    print(f"  final outbox depth     = {kernel.store.unsynced_count()}")


if __name__ == "__main__":
    test_offline_online_wind_turbine_lifecycle()
