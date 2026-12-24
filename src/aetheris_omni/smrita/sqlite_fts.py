"""Smrita — local-first memory store on SQLite with FTS5 full-text recall.

The store is the *edge* of the system: everything it holds survives reboots and
works fully offline. Records are written with ``synced = 0`` (the **outbox**).
The :class:`~aetheris_omni.sync.bridge.OfflineOnlineBridge` later uploads them
and flips ``synced = 1``. Recalled context is full-text indexed via FTS5 so an
LLM diagnostic prompt can pull the right history within a token budget.

Only the standard library + SQLite (with the FTS5 extension, bundled in modern
Python builds) — no cloud SDK.
"""

from __future__ import annotations

import json
import sqlite3
from typing import List, Optional

from ..contracts import MemoryRecord, Modality, TurbineEvent
from ..interfaces import SmritaStore

_SCHEMA = """
CREATE TABLE IF NOT EXISTS memory (
    rowid        INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id    TEXT UNIQUE NOT NULL,
    turbine_id   TEXT NOT NULL,
    site_id      TEXT NOT NULL,
    ts           REAL NOT NULL,
    modality     TEXT NOT NULL,
    text         TEXT NOT NULL,
    metrics_json TEXT NOT NULL,
    event_id     TEXT,
    synced       INTEGER NOT NULL DEFAULT 0,
    kind         TEXT NOT NULL DEFAULT 'event'
);
CREATE INDEX IF NOT EXISTS idx_memory_synced ON memory(synced, rowid);
CREATE INDEX IF NOT EXISTS idx_memory_turbine ON memory(turbine_id);
CREATE INDEX IF NOT EXISTS idx_memory_event ON memory(turbine_id, event_id);
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(text, content='');
"""


class SQLiteSmritaStore:
    """SQLite-backed, FTS5-indexed, offline-first memory + outbox."""

    def __init__(self, path: str = ":memory:") -> None:
        self._conn = sqlite3.connect(path)
        self._conn.row_factory = sqlite3.Row
        self._conn.executescript(_SCHEMA)
        self._conn.commit()

    # -- public Protocol methods ------------------------------------------
    def write_event(self, event: TurbineEvent) -> str:
        """Persist a telemetry event locally (``synced=0`` outbox row).

        Idempotent per ``(turbine_id, event_id)``: re-ingesting the same event
        returns the original record id instead of duplicating the outbox.
        """
        row = self._conn.execute(
            "SELECT record_id FROM memory WHERE turbine_id=? AND event_id=? AND kind='event' LIMIT 1",
            (event.turbine_id, event.event_id),
        ).fetchone()
        if row is not None:
            return row["record_id"]

        metrics = dict(event.metrics)
        metrics["event_id"] = event.event_id
        text = self._summarise(event.turbine_id, metrics)
        record_id = f"rec_{event.event_id}"
        self._conn.execute(
            "INSERT INTO memory (record_id, turbine_id, site_id, ts, modality, "
            "text, metrics_json, event_id, synced, kind) VALUES (?,?,?,?,?,?,?,?,0,'event')",
            (
                record_id,
                event.turbine_id,
                event.site_id,
                event.timestamp,
                "scada_1s",
                text,
                json.dumps(metrics, sort_keys=True),
                event.event_id,
            ),
        )
        self._conn.execute(
            "INSERT INTO memory_fts(rowid, text) VALUES (last_insert_rowid(), ?)",
            (text,),
        )
        self._conn.commit()
        return record_id

    def write_record(self, record: MemoryRecord) -> str:
        """Persist a generic MemoryRecord (diagnostic / checkpoint / event)."""
        self._conn.execute(
            "INSERT OR REPLACE INTO memory (record_id, turbine_id, site_id, ts, "
            "modality, text, metrics_json, event_id, synced, kind) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                record.record_id,
                record.turbine_id,
                record.site_id,
                record.timestamp,
                record.modality,
                record.text,
                record.metrics_json,
                json.loads(record.metrics_json).get("event_id"),
                int(record.synced),
                record.kind,
            ),
        )
        self._conn.execute(
            "INSERT OR REPLACE INTO memory_fts(rowid, text) VALUES "
            "((SELECT rowid FROM memory WHERE record_id=?), ?)",
            (record.record_id, record.text),
        )
        self._conn.commit()
        return record.record_id

    def get_unsynced(self, limit: int = 100) -> List[MemoryRecord]:
        rows = self._conn.execute(
            "SELECT * FROM memory WHERE synced=0 ORDER BY rowid ASC LIMIT ?",
            (limit,),
        ).fetchall()
        return [self._row_to_record(r) for r in rows]

    def mark_synced(self, record_ids: List[str]) -> int:
        if not record_ids:
            return 0
        placeholders = ",".join("?" * len(record_ids))
        cur = self._conn.execute(
            f"UPDATE memory SET synced=1 WHERE record_id IN ({placeholders})",
            tuple(record_ids),
        )
        self._conn.commit()
        return cur.rowcount

    def unsynced_count(self) -> int:
        row = self._conn.execute(
            "SELECT COUNT(*) AS c FROM memory WHERE synced=0"
        ).fetchone()
        return int(row["c"])

    # -- recall -----------------------------------------------------------
    def recall(self, turbine_id: Optional[str] = None, query: Optional[str] = None,
               limit: int = 50) -> List[MemoryRecord]:
        """Full-text recall of stored memory, newest first, optionally FTS-filtered."""
        if query:
            # Quote the query so hyphens / punctuation are treated as a phrase
            # rather than FTS5 operators (e.g. "-" would mean NOT).
            safe = '"' + query.replace('"', '""') + '"'
            fts = self._conn.execute(
                "SELECT rowid FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rowid DESC LIMIT ?",
                (safe, limit * 4),
            ).fetchall()
            ids = [r["rowid"] for r in fts]
            if not ids:
                return []
            ph = ",".join("?" * len(ids))
            sql = f"SELECT * FROM memory WHERE rowid IN ({ph})"
            args: list = list(ids)
            if turbine_id:
                sql += " AND turbine_id=?"
                args.append(turbine_id)
            sql += " ORDER BY rowid DESC LIMIT ?"
            args.append(limit)
            rows = self._conn.execute(sql, tuple(args)).fetchall()
            return [self._row_to_record(r) for r in rows]

        sql = "SELECT * FROM memory"
        args: list = []
        if turbine_id:
            sql += " WHERE turbine_id=?"
            args.append(turbine_id)
        sql += " ORDER BY rowid DESC LIMIT ?"
        args.append(limit)
        rows = self._conn.execute(sql, tuple(args)).fetchall()
        return [self._row_to_record(r) for r in rows]

    # -- convenience ------------------------------------------------------
    def checkpoint(self, turbine_id: str, site_id: str, state_json: str,
                   timestamp: float = 0.0) -> str:
        rec = MemoryRecord(
            record_id=f"chk_{turbine_id}_{int(timestamp * 1000)}",
            turbine_id=turbine_id,
            site_id=site_id,
            timestamp=timestamp,
            modality="skill",
            text=f"checkpoint {turbine_id}: {state_json[:120]}",
            metrics_json=state_json,
            synced=False,
            kind="checkpoint",
        )
        return self.write_record(rec)

    def close(self) -> None:
        self._conn.close()

    # -- internals --------------------------------------------------------
    def _summarise(self, turbine_id: str, metrics: dict) -> str:
        parts = [f"{k}={v:.2f}" for k, v in metrics.items() if k != "event_id"]
        return f"{turbine_id} " + " ".join(parts)

    def _row_to_record(self, row: sqlite3.Row) -> MemoryRecord:
        return MemoryRecord(
            record_id=row["record_id"],
            turbine_id=row["turbine_id"],
            site_id=row["site_id"],
            timestamp=row["ts"],
            modality=row["modality"],  # type: ignore[arg-type]
            text=row["text"],
            metrics_json=row["metrics_json"],
            synced=bool(row["synced"]),
            kind=row["kind"],
        )
