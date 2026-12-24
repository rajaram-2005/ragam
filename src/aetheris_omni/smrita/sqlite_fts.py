"""Smrita — local-first memory store for the wind-turbine edge package.

Distinct from (and complementary to) the repository's root :mod:`smrita` event
log, which is an append-only anomaly/incident store for the live alerting
pipeline. This store answers a different question: *what has this turbine seen,
and what still needs uploading?* It is the **offline-first outbox**.

Guarantees
----------
* **Local-first** — every write commits to SQLite before anything touches the
  network, so the edge works with no connectivity at all.
* **Outbox** — records are written ``synced = 0``; the sync bridge flips them to
  ``1`` only once a transport has accepted them.
* **Idempotent** — event rows are unique per ``(turbine_id, event_id)``.
* **Thread-safe** — a connection per thread under WAL, matching the root
  :class:`smrita.Store`. Edge gateways are threaded; the previous single-connection
  design raised ``sqlite3.ProgrammingError`` under concurrent writes.
* **FTS-correct** — the full-text index is kept in step with the table by
  deleting the old entry before inserting a new one, so replacing a record can
  no longer leave orphan terms behind.
"""

from __future__ import annotations

import json
import os
import sqlite3
import threading
from typing import Dict, List, Optional

from ..contracts import MemoryRecord, TurbineEvent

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
    """SQLite-backed, FTS5-indexed, offline-first memory + outbox (thread-safe)."""

    def __init__(self, path: str = ":memory:") -> None:
        self.path = path
        self._is_memory = path == ":memory:"
        parent = os.path.dirname(os.path.abspath(path)) if not self._is_memory else ""
        if parent:
            os.makedirs(parent, exist_ok=True)
        self._local = threading.local()
        # ":memory:" is per-connection, so a shared in-memory DB needs one
        # connection guarded by a lock; a file DB gets a connection per thread.
        self._shared_conn: Optional[sqlite3.Connection] = None
        self._shared_lock = threading.RLock() if self._is_memory else None
        conn = self._conn()
        conn.executescript(_SCHEMA)
        conn.commit()

    # -- connection management --------------------------------------------
    def _new_conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(
            self.path,
            timeout=30,
            check_same_thread=False,
            isolation_level=None,  # autocommit; we manage transactions explicitly
        )
        if not self._is_memory:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA busy_timeout=30000")
        conn.row_factory = sqlite3.Row
        return conn

    def _conn(self) -> sqlite3.Connection:
        if self._is_memory:
            if self._shared_conn is None:
                self._shared_conn = self._new_conn()
            return self._shared_conn
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = self._new_conn()
            self._local.conn = conn
        return conn

    def _execute(self, sql: str, params: tuple = ()):
        """Serialised write helper (in-memory DBs share one connection)."""
        if self._shared_lock is not None:
            with self._shared_lock:
                return self._conn().execute(sql, params)
        return self._conn().execute(sql, params)

    # -- public Protocol methods ------------------------------------------
    def write_event(self, event: TurbineEvent) -> str:
        """Persist a telemetry event locally (``synced=0`` outbox row).

        Idempotent per ``(turbine_id, event_id)``: re-ingesting the same event
        returns the original record id instead of duplicating the outbox.
        """
        existing = self._execute(
            "SELECT record_id FROM memory WHERE turbine_id=? AND event_id=? AND kind='event' LIMIT 1",
            (event.turbine_id, event.event_id),
        ).fetchone()
        if existing is not None:
            return existing["record_id"]

        metrics = dict(event.metrics)
        text = self._summarise(event.turbine_id, metrics)
        record_id = f"rec_{event.event_id}"
        cur = self._execute(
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
        self._index(cur.lastrowid, text)
        return record_id

    def write_record(self, record: MemoryRecord) -> str:
        """Persist a generic MemoryRecord (diagnostic / checkpoint / event)."""
        row = self._execute(
            "SELECT rowid FROM memory WHERE record_id=?", (record.record_id,)
        ).fetchone()
        event_id = self._safe_event_id(record.metrics_json)
        if row is not None:
            # Replace in place so rowid (and therefore the FTS key) is stable,
            # and drop the old term first so the index cannot go stale.
            self._deindex(row["rowid"])
            self._execute(
                "UPDATE memory SET turbine_id=?, site_id=?, ts=?, modality=?, text=?, "
                "metrics_json=?, event_id=?, synced=?, kind=? WHERE rowid=?",
                (
                    record.turbine_id,
                    record.site_id,
                    record.timestamp,
                    record.modality,
                    record.text,
                    record.metrics_json,
                    event_id,
                    int(record.synced),
                    record.kind,
                    row["rowid"],
                ),
            )
            self._index(row["rowid"], record.text)
            return record.record_id

        cur = self._execute(
            "INSERT INTO memory (record_id, turbine_id, site_id, ts, modality, "
            "text, metrics_json, event_id, synced, kind) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                record.record_id,
                record.turbine_id,
                record.site_id,
                record.timestamp,
                record.modality,
                record.text,
                record.metrics_json,
                event_id,
                int(record.synced),
                record.kind,
            ),
        )
        self._index(cur.lastrowid, record.text)
        return record.record_id

    def get_unsynced(self, limit: int = 100) -> List[MemoryRecord]:
        rows = self._execute(
            "SELECT * FROM memory WHERE synced=0 ORDER BY rowid ASC LIMIT ?",
            (int(limit),),
        ).fetchall()
        return [self._row_to_record(r) for r in rows]

    def mark_synced(self, record_ids: List[str]) -> int:
        if not record_ids:
            return 0
        placeholders = ",".join("?" * len(record_ids))
        cur = self._execute(
            f"UPDATE memory SET synced=1 WHERE record_id IN ({placeholders})",
            tuple(record_ids),
        )
        return cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0

    def unsynced_count(self) -> int:
        row = self._execute("SELECT COUNT(*) AS c FROM memory WHERE synced=0").fetchone()
        return int(row["c"])

    # -- recall -----------------------------------------------------------
    def recall(
        self,
        turbine_id: Optional[str] = None,
        query: Optional[str] = None,
        limit: int = 50,
        kind: Optional[str] = None,
    ) -> List[MemoryRecord]:
        """Full-text recall of stored memory, newest first, optionally filtered."""
        clauses: List[str] = []
        args: list = []
        if query:
            # Quote the query so hyphens / punctuation are treated as a phrase
            # rather than FTS5 operators (e.g. "-" would otherwise mean NOT).
            safe = '"' + query.replace('"', '""') + '"'
            fts = self._execute(
                "SELECT rowid FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rowid DESC LIMIT ?",
                (safe, int(limit) * 4),
            ).fetchall()
            ids = [r["rowid"] for r in fts]
            if not ids:
                return []
            clauses.append("rowid IN (" + ",".join("?" * len(ids)) + ")")
            args.extend(ids)
        if turbine_id:
            clauses.append("turbine_id=?")
            args.append(turbine_id)
        if kind:
            clauses.append("kind=?")
            args.append(kind)
        sql = "SELECT * FROM memory"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY rowid DESC LIMIT ?"
        args.append(int(limit))
        rows = self._execute(sql, tuple(args)).fetchall()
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

    def counts(self) -> Dict[str, int]:
        """Row counts by kind — used by dashboards and the test suite."""
        rows = self._execute("SELECT kind, COUNT(*) AS c FROM memory GROUP BY kind").fetchall()
        out = {r["kind"]: int(r["c"]) for r in rows}
        out["unsynced"] = self.unsynced_count()
        out["total"] = sum(v for k, v in out.items() if k != "unsynced")
        return out

    # -- retention ----------------------------------------------------------
    def prune(
        self,
        *,
        keep_last: Optional[int] = None,
        older_than: Optional[float] = None,
        synced_only: bool = True,
        kinds: Optional[tuple] = None,
    ) -> int:
        """Reclaim space on a long-running edge device. Returns rows deleted.

        An offline-first store that can never reclaim space will eventually fill
        the controller's storage and take the turbine down, so retention is part
        of the contract, not an optional extra.

        **Safety rule:** with ``synced_only=True`` (the default) this never deletes
        a record that has not yet been uploaded — dropping unsent telemetry would
        defeat the entire store-and-forward guarantee. Pass ``synced_only=False``
        only when you have deliberately decided to lose queued data.

        Parameters
        ----------
        keep_last   keep at most this many newest rows *per turbine*; older ones
                    are removed. ``None`` (default) means no count-based cut.
        older_than  delete rows whose ``ts`` is strictly below this timestamp.
        kinds       restrict the prune to these record kinds (e.g. ``("event",)``).
                    ``None`` means every kind.
        """
        clauses: List[str] = []
        args: list = []
        if synced_only:
            clauses.append("synced=1")
        if older_than is not None:
            clauses.append("ts < ?")
            args.append(float(older_than))
        if kinds:
            clauses.append("kind IN (" + ",".join("?" * len(kinds)) + ")")
            args.extend(kinds)
        where = (" WHERE " + " AND ".join(clauses)) if clauses else ""

        doomed: List[int] = []
        if keep_last is not None:
            # Rank within each turbine and cut everything past the newest N.
            turbines = [
                r["turbine_id"]
                for r in self._execute("SELECT DISTINCT turbine_id FROM memory").fetchall()
            ]
            for tid in turbines:
                rows = self._execute(
                    "SELECT rowid FROM memory WHERE turbine_id=? AND "
                    + (" AND ".join(clauses) if clauses else "1=1")
                    + " ORDER BY rowid DESC LIMIT -1 OFFSET ?",
                    tuple([tid] + args + [int(keep_last)]),
                ).fetchall()
                doomed.extend(int(r["rowid"]) for r in rows)
        elif where:
            rows = self._execute(f"SELECT rowid FROM memory{where}", tuple(args)).fetchall()
            doomed = [int(r["rowid"]) for r in rows]

        if not doomed:
            return 0
        # Keep the FTS index in step with the table for every deleted row.
        for rowid in doomed:
            self._deindex(rowid)
        placeholders = ",".join("?" * len(doomed))
        self._execute(f"DELETE FROM memory WHERE rowid IN ({placeholders})", tuple(doomed))
        return len(doomed)

    def close(self) -> None:
        if self._shared_conn is not None:
            self._shared_conn.close()
            self._shared_conn = None
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            conn.close()
            self._local.conn = None

    # -- FTS internals -----------------------------------------------------
    def _index(self, rowid: int, text: str) -> None:
        self._execute("INSERT INTO memory_fts(rowid, text) VALUES (?, ?)", (rowid, text))

    def _deindex(self, rowid: int) -> None:
        # contentless FTS5 tables need the original text to delete; since we
        # index the current row's text we can delete by rowid + stored text.
        row = self._execute("SELECT text FROM memory WHERE rowid=?", (rowid,)).fetchone()
        if row is not None:
            self._execute(
                "INSERT INTO memory_fts(memory_fts, rowid, text) VALUES ('delete', ?, ?)",
                (rowid, row["text"]),
            )

    # -- internals ---------------------------------------------------------
    @staticmethod
    def _summarise(turbine_id: str, metrics: dict) -> str:
        parts = [f"{k}={v:.2f}" for k, v in sorted(metrics.items())]
        return f"{turbine_id} " + " ".join(parts)

    @staticmethod
    def _safe_event_id(metrics_json: str) -> Optional[str]:
        try:
            return json.loads(metrics_json).get("event_id")
        except (ValueError, TypeError, AttributeError):
            return None

    @staticmethod
    def _row_to_record(row: sqlite3.Row) -> MemoryRecord:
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
