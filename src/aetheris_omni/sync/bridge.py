"""Sync — the offline/online bridge that drains the local outbox to the cloud.

The bridge never blocks the edge. When the runtime is **offline**, nothing is
uploaded and records stay in the Smrita outbox (``synced=0``). When **online**
(or **auto**), :meth:`flush` pulls the unsynced records and uploads them through
a *pluggable transport*. Uploads are **idempotent**, keyed by
``(turbine_id, event_id)`` — so a reconnect that re-sends the same batch can
never create duplicate incidents server-side.

Only the standard library by default; supply your own :class:`Transport` to
talk to a real backend (HTTP, MQTT, queue, ...).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Callable, Dict, List, Optional, Tuple

from ..contracts import MemoryRecord, RuntimeMode
from ..interfaces import SyncBridge


class Transport:
    """Minimal transport contract used by the bridge.

    ``upload`` must return ``True`` on accepted (or already-accepted) delivery.
    Idempotency is the transport's responsibility, keyed by
    ``(turbine_id, event_id)``.
    """

    def upload(self, turbine_id: str, event_id: str, payload: dict) -> bool:  # pragma: no cover
        raise NotImplementedError


@dataclass
class _Accepted:
    payload: dict
    attempts: int


class TransportStub(Transport):
    """In-memory transport that demonstrates idempotency for tests / local runs."""

    def __init__(self) -> None:
        self.received: Dict[Tuple[str, str], _Accepted] = {}
        self.total_attempts = 0

    def upload(self, turbine_id: str, event_id: str, payload: dict) -> bool:
        self.total_attempts += 1
        key = (turbine_id, event_id)
        prev = self.received.get(key)
        attempts = 1 if prev is None else prev.attempts + 1
        # Idempotent overwrite — re-sending the same (turbine,event) is a no-op
        # for the server's data model while still reporting success.
        self.received[key] = _Accepted(payload=payload, attempts=attempts)
        return True


# Type alias for a user-supplied transport factory / instance.
TransportLike = Optional[Transport]


class OfflineOnlineBridge:
    """Drains the local Smrita outbox to a transport when connectivity allows."""

    def __init__(
        self,
        store,
        transport: TransportLike = None,
        mode: RuntimeMode = "auto",
    ) -> None:
        self._store = store
        self._transport = transport if transport is not None else TransportStub()
        self._mode: RuntimeMode = mode

    # -- public Protocol methods ------------------------------------------
    def set_mode(self, mode: RuntimeMode) -> None:
        self._mode = mode

    def is_online(self) -> bool:
        # "auto" behaves online: it flushes whenever a flush is requested.
        return self._mode in ("online", "auto")

    def flush(self, batch_size: int = 100) -> int:
        """Upload unsynced records; returns how many were newly accepted.

        Idempotent and safe to call repeatedly: a transport that has already
        accepted a ``(turbine_id, event_id)`` key returns success again without
        the record being double-counted here, and the store marks each record
        synced exactly once.
        """
        if not self.is_online():
            return 0
        unsynced = self._store.get_unsynced(limit=batch_size)
        if not unsynced:
            return 0

        accepted: List[str] = []
        for rec in unsynced:
            event_id = self._event_id(rec)
            payload = self._payload(rec)
            try:
                ok = bool(self._transport.upload(rec.turbine_id, event_id, payload))
            except Exception:
                # A transport failure must never crash the edge: leave the
                # record unsynced so the next flush retries it.
                ok = False
            if ok:
                accepted.append(rec.record_id)

        if accepted:
            self._store.mark_synced(accepted)
        return len(accepted)

    def drain(self, batch_size: int = 100, max_rounds: int = 100) -> int:
        """Flush repeatedly until the outbox is empty (or ``max_rounds`` hit)."""
        total = 0
        for _ in range(max_rounds):
            sent = self.flush(batch_size=batch_size)
            total += sent
            if sent < batch_size:
                break
        return total

    # -- introspection ----------------------------------------------------
    def pending(self) -> int:
        return self._store.unsynced_count()

    # -- internals --------------------------------------------------------
    @staticmethod
    def _event_id(rec: MemoryRecord) -> str:
        try:
            return str(json.loads(rec.metrics_json).get("event_id") or rec.record_id)
        except (ValueError, TypeError):
            return rec.record_id

    @staticmethod
    def _payload(rec: MemoryRecord) -> dict:
        try:
            metrics = json.loads(rec.metrics_json)
        except (ValueError, TypeError):
            metrics = {}
        return {
            "record_id": rec.record_id,
            "turbine_id": rec.turbine_id,
            "site_id": rec.site_id,
            "ts": rec.timestamp,
            "kind": rec.kind,
            "text": rec.text,
            "metrics": metrics,
        }
