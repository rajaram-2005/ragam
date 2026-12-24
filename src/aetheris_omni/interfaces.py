"""Runtime-checkable Protocol interfaces for Aetheris-Omni.

These let the kernel be wired with *any* conforming implementation (real, stub, or
test double) and verified with ``isinstance(impl, SomeProtocol)`` — no ABC
boilerplate, no hard coupling. All stdlib.
"""

from __future__ import annotations

from typing import List, Optional, Protocol, runtime_checkable

from .contracts import (
    MemoryRecord,
    Modality,
    PredictionSignal,
    RuntimeMode,
    TurbineEvent,
    CompressedFrame,
    SkillDescriptor,
)


@runtime_checkable
class SparsizCompressor(Protocol):
    def compress(self, event: TurbineEvent, token_budget: int = 256) -> CompressedFrame:
        """Return a deadband/delta-compressed frame for a telemetry event."""
        ...

    def pack_records(self, records: List[MemoryRecord], token_budget: int) -> str:
        """Pack recalled MemoryRecords into a token-budgeted string for an LLM."""
        ...


@runtime_checkable
class KlyvaronEngine(Protocol):
    def observe(self, event: TurbineEvent) -> PredictionSignal:
        """Update the per-turbine online model and emit a PredictionSignal."""
        ...

    def export_state(self) -> dict:
        """Serialise all per-turbine baselines for persistence / cloud sync."""
        ...

    def load_state(self, state: dict) -> None:
        """Restore per-turbine baselines (edge reboot / cloud pull)."""
        ...


@runtime_checkable
class SmritaStore(Protocol):
    def write_event(self, event: TurbineEvent) -> str:
        """Persist a telemetry event locally (synced=0 outbox row). Return id."""
        ...

    def get_unsynced(self, limit: int = 100) -> List[MemoryRecord]:
        """Return local-first records not yet uploaded (store-and-forward)."""
        ...

    def mark_synced(self, record_ids: List[str]) -> int:
        """Mark records uploaded; returns the number actually updated."""
        ...

    def unsynced_count(self) -> int:
        """Current outbox depth."""
        ...


@runtime_checkable
class SyncBridge(Protocol):
    def set_mode(self, mode: RuntimeMode) -> None:
        """Switch offline / online / auto behaviour."""
        ...

    def is_online(self) -> bool:
        """Whether the bridge will attempt uploads right now."""
        ...

    def flush(self, batch_size: int = 100) -> int:
        """Upload unsynced records via the transport; return count sent."""
        ...


@runtime_checkable
class AetherisOrchestrator(Protocol):
    def ingest(self, event: TurbineEvent) -> PredictionSignal:
        """Run the full offline-first wind-turbine loop for one event."""
        ...
