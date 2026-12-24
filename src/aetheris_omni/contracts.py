"""Typed data contracts for the Aetheris-Omni wind-turbine package.

Everything that flows through the kernel is one of these frozen, slotted
dataclasses — cheap to copy, hashable, and safe to serialise for offline/online
sync. The package is **zero required cloud deps**: only the standard library.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from typing import Dict, List, Literal, Optional, Tuple

# ---------------------------------------------------------------------------
# Enumerations
# ---------------------------------------------------------------------------
Modality = Literal[
    "scada_10m", "scada_1s", "alarm", "maintenance_log", "skill"
]
RuntimeMode = Literal["offline", "online", "auto"]

# ---------------------------------------------------------------------------
# Wind-turbine telemetry keys supported out of the box
# ---------------------------------------------------------------------------
WIND_TELEMETRY_KEYS: Tuple[str, ...] = (
    "wind_speed",
    "rotor_rpm",
    "power_kw",
    "pitch_deg",
    "gearbox_bearing_temp_c",
    "gearbox_oil_temp_c",
    "gen_speed_rpm",
    "gen_winding_temp_c",
    "nacelle_temp_c",
)

# Fault domains Klyvaron can assign to a PredictionSignal.
# Every domain below (except "nominal") has a matching playbook in
# aetheris_omni/playbooks/<name>/SKILL.md. Keep this tuple, domains.py's
# METRIC_TO_DOMAIN and the playbooks in lockstep — assert_domain_coverage()
# enforces it.
FAULT_DOMAINS: Tuple[str, ...] = (
    "gearbox_overheat",
    "generator_overheat",
    "generator_drift",
    "power_curve_deviation",
    "pitch_fault",
    "nacelle_thermal",
    "wind_anomaly",
    "nominal",
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _now() -> float:
    return time.time()


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


# ---------------------------------------------------------------------------
# Frozen, slotted dataclasses
# ---------------------------------------------------------------------------
@dataclass(frozen=True, slots=True)
class TurbineEvent:
    """A single SCADA / alarm / maintenance observation from one turbine."""

    turbine_id: str
    site_id: str
    timestamp: float
    metrics: Dict[str, float]
    alarm_code: Optional[str] = None
    synced: bool = False
    # Synthetic id used for idempotent, conflict-free uploads keyed by
    # (turbine_id, event_id). Auto-generated when not supplied.
    event_id: str = field(default_factory=lambda: _new_id("evt"))


@dataclass(frozen=True, slots=True)
class CompressedFrame:
    """A Sparsiz-compressed representation of a TurbineEvent (or batch)."""

    turbine_id: str
    event_id: str
    modality: Modality
    payload: bytes
    raw_bytes: int
    compressed_bytes: int
    token_budget: int
    dropped_metrics: int = 0
    checksum: str = ""


@dataclass(frozen=True, slots=True)
class MemoryRecord:
    """One row in the local-first Smrita store (telemetry / diagnostic / checkpoint)."""

    record_id: str
    turbine_id: str
    site_id: str
    timestamp: float
    modality: Modality
    text: str
    metrics_json: str
    synced: bool = False
    kind: str = "event"  # "event" | "diagnostic" | "checkpoint"


@dataclass(frozen=True, slots=True)
class PredictionSignal:
    """Klyvaron's per-turbine verdict for one observation."""

    turbine_id: str
    timestamp: float
    fault_domain: str
    drift_score: float        # 0.0 .. 1.0
    confidence: float         # 0.0 .. 1.0
    adapted: bool = False     # True on a learned regime / baseline shift
    regime: str = "default"
    severity: str = "ok"      # "ok" | "warning" | "critical"
    explanation: str = ""


@dataclass(frozen=True, slots=True)
class SkillDescriptor:
    """Pointer to an agentskills.io-style playbook (SKILL.md) for a fault domain.

    ``file_path`` is the *playbook directory name* inside the installed package
    (``aetheris_omni/playbooks/<file_path>/SKILL.md``), not a filesystem path —
    see :mod:`aetheris_omni.skills` for resolution and loading.
    """

    skill_id: str
    name: str
    trigger_domain: str       # fault domain this playbook resolves
    file_path: str
    description: str = ""
    keywords: Tuple[str, ...] = ()
