"""Aetheris-Omni — offline-first wind-turbine predictive maintenance.

A self-hosted edge-AI package. **Zero required cloud dependencies**: the core runs
entirely on the Python standard library plus SQLite (FTS5) and reuses the
repository's own verified online engine, memory log and compressor rather than
duplicating them.

Architecture — a wind-domain layer over the repo's proven edge stack
--------------------------------------------------------------------
``aetheris_omni`` deliberately does **not** reimplement drift detection, storage
or compression. It adapts the repository's existing, tested components to the
wind-turbine domain:

===========================  ==========================================
Concern                      Implementation reused
===========================  ==========================================
Online model / drift         ``klyvaron`` (Holt-Winters + CUSUM +
                             dynamic threshold + cold-start calibration)
Telemetry compression        ``sparsiz`` (delta + quantise, reversible)
Anomaly/incident memory      ``smrita`` (append-only SQLite, WAL)
Alert de-duplication         ``alerts`` (incident consolidator + connectors)
===========================  ==========================================

What this package *adds* is the wind-turbine domain: typed contracts, the
telemetry->fault-domain->playbook join (:mod:`aetheris_omni.domains`), offline
outbox sync, and agentskills.io playbooks that are actually loaded from disk.

Dual operation
--------------
* **OFFLINE** — the edge keeps working with no connectivity; telemetry is stored
  locally (Smrita) with an outbox of unsynced records.
* **ONLINE**  — a pluggable transport flushes the outbox idempotently, keyed by
  ``(turbine_id, event_id)``.
"""

from __future__ import annotations

from .contracts import (
    CompressedFrame,
    FAULT_DOMAINS,
    MemoryRecord,
    Modality,
    PredictionSignal,
    RuntimeMode,
    SkillDescriptor,
    TurbineEvent,
    WIND_TELEMETRY_KEYS,
)
from .domains import (
    METRIC_RANGES,
    METRIC_TO_DOMAIN,
    assert_domain_coverage,
    domain_for_metric,
    metric_range,
    regime_for_wind,
)
from .interfaces import (
    AetherisOrchestrator,
    KlyvaronEngine,
    SmritaStore,
    SparsizCompressor,
    SyncBridge,
)
from .kernel import DRIFT_ALERT_THRESHOLD, Kernel
from .klyvaron.engine import Klyvaron, Z_FULL
from .interop import (
    assert_distinct,
    describe_layers,
    event_dict_to_turbine_event,
    signal_to_event_dict,
)
from .skills import LoadedSkill, SkillLibrary, default_library, parse_frontmatter
from .smrita.sqlite_fts import SQLiteSmritaStore
from .sparsiz.compressor import Sparsiz, decompress_frame
from .sync.bridge import OfflineOnlineBridge, Transport, TransportStub

__version__ = "0.2.0"

__all__ = [
    "__version__",
    # contracts
    "TurbineEvent",
    "CompressedFrame",
    "MemoryRecord",
    "PredictionSignal",
    "SkillDescriptor",
    "Modality",
    "RuntimeMode",
    "WIND_TELEMETRY_KEYS",
    "FAULT_DOMAINS",
    # wind domain join
    "METRIC_TO_DOMAIN",
    "METRIC_RANGES",
    "domain_for_metric",
    "regime_for_wind",
    "metric_range",
    "assert_domain_coverage",
    # interfaces
    "SparsizCompressor",
    "KlyvaronEngine",
    "SmritaStore",
    "SyncBridge",
    "AetherisOrchestrator",
    # implementations
    "Kernel",
    "Klyvaron",
    "SQLiteSmritaStore",
    "Sparsiz",
    "decompress_frame",
    "OfflineOnlineBridge",
    "Transport",
    "TransportStub",
    "SkillLibrary",
    "LoadedSkill",
    "default_library",
    "parse_frontmatter",
    # interop with the root stack
    "signal_to_event_dict",
    "event_dict_to_turbine_event",
    "describe_layers",
    "assert_distinct",
    "Z_FULL",
    "DRIFT_ALERT_THRESHOLD",
    "registered_skills",
    "DEFAULT_SKILLS",
]


# ---------------------------------------------------------------------------
# Built-in agentskills.io-style playbooks shipped INSIDE this package.
# ``file_path`` is the playbook directory name under aetheris_omni/playbooks/.
# There is one playbook per fault domain (except "nominal"), so every critical
# signal the engine can raise has a matching response procedure.
# ---------------------------------------------------------------------------
DEFAULT_SKILLS: tuple = (
    SkillDescriptor(
        skill_id="skill_gearbox_overheat",
        name="Gearbox Overheat Response",
        trigger_domain="gearbox_overheat",
        file_path="gearbox-overheat",
        description=(
            "Diagnose and respond to elevated gearbox bearing/oil temperature "
            "on a wind turbine drivetrain."
        ),
        keywords=("gearbox", "bearing", "oil", "overheat", "drivetrain", "temp"),
    ),
    SkillDescriptor(
        skill_id="skill_generator_overheat",
        name="Generator Overheat Response",
        trigger_domain="generator_overheat",
        file_path="generator-overheat",
        description=(
            "Respond to rising generator winding temperature before insulation "
            "damage occurs."
        ),
        keywords=("generator", "winding", "temperature", "cooling", "overheat"),
    ),
    SkillDescriptor(
        skill_id="skill_generator_drift",
        name="Generator Drift Investigation",
        trigger_domain="generator_drift",
        file_path="generator-drift",
        description=(
            "Investigate generator speed drift diverging from the learned "
            "nominal rotor-coupled relationship."
        ),
        keywords=("generator", "speed", "drift", "rpm", "coupling"),
    ),
    SkillDescriptor(
        skill_id="skill_power_curve_deviation",
        name="Power Curve Deviation Triage",
        trigger_domain="power_curve_deviation",
        file_path="power-curve-deviation",
        description=(
            "Triage power output departing from the expected wind-speed power "
            "curve (icing, yaw error, curtailment, blade pitch)."
        ),
        keywords=("power", "curve", "wind", "derate", "curtailment", "yaw"),
    ),
    SkillDescriptor(
        skill_id="skill_pitch_fault",
        name="Pitch System Fault Response",
        trigger_domain="pitch_fault",
        file_path="pitch-fault",
        description=(
            "Respond to blade pitch angle faults: runaway pitch, stuck blade or "
            "asymmetric pitch."
        ),
        keywords=("pitch", "blade", "angle", "actuator", "hydraulic"),
    ),
    SkillDescriptor(
        skill_id="skill_nacelle_thermal",
        name="Nacelle Thermal Excursion",
        trigger_domain="nacelle_thermal",
        file_path="nacelle-thermal",
        description=(
            "Investigate nacelle enclosure temperature excursions affecting "
            "power electronics and control systems."
        ),
        keywords=("nacelle", "enclosure", "thermal", "converter", "cooling"),
    ),
    SkillDescriptor(
        skill_id="skill_wind_anomaly",
        name="Wind Regime Anomaly Assessment",
        trigger_domain="wind_anomaly",
        file_path="wind-anomaly",
        description=(
            "Assess anomalous wind speed readings: sensor fault, turbulence "
            "or an extreme gust requiring curtailment."
        ),
        keywords=("wind", "anemometer", "gust", "turbulence", "regime"),
    ),
)


def registered_skills() -> tuple:
    """Return the built-in turbine-fault playbook descriptors."""
    return DEFAULT_SKILLS
