"""Aetheris-Omni — offline-first wind-turbine predictive maintenance.

A self-hosted edge-AI package. Zero required cloud dependencies: the core runs
entirely on the Python standard library (SQLite + FTS5, pure-Python signal
processing). Designed for dual operation:

* **OFFLINE** — edge device keeps working with no connectivity; telemetry is
  stored locally (Smrita) with an outbox of unsynced records.
* **ONLINE**  — a pluggable transport flushes the outbox to the cloud in an
  idempotent, conflict-free way (keyed by ``(turbine_id, event_id)``).
"""

from __future__ import annotations

from .contracts import (
    CompressedFrame,
    MemoryRecord,
    Modality,
    PredictionSignal,
    RuntimeMode,
    SkillDescriptor,
    TurbineEvent,
    WIND_TELEMETRY_KEYS,
    FAULT_DOMAINS,
)
from .interfaces import (
    AetherisOrchestrator,
    KlyvaronEngine,
    SmritaStore,
    SparsizCompressor,
    SyncBridge,
)
from .kernel import Kernel
from .klyvaron.engine import Klyvaron
from .smrita.sqlite_fts import SQLiteSmritaStore
from .sparsiz.compressor import Sparsiz
from .sync.bridge import OfflineOnlineBridge

__version__ = "0.1.0"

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
    "OfflineOnlineBridge",
]

# ---------------------------------------------------------------------------
# Built-in agentskills.io-style playbooks shipped with the package
# ---------------------------------------------------------------------------
DEFAULT_SKILLS: tuple = (
    SkillDescriptor(
        skill_id="skill_gearbox_overheat",
        name="Gearbox Overheat Response",
        trigger_domain="gearbox_overheat",
        file_path="ragam/skills/gearbox-overheat/SKILL.md",
        description=(
            "Diagnose and respond to elevated gearbox bearing/oil temperature "
            "on a wind turbine drivetrain."
        ),
        keywords=("gearbox", "bearing", "oil", "overheat", "drivetrain", "temp"),
    ),
    SkillDescriptor(
        skill_id="skill_generator_drift",
        name="Generator Drift Investigation",
        trigger_domain="generator_drift",
        file_path="ragam/skills/generator-drift/SKILL.md",
        description=(
            "Investigate generator speed/winding-temperature drift that diverges "
            "from the learned nominal relationship."
        ),
        keywords=("generator", "winding", "drift", "genspeed", "overheat"),
    ),
)


def registered_skills() -> tuple:
    """Return the built-in turbine-fault playbook descriptors."""
    return DEFAULT_SKILLS
