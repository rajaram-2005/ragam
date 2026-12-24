"""Kernel — the offline-first wind-turbine orchestrator (the 6-step loop).

For every ingested :class:`TurbineEvent` the kernel runs:

1. **validate**     — reject malformed events before they touch state.
2. **compress**     — Sparsiz deadband/delta frame (reversible; kept cheap).
3. **observe**      — Klyvaron updates the per-turbine online model and returns a
   :class:`PredictionSignal` (``drift_score`` in ``[0,1]``).
4. **persist local** — write the event, the compressed frame and the diagnostic to
   Smrita (``synced=0`` outbox). The edge always works, online or not.
5. **match skill**  — if ``drift_score >= 0.7`` for a known fault domain, load the
   matching agentskills.io playbook *from disk* and checkpoint engine state.
6. **flush**        — if the bridge is online/auto, drain the outbox. Offline, the
   records simply stay queued until connectivity returns.

The kernel depends only on the Protocols, so every component can be swapped for a
stub or a test double. It also emits the *same* dict event shape the repository's
root pipeline uses, so an alert connector or the API gateway can consume
``Kernel.last_event`` without a translation layer.
"""

from __future__ import annotations

import json
from typing import List, Optional

from .contracts import (
    MemoryRecord,
    PredictionSignal,
    RuntimeMode,
    SkillDescriptor,
    TurbineEvent,
)
from .domains import domain_for_metric
from .klyvaron.engine import Klyvaron
from .skills import LoadedSkill, SkillLibrary, default_library
from .smrita.sqlite_fts import SQLiteSmritaStore
from .sparsiz.compressor import Sparsiz
from .sync.bridge import OfflineOnlineBridge

DRIFT_ALERT_THRESHOLD = 0.7

__all__ = ["Kernel", "DRIFT_ALERT_THRESHOLD"]


class Kernel:
    """Wires Sparsiz + Klyvaron + Smrita + the sync bridge into one loop."""

    def __init__(
        self,
        compressor: Optional[Sparsiz] = None,
        engine: Optional[Klyvaron] = None,
        store: Optional[SQLiteSmritaStore] = None,
        bridge: Optional[OfflineOnlineBridge] = None,
        skills: Optional[SkillLibrary] = None,
        mode: RuntimeMode = "auto",
        token_budget: int = 256,
        calibration_window: int = 30,
        max_history: int = 256,
        retain_records: Optional[int] = None,
    ) -> None:
        self.compressor = compressor or Sparsiz(default_token_budget=token_budget)
        self.engine = engine or Klyvaron(calibration_window=calibration_window)
        self.store = store or SQLiteSmritaStore(":memory:")
        self.bridge = bridge or OfflineOnlineBridge(self.store, mode=mode)
        self.bridge.set_mode(mode)
        self.skills: SkillLibrary = skills if skills is not None else default_library()
        self.token_budget = int(token_budget)
        # Bound the observable history so a turbine that runs for months does not
        # accumulate an unbounded list in memory (an edge device cannot afford it).
        self.max_history = max(1, int(max_history))
        # When set, the store is pruned to this many records per turbine after
        # each ingest. Only already-synced records are ever removed.
        self.retain_records = int(retain_records) if retain_records else None

        # observable telemetry for callers / tests / dashboards
        self.last_signal: Optional[PredictionSignal] = None
        self.last_event: Optional[dict] = None
        self.last_matched_skill: Optional[SkillDescriptor] = None
        self.last_loaded_skill: Optional[LoadedSkill] = None
        self.matched_skills: List[SkillDescriptor] = []
        self.loaded_skills: List[LoadedSkill] = []
        self.frames_compressed = 0
        self.bytes_raw = 0
        self.bytes_compressed = 0
        # (turbine_id, fault_domain) already alerted — so a fault that persists
        # for hundreds of ticks raises the playbook ONCE, not once per tick.
        self._alerted: set = set()

    # -- public Protocol method ------------------------------------------
    def ingest(self, event: TurbineEvent) -> PredictionSignal:
        # 1. validate
        self._validate(event)
        # 2. compress (and keep the frame — it is what goes on the wire)
        frame = self.compressor.compress(event, token_budget=self.token_budget)
        self.frames_compressed += 1
        self.bytes_raw += frame.raw_bytes
        self.bytes_compressed += frame.compressed_bytes
        # 3. observe
        signal = self.engine.observe(event)
        self.last_signal = signal
        # 4. persist local (always — edge first)
        self.store.write_event(event)
        self._persist_frame(event, frame)
        self._persist_diagnostic(event, signal)
        # 5. match skill on strong drift (once per turbine+fault episode)
        if signal.drift_score >= DRIFT_ALERT_THRESHOLD:
            skill = self.match_skill(signal.fault_domain)
            if skill is not None:
                self.last_matched_skill = skill
                akey = (event.turbine_id, signal.fault_domain)
                first_raise = akey not in self._alerted
                self._alerted.add(akey)
                loaded = self.skills.load(signal.fault_domain)
                if loaded is not None:
                    self.last_loaded_skill = loaded
                if first_raise:
                    # Raise the playbook once per fault episode; a latched fault
                    # can otherwise span thousands of ticks.
                    self.matched_skills.append(skill)
                    del self.matched_skills[:-self.max_history]
                    if loaded is not None:
                        self.loaded_skills.append(loaded)
                        del self.loaded_skills[:-self.max_history]
                    self._persist_checkpoint(event, signal, skill, loaded)
        else:
            # Back to normal: re-arm so a future recurrence raises again.
            self._alerted.discard((event.turbine_id, signal.fault_domain))
        self.last_event = self.as_event_dict(event, signal)
        # 6. flush if online / auto
        self.bridge.flush()
        # 7. optional retention — reclaim storage, never dropping unsent records
        if self.retain_records is not None:
            self.store.prune(keep_last=self.retain_records, synced_only=True)
        return signal

    # -- skill resolution -------------------------------------------------
    def match_skill(self, fault_domain: str) -> Optional[SkillDescriptor]:
        return self.skills.descriptor_for(fault_domain)

    def load_skill(self, fault_domain: str) -> Optional[LoadedSkill]:
        """Read the playbook for ``fault_domain`` from disk (``None`` if absent)."""
        return self.skills.load(fault_domain)

    # -- interop with the repository's root pipeline ----------------------
    def as_event_dict(self, event: TurbineEvent, signal: PredictionSignal) -> dict:
        """Render ``signal`` in the dict shape used by the root alert/API stack.

        The repository's ``alerts`` dispatcher, ``smrita.Store`` event log and
        ``api`` gateway all consume this exact structure, so a turbine fault can
        flow into the existing incident de-duplication and connectors with no
        translation layer.
        """
        detail = dict(getattr(self.engine, "last_detail", {}) or {})
        # `channel` must identify the *thing that faulted* — the driving metric —
        # because the alert payload and the incident key are both built from it.
        # Fall back to the fault domain only when no single metric drove the
        # signal (e.g. a quiet tick).
        channel = detail.get("metric") or signal.fault_domain
        return {
            "channel": channel,
            "tenant": event.site_id,
            "asset": event.turbine_id,
            "regime": signal.regime,
            "ts": float(event.timestamp),
            "iso": _iso(float(event.timestamp)),
            "value": detail.get("value"),
            "forecast": detail.get("forecast"),
            "threshold": detail.get("threshold"),
            "sigma": detail.get("sigma"),
            "mode": "live",
            "score": round(signal.drift_score * 4.0, 4),
            "drift_score": round(signal.drift_score, 4),
            "fault_domain": signal.fault_domain,
            "confidence": round(signal.confidence, 4),
            "adapted": signal.adapted,
            "latched": bool(detail.get("latched")),
            "is_anomaly": signal.drift_score >= DRIFT_ALERT_THRESHOLD,
            "severity": signal.severity,
            "actionable": signal.drift_score >= DRIFT_ALERT_THRESHOLD,
            "shadow": False,
            "explanation": signal.explanation,
            "incident_id": None,
        }

    # -- stats -------------------------------------------------------------
    def compression_ratio(self) -> float:
        """Overall raw/compressed byte ratio across every ingested frame."""
        return (self.bytes_raw / self.bytes_compressed) if self.bytes_compressed else 1.0

    # -- internals --------------------------------------------------------
    @staticmethod
    def _validate(event: TurbineEvent) -> None:
        if not event.turbine_id or not event.site_id:
            raise ValueError("event requires turbine_id and site_id")
        if not event.metrics:
            raise ValueError("event has no telemetry metrics")
        try:
            ts = float(event.timestamp)
        except (TypeError, ValueError):
            raise ValueError("event timestamp is not numeric")
        if ts != ts or ts in (float("inf"), float("-inf")):
            raise ValueError("event timestamp is not finite")
        for key, value in event.metrics.items():
            try:
                v = float(value)
            except (TypeError, ValueError):
                raise ValueError(f"metric {key!r} is not numeric")
            if v != v or v in (float("inf"), float("-inf")):
                raise ValueError(f"metric {key!r} is not finite")

    def _persist_frame(self, event: TurbineEvent, frame) -> None:
        """Store the compressed frame so the wire payload is auditable/replayable."""
        rec = MemoryRecord(
            record_id=f"frm_{event.event_id}",
            turbine_id=event.turbine_id,
            site_id=event.site_id,
            timestamp=event.timestamp,
            modality=frame.modality,
            text=(
                f"frame {event.turbine_id} raw={frame.raw_bytes}B "
                f"compressed={frame.compressed_bytes}B dropped={frame.dropped_metrics} "
                f"crc={frame.checksum}"
            ),
            metrics_json=json.dumps(
                {
                    "event_id": event.event_id,
                    "payload_hex": frame.payload.hex(),
                    "raw_bytes": frame.raw_bytes,
                    "compressed_bytes": frame.compressed_bytes,
                    "dropped_metrics": frame.dropped_metrics,
                    "checksum": frame.checksum,
                },
                sort_keys=True,
            ),
            synced=False,
            kind="frame",
        )
        self.store.write_record(rec)

    def _persist_diagnostic(self, event: TurbineEvent, signal: PredictionSignal) -> None:
        payload = {
            "event_id": event.event_id,
            "drift_score": round(signal.drift_score, 4),
            "fault_domain": signal.fault_domain,
            "severity": signal.severity,
            "adapted": signal.adapted,
            "regime": signal.regime,
            "confidence": round(signal.confidence, 4),
            "explanation": signal.explanation,
        }
        rec = MemoryRecord(
            record_id=f"diag_{event.event_id}",
            turbine_id=event.turbine_id,
            site_id=event.site_id,
            timestamp=event.timestamp,
            modality="skill",
            text=(
                f"{event.turbine_id} {signal.fault_domain} "
                f"drift={signal.drift_score:.2f} {signal.severity} — {signal.explanation}"
            ),
            metrics_json=json.dumps(payload, sort_keys=True),
            synced=False,
            kind="diagnostic",
        )
        self.store.write_record(rec)

    def _persist_checkpoint(self, event: TurbineEvent, signal: PredictionSignal,
                            skill: SkillDescriptor,
                            loaded: Optional[LoadedSkill] = None) -> None:
        state = self.engine.export_state()
        self.store.checkpoint(
            event.turbine_id,
            event.site_id,
            json.dumps(state, sort_keys=True),
            timestamp=event.timestamp,
        )
        guidance = ""
        if loaded is not None:
            # Keep a bounded excerpt of the playbook so an offline operator (or
            # the synced record) carries the actual response steps.
            guidance = " | ".join(
                ln.strip() for ln in loaded.body.splitlines()
                if ln.strip() and not ln.strip().startswith("#")
            )[:400]
        rec = MemoryRecord(
            record_id=f"skill_{event.event_id}",
            turbine_id=event.turbine_id,
            site_id=event.site_id,
            timestamp=event.timestamp,
            modality="skill",
            text=(
                f"MATCH {skill.name} ({signal.fault_domain}) for {event.turbine_id}"
                + (f" :: {guidance}" if guidance else "")
            ),
            metrics_json=json.dumps(
                {
                    "event_id": event.event_id,
                    "skill": skill.skill_id,
                    "fault_domain": signal.fault_domain,
                    "playbook": loaded.path if loaded else None,
                    "playbook_loaded": bool(loaded),
                    "drift_score": round(signal.drift_score, 4),
                },
                sort_keys=True,
            ),
            synced=False,
            kind="diagnostic",
        )
        self.store.write_record(rec)


def _iso(ts: float) -> str:
    import datetime

    try:
        return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).isoformat()
    except (OverflowError, OSError, ValueError):
        return ""
