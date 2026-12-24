"""Acceptance + regression tests for aetheris_omni.

This suite is deliberately stricter than the original: every defect found in the
audit of the first scaffold has an explicit test here, so none of them can come
back unnoticed.

  1.  Domain/playbook coverage   — every telemetry key maps to a fault domain and
                                   every fault domain has a playbook (the join).
  2.  Playbooks load from disk   — real SKILL.md content, not dead paths.
  3.  Protocol conformance       — isinstance() against every Protocol.
  4.  Cold start                 — no false alarm before calibration completes.
  5.  False-alarm ceiling        — a healthy stream must stay under 1% critical.
  6.  Fault detection + domain   — a real fault is caught and correctly labelled.
  7.  Fault persistence          — a sustained fault does not decay back to "ok".
  8.  Fault recovery             — and does clear once genuinely healthy.
  9.  Transient spikes           — a single glitch must not latch a fault.
  10. Unmapped-metric routing    — nacelle_temp_c must reach a real domain.
  11. Compressor round trip      — compression is reversible (frame and series).
  12. Store thread safety        — concurrent writers must not raise.
  13. FTS integrity              — replacing a record leaves no orphan terms.
  14. Idempotency                — re-ingesting an event creates no duplicates.
  15. Offline/online acceptance  — outbox grows offline and drains on reconnect.
  16. Interop                    — kernel events are accepted by the root
                                   incident consolidator and event store.
  17. Regime classification      — low/mid/high wind bands.

Regressions from the second sweep:

  18. Alert event dict           — names the metric that faulted and carries a
                                   real value, so root alert payloads are usable.
  19. Latched explanation        — a held alarm never describes itself as
                                   "Nominal".
  20. Unmapped telemetry         — surfaced in the signal, never silently
                                   unroutable.
  21. Malformed events           — non-finite timestamps / metrics rejected.
  22. Layer naming               — the two Klyvaron/Smrita/Sparsiz layers are
                                   distinct, documented and convertible.
  23. Root incident flush        — reports the ids it closed.
  24. Store retention            — reclaims space, never unsent records.
  25. Bounded kernel history     — a long-running edge agent stays bounded.

Run directly:    python tests/test_offline_online.py
Run with pytest: pytest tests/test_offline_online.py
"""

from __future__ import annotations

import os
import random
import sys
import tempfile
import threading

# Make the repo root importable regardless of the current working directory, and
# put src/ on the path so `import aetheris_omni` resolves to this checkout.
_HERE = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.abspath(os.path.join(_HERE, ".."))
for _p in (os.path.join(_ROOT, "src"), _ROOT):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from aetheris_omni import (  # noqa: E402
    DEFAULT_SKILLS,
    PredictionSignal,
    FAULT_DOMAINS,
    Kernel,
    Klyvaron,
    KlyvaronEngine,
    MemoryRecord,
    OfflineOnlineBridge,
    Sparsiz,
    SparsizCompressor,
    SQLiteSmritaStore,
    SmritaStore,
    SyncBridge,
    TurbineEvent,
    WIND_TELEMETRY_KEYS,
    assert_domain_coverage,
    default_library,
    decompress_frame,
    regime_for_wind,
)
from aetheris_omni.sparsiz.compressor import decompress_series  # noqa: E402

# --------------------------------------------------------------------------
# Scenario constants for the headline offline/online acceptance run.
# --------------------------------------------------------------------------
TURBINE = "WTG-01"
SITE = "SITE-A"
GO_OFFLINE_AT = 25
SPIKE_TICK = 35
TOTAL_TICKS = 50


def ev(t, tid=TURBINE, **metrics):
    return TurbineEvent(
        turbine_id=tid, site_id=SITE, timestamp=float(t), metrics=metrics
    )


def healthy(rng, wind=8.0, jitter=0.25):
    """A normal, fault-free tick of turbine telemetry."""
    return dict(
        wind_speed=wind + rng.uniform(-jitter, jitter),
        power_kw=1500.0 + rng.uniform(-10.0, 10.0),
        gearbox_bearing_temp_c=45.0 + rng.uniform(-0.3, 0.3),
        gen_winding_temp_c=70.0 + rng.uniform(-0.3, 0.3),
    )


# ==========================================================================
# 1. The domain join: telemetry keys -> fault domains -> playbooks
# ==========================================================================
def test_domain_and_playbook_coverage():
    skill_domains = tuple(s.trigger_domain for s in DEFAULT_SKILLS)
    assert_domain_coverage(skill_domains)  # raises AssertionError if broken

    from aetheris_omni import METRIC_TO_DOMAIN

    for key in WIND_TELEMETRY_KEYS:
        assert key in METRIC_TO_DOMAIN, f"{key} has no fault domain"
        assert METRIC_TO_DOMAIN[key] in FAULT_DOMAINS

    # Every fault domain except the nominal one has a playbook.
    for domain in FAULT_DOMAINS:
        if domain == "nominal":
            continue
        assert domain in skill_domains, f"no playbook for fault domain {domain}"


# ==========================================================================
# 2. Playbooks really load from disk
# ==========================================================================
def test_playbooks_load_from_disk():
    lib = default_library()
    for desc in DEFAULT_SKILLS:
        loaded = lib.load(desc.trigger_domain)
        assert loaded is not None, f"SKILL.md for {desc.trigger_domain} not found"
        assert os.path.isfile(loaded.path), f"resolved path does not exist: {loaded.path}"
        assert loaded.body, f"empty playbook body for {desc.trigger_domain}"
        # Frontmatter must have been parsed into real metadata.
        assert loaded.domain == desc.trigger_domain
        assert loaded.description, f"no description parsed for {desc.trigger_domain}"
        assert len(loaded.triggers) >= 1, f"no triggers parsed for {desc.trigger_domain}"
        # The playbook must actually tell an operator what to do.
        assert "## " in loaded.body, f"playbook {desc.trigger_domain} has no sections"


# ==========================================================================
# 3. Protocol conformance
# ==========================================================================
def test_protocol_conformance():
    store = SQLiteSmritaStore(":memory:")
    assert isinstance(Sparsiz(), SparsizCompressor)
    assert isinstance(Klyvaron(), KlyvaronEngine)
    assert isinstance(store, SmritaStore)
    assert isinstance(OfflineOnlineBridge(store), SyncBridge)

    # The kernel satisfies the orchestrator Protocol structurally (it exposes
    # ingest) — assert the real surface rather than a tautology.
    kernel = Kernel(store=store)
    assert callable(getattr(kernel, "ingest", None))
    assert isinstance(kernel.ingest(ev(0, wind_speed=8.0, power_kw=1500.0)), PredictionSignal)


# ==========================================================================
# 4. Cold start must not false-alarm
# ==========================================================================
def test_cold_start_does_not_false_alarm():
    k = Klyvaron()
    for i in range(5):
        s = k.observe(ev(i, wind_speed=8.0, gearbox_bearing_temp_c=45.0 + i * 0.5, power_kw=1500.0 + i * 5))
        assert s.severity == "ok", f"cold-start tick {i} raised {s.severity}"
        assert s.drift_score < 0.7


# ==========================================================================
# 5. False-alarm ceiling on a healthy stream
# ==========================================================================
def test_healthy_stream_false_alarm_ceiling():
    for label, wind_fn in (
        ("drifting across the 11 m/s regime boundary", lambda r: 12.0 + 3.0 * r.uniform(-1, 1)),
        ("steady mid wind", lambda r: 8.0 + 0.5 * r.uniform(-1, 1)),
    ):
        rng = random.Random(1)
        k = Klyvaron()
        critical = 0
        warning = 0
        n = 400
        for t in range(n):
            wind = wind_fn(rng)
            power = min(2000.0 * (wind / 12.0) ** 3, 2000.0)
            s = k.observe(
                ev(
                    t,
                    wind_speed=wind,
                    power_kw=power + rng.uniform(-20, 20),
                    gearbox_bearing_temp_c=45.0 + rng.uniform(-0.5, 0.5),
                    gen_winding_temp_c=70.0 + rng.uniform(-0.5, 0.5),
                )
            )
            critical += s.severity == "critical"
            warning += s.severity == "warning"
        assert critical / n < 0.01, f"{label}: critical false-alarm rate {critical/n:.2%} >= 1%"
        assert warning / n < 0.03, f"{label}: warning false-alarm rate {warning/n:.2%} >= 3%"


# ==========================================================================
# 6-9. Fault behaviour
# ==========================================================================
def _warmed_engine(rng_seed=2, ticks=150):
    rng = random.Random(rng_seed)
    k = Klyvaron()
    for t in range(ticks):
        k.observe(ev(t, **healthy(rng)))
    return k, ticks


def test_fault_detected_and_correctly_labelled():
    k, t0 = _warmed_engine()
    s = k.observe(
        ev(t0, wind_speed=8.0, power_kw=1500.0, gearbox_bearing_temp_c=88.0, gen_winding_temp_c=70.0)
    )
    assert s.drift_score >= 0.7, f"fault not detected: drift={s.drift_score}"
    assert s.severity == "critical"
    assert s.fault_domain == "gearbox_overheat", f"wrong domain: {s.fault_domain}"
    assert k.observe(ev(t0 + 1, wind_speed=8.0, power_kw=1500.0,
                        gearbox_bearing_temp_c=88.0, gen_winding_temp_c=70.0)).fault_domain == "gearbox_overheat"


def test_sustained_fault_does_not_decay():
    """The alarm must not fade while the fault is still present."""
    k, t0 = _warmed_engine()
    severities = []
    for i in range(50):
        s = k.observe(
            ev(t0 + i, wind_speed=8.0, power_kw=1500.0,
               gearbox_bearing_temp_c=88.0, gen_winding_temp_c=70.0)
        )
        severities.append(s.severity)
    # Allow the first couple of ticks while the fault is being confirmed.
    assert all(s != "ok" for s in severities[4:]), (
        f"alarm decayed during a sustained fault: {severities}"
    )


def test_fault_recovers_when_healthy():
    k, t0 = _warmed_engine()
    for i in range(50):
        k.observe(ev(t0 + i, wind_speed=8.0, power_kw=1500.0,
                     gearbox_bearing_temp_c=88.0, gen_winding_temp_c=70.0))
    severities = []
    for i in range(25):
        s = k.observe(ev(t0 + 50 + i, wind_speed=8.0, power_kw=1500.0,
                         gearbox_bearing_temp_c=45.0, gen_winding_temp_c=70.0))
        severities.append(s.severity)
    assert "ok" in severities, f"alarm never cleared after recovery: {severities}"


def test_transient_spike_does_not_latch():
    k, t0 = _warmed_engine(rng_seed=5, ticks=100)
    k.observe(ev(t0, wind_speed=8.0, power_kw=1500.0,
                 gearbox_bearing_temp_c=88.0, gen_winding_temp_c=70.0))
    after = [
        k.observe(ev(t0 + 1 + i, wind_speed=8.0, power_kw=1500.0,
                     gearbox_bearing_temp_c=45.0, gen_winding_temp_c=70.0))
        for i in range(5)
    ]
    assert after[-1].severity == "ok", f"transient spike latched: {[a.severity for a in after]}"


# ==========================================================================
# 10. Every telemetry key routes to a real domain
# ==========================================================================
def test_all_metrics_route_to_a_real_domain():
    from aetheris_omni import domain_for_metric

    for key in WIND_TELEMETRY_KEYS:
        domain = domain_for_metric(key)
        assert domain != "nominal", f"{key} maps to nominal and can never alert"
        assert domain in FAULT_DOMAINS

    # A spike in nacelle_temp_c specifically must reach a real, skill-backed domain.
    k = Klyvaron()
    for t in range(40):
        k.observe(ev(t, wind_speed=8.0, nacelle_temp_c=22.0))
    s = k.observe(ev(41, wind_speed=8.0, nacelle_temp_c=95.0))
    assert s.fault_domain == "nacelle_thermal", f"got {s.fault_domain}"
    assert s.drift_score >= 0.7
    assert Kernel().match_skill("nacelle_thermal") is not None


# ==========================================================================
# 11. Compression is reversible
# ==========================================================================
def test_compressor_round_trip():
    """Compression is reversible up to the deadband, and never loses a real change.

    The contract is: any metric that CHANGED by more than the deadband decodes
    exactly; a metric suppressed by the deadband decodes to its last transmitted
    value (that is what deadband compression means). Both are asserted here, so a
    future change that starts dropping real signal will fail this test.
    """
    sp = Sparsiz()
    truth = []
    frames = []
    for i in range(12):
        m = dict(
            wind_speed=8.0 + i * 0.3,
            power_kw=1500.0 + i * 120.0,
            gearbox_bearing_temp_c=45.0 + i * 1.5,
        )
        truth.append(m)
        frames.append(sp.compress(ev(i, **m)))

    # A single frame decodes on its own, and is exact for what it transmitted.
    first = decompress_frame(frames[0].payload)
    for key, value in truth[0].items():
        assert abs(first[key] - value) < 1e-3, f"frame0 {key}: {first[key]} != {value}"

    # The series reconstructs every metric of every frame...
    rebuilt = decompress_series(frames)
    assert len(rebuilt) == len(truth)
    for i, (got, want) in enumerate(zip(rebuilt, truth)):
        for key, value in want.items():
            assert key in got, f"frame {i} lost metric {key}"

    # ...and every frame that was NOT suppressed decodes exactly.
    exact = 0
    for i, (frame, want) in enumerate(zip(frames, truth)):
        decoded = decompress_frame(frame.payload)
        for key, value in want.items():
            if key in decoded:
                assert abs(decoded[key] - value) < 1e-3, (
                    f"frame {i} transmitted {key} but decoded {decoded[key]} != {value}"
                )
                exact += 1
    assert exact >= len(truth), f"too few exact reconstructions: {exact}"

    # Reconstructed values stay within one deadband step of the truth: a metric
    # suppressed at frame i decodes to its value from the previous transmission,
    # so the error is bounded by the size of the change that was suppressed.
    for i in range(1, len(truth)):
        for key, want in truth[i].items():
            step = abs(truth[i][key] - truth[i - 1][key])
            got = rebuilt[i][key]
            assert abs(got - want) <= step + 1e-3, (
                f"frame {i} {key}: reconstructed {got} is further from {want} than "
                f"one step ({step}) — the deadband dropped real signal"
            )

    # Compression must actually save bytes over the stream.
    raw = sum(f.raw_bytes for f in frames)
    comp = sum(f.compressed_bytes for f in frames)
    assert comp < raw, f"no compression: {comp}B >= {raw}B"

    # A large real change must never be swallowed by the deadband.
    sp2 = Sparsiz()
    base = dict(wind_speed=8.0, power_kw=1500.0, gearbox_bearing_temp_c=45.0)
    sp2.compress(ev(0, **base))
    f = sp2.compress(ev(1, **dict(base, power_kw=2400.0)))
    assert decompress_frame(f.payload).get("power_kw") == 2400.0, (
        "a +900 kW change was suppressed by the deadband"
    )


# ==========================================================================
# 12. The store is thread-safe
# ==========================================================================
def test_store_is_thread_safe():
    for path in (":memory:", os.path.join(tempfile.mkdtemp(), "s.db")):
        store = SQLiteSmritaStore(path)
        errors = []

        def worker(n):
            try:
                for i in range(40):
                    store.write_event(ev(i, f"WTG-{n}", wind_speed=8.0, power_kw=1500.0))
                    store.checkpoint(f"WTG-{n}", SITE, '{"a":1}', timestamp=float(i))
                    store.unsynced_count()
            except Exception as exc:  # pragma: no cover
                errors.append(f"{type(exc).__name__}: {exc}")

        threads = [threading.Thread(target=worker, args=(n,)) for n in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert not errors, f"thread safety broken ({path}): {errors[:2]}"


# ==========================================================================
# 13. FTS index stays consistent with the table
# ==========================================================================
def test_fts_integrity_on_replace():
    store = SQLiteSmritaStore(":memory:")
    store.write_record(MemoryRecord("diag_1", TURBINE, SITE, 1.0, "skill",
                                    "alpha bravo charlie", '{"event_id":"e1"}'))
    store.write_record(MemoryRecord("diag_1", TURBINE, SITE, 2.0, "skill",
                                    "delta echo foxtrot", '{"event_id":"e1"}'))
    assert store.recall(TURBINE, "alpha") == [], "stale FTS term survived a replace"
    assert [r.text for r in store.recall(TURBINE, "delta")] == ["delta echo foxtrot"]
    rows = store.counts()
    fts = store._conn().execute("SELECT COUNT(*) c FROM memory_fts").fetchone()["c"]
    assert fts == 1, f"FTS index has {fts} rows for 1 memory row (orphans leaked)"


# ==========================================================================
# 14. Idempotency
# ==========================================================================
def test_reingest_is_idempotent():
    store = SQLiteSmritaStore(":memory:")
    kernel = Kernel(store=store, mode="offline")
    e0 = ev(0, wind_speed=8.0, power_kw=1500.0, gearbox_bearing_temp_c=45.0, gen_winding_temp_c=70.0)
    for _ in range(5):
        kernel.ingest(e0)
    counts = store.counts()
    assert counts.get("event") == 1, f"event duplicated: {counts}"
    assert counts.get("frame") == 1, f"frame duplicated: {counts}"
    assert counts.get("diagnostic") == 1, f"diagnostic duplicated: {counts}"


# ==========================================================================
# 15. The headline offline/online acceptance scenario
# ==========================================================================
def test_offline_online_acceptance():
    rng = random.Random(3)
    store = SQLiteSmritaStore(":memory:")
    kernel = Kernel(store=store, mode="offline", calibration_window=25)

    peak_outbox = 0
    fault_signals = []
    offline_ticks = 0

    for t in range(TOTAL_TICKS):
        if t >= GO_OFFLINE_AT:
            kernel.bridge.set_mode("offline")
            offline_ticks += 1
        metrics = healthy(rng)
        if t >= SPIKE_TICK:
            metrics["gearbox_bearing_temp_c"] = 88.0 + rng.uniform(-0.3, 0.3)
        signal = kernel.ingest(ev(t, **metrics))
        if t >= SPIKE_TICK:
            fault_signals.append(signal)
        peak_outbox = max(peak_outbox, store.unsynced_count())

    # The fault was detected, offline, and correctly attributed.
    assert any(s.drift_score >= 0.7 for s in fault_signals), "spike never crossed the alert threshold"
    assert fault_signals[-1].fault_domain == "gearbox_overheat"
    assert fault_signals[-1].severity == "critical"

    # The skill fired while offline and the playbook was really loaded.
    assert kernel.matched_skills, "no skill matched for a gearbox overheat"
    assert kernel.matched_skills[0].skill_id == "skill_gearbox_overheat"
    assert any(s.domain == "gearbox_overheat" for s in kernel.loaded_skills), "playbook was not loaded from disk"

    # The outbox grew while offline (store-and-forward worked).
    assert offline_ticks == TOTAL_TICKS - GO_OFFLINE_AT
    assert peak_outbox > 0, "outbox never accumulated while offline"
    queued = store.unsynced_count()
    assert queued > 0, "nothing was queued offline"

    # Reconnecting drains the outbox completely.
    kernel.bridge.set_mode("online")
    sent = kernel.bridge.drain()
    assert sent == queued, f"reconnect flushed {sent} of {queued}"
    assert store.unsynced_count() == 0, "outbox did not drain to zero"

    # The skill match is recallable through FTS.
    diag = kernel.store.recall(turbine_id=TURBINE, query="gearbox")
    assert any("gearbox" in d.text for d in diag), "skill match not recalled via FTS"


# ==========================================================================
# 16. Interop with the repository's root pipeline
# ==========================================================================
def test_interop_with_root_pipeline():
    from alerts.incidents import IncidentConsolidator
    from smrita import open_store

    rng = random.Random(4)
    kernel = Kernel(store=SQLiteSmritaStore(":memory:"), mode="offline", calibration_window=20)
    for t in range(30):
        m = healthy(rng)
        if t >= 26:
            m["gearbox_bearing_temp_c"] = 88.0
        kernel.ingest(ev(t, **m))

    event = dict(kernel.last_event)
    # The event dict carries the shape the root pipeline consumes.
    for key in ("channel", "tenant", "asset", "ts", "iso", "score", "is_anomaly", "severity", "explanation"):
        assert key in event, f"event dict missing {key}"
    assert event["asset"] == TURBINE
    assert event["tenant"] == SITE

    tmp = tempfile.mkdtemp()
    root_store = open_store(os.path.join(tmp, "smrita.db"))
    consolidator = IncidentConsolidator(store=root_store)
    event["channel"] = event["fault_domain"]
    result = consolidator.consider(event)
    assert result["action"] in ("open", "update"), f"consolidator rejected the event: {result}"
    rowid = root_store.log_event(dict(event, recall_text=event["explanation"] or "n/a"))
    assert rowid, "root smrita store rejected the event"


# ==========================================================================
# 17. Regime classification sanity
# ==========================================================================
def test_regime_classification():
    assert regime_for_wind(1.0) == "low_wind"
    assert regime_for_wind(8.0) == "mid_wind"
    assert regime_for_wind(15.0) == "high_wind"


# ==========================================================================
# 18. The alert event dict identifies the real channel and value
# ==========================================================================
def test_event_dict_is_usable_by_the_root_alert_stack():
    """An alert built from the kernel must name the metric that actually faulted.

    Regression: `channel` used to be hardcoded to "nominal" and `value` was None,
    so every alert payload claimed a fault on a channel called "nominal".
    """
    rng = random.Random(11)
    kernel = Kernel(store=SQLiteSmritaStore(":memory:"), mode="offline", calibration_window=20)
    for t in range(40):
        m = healthy(rng)
        if t >= 26:
            m["gearbox_bearing_temp_c"] = 88.0
        kernel.ingest(ev(t, **m))
    event = dict(kernel.last_event)
    assert event["channel"] == "gearbox_bearing_temp_c", (
        f"channel should name the driving metric, got {event['channel']!r}"
    )
    assert isinstance(event["value"], float) and abs(event["value"] - 88.0) < 1e-6
    assert event["forecast"] is not None and event["threshold"] is not None
    assert event["is_anomaly"] is True and event["severity"] == "critical"

    # The root alert payload builder must produce a usable alert from it.
    from alerts.connectors import build_alert_payload

    payload = build_alert_payload(dict(event, incident_id=1), incident_id=1)
    assert payload["channel"] == "gearbox_bearing_temp_c"
    assert payload["value"] == 88.0
    assert payload["severity"] == "critical"


# ==========================================================================
# 19. A latched fault explains itself coherently
# ==========================================================================
def test_latched_fault_explanation_is_not_contradictory():
    """A held alarm must not describe itself as "Nominal"."""
    k, t0 = _warmed_engine()
    signal = None
    for i in range(30):
        signal = k.observe(ev(t0 + i, wind_speed=8.0, power_kw=1500.0,
                              gearbox_bearing_temp_c=88.0, gen_winding_temp_c=70.0))
    assert signal.severity == "critical"
    text = signal.explanation.strip()
    assert not text.startswith("Nominal"), f"critical signal explained as nominal: {text!r}"
    assert "latched" in text.lower(), f"latched fault should say so: {text!r}"
    assert "gearbox_bearing_temp_c" in text
    assert k.last_detail.get("latched") is True


# ==========================================================================
# 20. Unmapped telemetry is surfaced, never silently unroutable
# ==========================================================================
def test_unmapped_metric_is_surfaced():
    kernel = Kernel(store=SQLiteSmritaStore(":memory:"), mode="offline", calibration_window=15)
    for t in range(25):
        signal = kernel.ingest(ev(t, wind_speed=8.0, gearbox_bearing_temp_c=45.0, exotic_sensor_x=1.0))
    assert "exotic_sensor_x" in signal.explanation, (
        "an unmapped telemetry key was silently accepted"
    )
    assert "exotic_sensor_x" in (kernel.engine.last_detail.get("unmapped_metrics") or [])


# ==========================================================================
# 21. Malformed events are rejected
# ==========================================================================
def test_malformed_events_rejected():
    kernel = Kernel(store=SQLiteSmritaStore(":memory:"), mode="offline")
    for bad_ts in (float("nan"), float("inf")):
        try:
            kernel.ingest(TurbineEvent(TURBINE, SITE, bad_ts, {"wind_speed": 8.0}))
            raise AssertionError(f"non-finite timestamp {bad_ts} was accepted")
        except ValueError:
            pass
    try:
        kernel.ingest(ev(1))  # no metrics
        raise AssertionError("empty metrics accepted")
    except ValueError:
        pass
    try:
        kernel.ingest(ev(2, wind_speed=float("nan")))
        raise AssertionError("NaN metric accepted")
    except ValueError:
        pass


# ==========================================================================
# 22. The naming hazard between the two layers is explicit and safe
# ==========================================================================
def test_layers_are_distinct_and_documented():
    import aetheris_omni as ao
    from klyvaron import Klyvaron as RootKlyvaron

    assert ao.assert_distinct() is True
    assert ao.Klyvaron is not RootKlyvaron, "the wind facade collapsed onto the root engine"
    described = ao.describe_layers()
    assert "aetheris_omni.Klyvaron" in described and "klyvaron.Klyvaron" in described

    # Both import orders must work and resolve to different classes.
    import importlib

    for order in (["klyvaron", "aetheris_omni"], ["aetheris_omni", "klyvaron"]):
        for name in order:
            importlib.import_module(name)
        from klyvaron import Klyvaron as R
        from aetheris_omni import Klyvaron as O
        assert R is not O

    # Conversion in both directions.
    event = ao.event_dict_to_turbine_event(
        {"channel": "wind_speed", "value": 9.5, "ts": 3.0, "asset": "WTG-7", "tenant": "SITE-B"}
    )
    assert event.turbine_id == "WTG-7" and event.metrics["wind_speed"] == 9.5
    signal = Klyvaron().observe(event)
    back = ao.signal_to_event_dict(event, signal, {"metric": "wind_speed", "value": 9.5})
    assert back["channel"] == "wind_speed" and back["asset"] == "WTG-7"


# ==========================================================================
# 23. Root incident consolidation: flush() reports what it closed
# ==========================================================================
def test_root_incident_flush_reports_closed_ids():
    """Regression: flush() popped the key then read it, so it always returned []."""
    from alerts.incidents import IncidentConsolidator
    from smrita import open_store

    store = open_store(os.path.join(tempfile.mkdtemp(), "s.db"))
    cons = IncidentConsolidator(store=store)
    for i in range(3):
        cons.consider(dict(channel="vibration", regime="default", is_anomaly=True,
                           severity="critical", ts=float(i), value=10.0 + i, score=2.0))
    closed = cons.flush(100.0)
    assert closed == [1], f"flush() should report the closed incident id, got {closed}"
    assert cons.flush(200.0) == [], "second flush should close nothing"


# ==========================================================================
# 24. The edge store can reclaim space — but never unsent data
# ==========================================================================
def test_store_retention_never_drops_unsent_records():
    """An offline-first store must reclaim space without losing queued telemetry."""
    store = SQLiteSmritaStore(":memory:")
    kernel = Kernel(store=store, mode="offline", calibration_window=5)
    for t in range(200):
        kernel.ingest(ev(t, wind_speed=8.0, power_kw=1500.0,
                         gearbox_bearing_temp_c=(88.0 if t > 120 else 45.0), gen_winding_temp_c=70.0))

    queued = store.unsynced_count()
    assert queued > 0

    # Safety rule: pruning while everything is unsent must delete nothing.
    assert store.prune(keep_last=5) == 0, "prune dropped unsent telemetry"
    assert store.unsynced_count() == queued

    # Once synced, retention really reclaims space and keeps the index in step.
    kernel.bridge.set_mode("online")
    kernel.bridge.drain()
    before = store.counts()["total"]
    deleted = store.prune(keep_last=10, synced_only=True)
    after = store.counts()["total"]
    assert deleted == before - after > 0
    assert after <= 10, f"prune kept {after} rows"
    fts = store._conn().execute("SELECT COUNT(*) c FROM memory_fts").fetchone()["c"]
    assert fts == after, f"FTS index ({fts}) out of step after prune ({after})"


# ==========================================================================
# 25. A long-running kernel stays bounded in memory
# ==========================================================================
def test_kernel_history_is_bounded():
    store = SQLiteSmritaStore(":memory:")
    kernel = Kernel(store=store, mode="online", calibration_window=5,
                    retain_records=40, max_history=8)
    for t in range(300):
        kernel.ingest(ev(t, wind_speed=8.0, power_kw=1500.0,
                         gearbox_bearing_temp_c=(88.0 if t > 150 else 45.0), gen_winding_temp_c=70.0))
    assert len(kernel.matched_skills) <= 8, "matched_skills grew unboundedly"
    assert len(kernel.loaded_skills) <= 8, "loaded_skills grew unboundedly"
    assert store.counts()["total"] <= 40, "store retention did not hold the line"


_TESTS = [
    test_domain_and_playbook_coverage,
    test_playbooks_load_from_disk,
    test_protocol_conformance,
    test_cold_start_does_not_false_alarm,
    test_healthy_stream_false_alarm_ceiling,
    test_fault_detected_and_correctly_labelled,
    test_sustained_fault_does_not_decay,
    test_fault_recovers_when_healthy,
    test_transient_spike_does_not_latch,
    test_all_metrics_route_to_a_real_domain,
    test_compressor_round_trip,
    test_store_is_thread_safe,
    test_fts_integrity_on_replace,
    test_reingest_is_idempotent,
    test_offline_online_acceptance,
    test_interop_with_root_pipeline,
    test_regime_classification,
    test_event_dict_is_usable_by_the_root_alert_stack,
    test_latched_fault_explanation_is_not_contradictory,
    test_unmapped_metric_is_surfaced,
    test_malformed_events_rejected,
    test_layers_are_distinct_and_documented,
    test_root_incident_flush_reports_closed_ids,
    test_store_retention_never_drops_unsent_records,
    test_kernel_history_is_bounded,
]


def main() -> int:
    print("aetheris_omni — offline/online acceptance + regression suite (stdlib only)\n")
    failures = []
    for fn in _TESTS:
        try:
            fn()
            print(f"  [OK]   {fn.__name__}")
        except AssertionError as exc:
            failures.append((fn.__name__, str(exc)))
            print(f"  [FAIL] {fn.__name__}: {exc}")
        except Exception as exc:  # pragma: no cover
            failures.append((fn.__name__, f"{type(exc).__name__}: {exc}"))
            print(f"  [FAIL] {fn.__name__}: {type(exc).__name__}: {exc}")

    # Re-run the headline scenario to print its measured behaviour.
    print()
    rng = random.Random(3)
    store = SQLiteSmritaStore(":memory:")
    kernel = Kernel(store=store, mode="offline", calibration_window=25)
    peak = 0
    for t in range(TOTAL_TICKS):
        if t >= GO_OFFLINE_AT:
            kernel.bridge.set_mode("offline")
        m = healthy(rng)
        if t >= SPIKE_TICK:
            m["gearbox_bearing_temp_c"] = 88.0 + rng.uniform(-0.3, 0.3)
        kernel.ingest(ev(t, **m))
        peak = max(peak, store.unsynced_count())
    queued = store.unsynced_count()
    kernel.bridge.set_mode("online")
    sent = kernel.bridge.drain()
    print("OFFLINE/ONLINE ACCEPTANCE SCENARIO")
    print(f"  spike drift_score      = {kernel.last_signal.drift_score:.3f}")
    print(f"  fault domain           = {kernel.last_signal.fault_domain}")
    print(f"  offline outbox peak    = {peak} records")
    print(f"  flushed on reconnect   = {sent} records")
    print(f"  final outbox depth     = {store.unsynced_count()}")
    print(f"  playbooks loaded       = {sorted({s.domain for s in kernel.loaded_skills})}")

    print()
    if failures:
        print(f"{len(failures)} TEST(S) FAILED")
        for name, msg in failures:
            print(f"  - {name}: {msg}")
        return 1
    print(f"ALL {len(_TESTS)} TESTS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
