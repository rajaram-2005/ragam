"""Kernel — the offline-first wind-turbine orchestrator (the 6-step loop).

For every ingested :class:`TurbineEvent` the kernel runs:

1. **validate**    — reject malformed events before they touch state.
2. **compress**    — Sparsiz delta/deadband frame (keeps the edge cheap).
3. **observe**     — Klyvaron updates the per-turbine online model, returns a
   :class:`PredictionSignal` (``drift_score`` in ``[0,1]``).
4. **persist local** — write the event + signal to Smrita (``synced=0`` outbox).
   The edge always works, online or not.
5. **match skill** — if ``drift_score >= 0.7`` for a known fault domain, resolve
   the matching agentskills.io playbook and checkpoint the engine state locally.
6. **flush**       — if the bridge is online/auto, drain the outbox to the
   cloud. Offline, the records simply stay in the outbox.

The kernel depends only on the Protocols, so every component can be swapped for
a stub or a test double.
"""

from __future__ import annotations

import json
from typing import List, Optional

from .contracts import (
    MemoryRecord,
    Modality,
    PredictionSignal,
    RuntimeMode,
    SkillDescriptor,
    TurbineEvent,
    WIND_TELEMETRY_KEYS,
)
from .interfaces import AetherisOrchestrator
from .klyvaron.engine import Klyvaron
from .smrita.sqlite_fts import SQLiteSmritaStore
from .sparsiz.compressor import Sparsiz
from .sync.bridge import OfflineOnlineBridge

DRIFT_ALERT_THRESHOLD = 0.7


class Kernel:
    """Wires Sparsiz + Klyvaron + Smrita + the sync bridge into one loop."""

    def __init__(
        self,
        compressor: Optional[Sparsiz] = None,
        engine: Optional[Klyvaron] = None,
        store: Optional[SQLiteSmritaStore] = None,
        bridge: Optional[OfflineOnlineBridge] = None,
        skills: Optional[tuple] = None,
        mode: RuntimeMode = "auto",
        token_budget: int = 256,
    ) -> None:
        self.compressor = compressor or Sparsiz()
        self.engine = engine or Klyvaron()
        self.store = store or SQLiteSmritaStore(":memory:")
        self.bridge = bridge or OfflineOnlineBridge(self.store, mode=mode)
        self.bridge.set_mode(mode)
        self.skills: tuple = skills if skills is not None else self._default_skills()
        self.token_budget = token_budget
        # observable telemetry for callers/tests
        self.last_signal: Optional[PredictionSignal] = None
        self.last_matched_skill: Optional[SkillDescriptor] = None
        self.matched_skills: List[SkillDescriptor] = []

    # -- public Protocol method ------------------------------------------
    def ingest(self, event: TurbineEvent) -> PredictionSignal:
        # 1. validate
        self._validate(event)
        # 2. compress
        self.compressor.compress(event, token_budget=self.token_budget)
        # 3. observe
        signal = self.engine.observe(event)
        self.last_signal = signal
        # 4. persist local (always — edge first)
        self.store.write_event(event)
        self._persist_diagnostic(event, signal)
        # 5. match skill on strong drift
        if signal.drift_score >= DRIFT_ALERT_THRESHOLD:
            skill = self.match_skill(signal.fault_domain)
            if skill is not None:
                self.last_matched_skill = skill
                self.matched_skills.append(skill)
                self._persist_checkpoint(event, signal, skill)
        # 6. flush if online / auto
        self.bridge.flush()
        return signal

    # -- skill resolution -------------------------------------------------
    def match_skill(self, fault_domain: str) -> Optional[SkillDescriptor]:
        for s in self.skills:
            if s.trigger_domain == fault_domain:
                return s
        return None

    # -- internals --------------------------------------------------------
    @staticmethod
    def _validate(event: TurbineEvent) -> None:
        if not event.turbine_id or not event.site_id:
            raise ValueError("event requires turbine_id and site_id")
        if not event.metrics:
            raise ValueError("event has no telemetry metrics")

    def _persist_diagnostic(self, event: TurbineEvent, signal: PredictionSignal) -> None:
        payload = {
            "drift_score": round(signal.drift_score, 4),
            "fault_domain": signal.fault_domain,
            "severity": signal.severity,
            "adapted": signal.adapted,
            "regime": signal.regime,
            "explanation": signal.explanation,
        }
        rec = MemoryRecord(
            record_id=f"diag_{event.event_id}",
            turbine_id=event.turbine_id,
            site_id=event.site_id,
            timestamp=event.timestamp,
            modality="skill",
            text=f"{event.turbine_id} {signal.fault_domain} drift={signal.drift_score:.2f} {signal.severity} — {signal.explanation}",
            metrics_json=json.dumps(payload, sort_keys=True),
            synced=False,
            kind="diagnostic",
        )
        self.store.write_record(rec)

    def _persist_checkpoint(self, event: TurbineEvent, signal: PredictionSignal,
                            skill: SkillDescriptor) -> None:
        state = self.engine.export_state()
        rec_id = self.store.checkpoint(
            event.turbine_id,
            event.site_id,
            json.dumps(state.get(event.turbine_id, {}), sort_keys=True),
            timestamp=event.timestamp,
        )
        rec = MemoryRecord(
            record_id=f"skill_{event.event_id}",
            turbine_id=event.turbine_id,
            site_id=event.site_id,
            timestamp=event.timestamp,
            modality="skill",
            text=f"MATCH {skill.name} ({skill.file_path}) for {signal.fault_domain}",
            metrics_json=json.dumps(
                {"skill": skill.skill_id, "fault_domain": signal.fault_domain},
                sort_keys=True,
            ),
            synced=False,
            kind="diagnostic",
        )
        self.store.write_record(rec)

    @staticmethod
    def _default_skills() -> tuple:
        # Imported lazily to avoid a hard cycle at module import time.
        from . import registered_skills
        return registered_skills()
