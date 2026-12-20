"""Append-only SQLite (WAL) store for anomaly events, drift shifts and snapshots.

Design notes:
  * WAL mode + NORMAL sync gives crash-safe, concurrent reads with no server.
  * The schema is strictly *append-only* — there is no UPDATE/DELETE path. Memory
    only grows; "forgetting" is done by retention queries, never mutation.
  * Every row carries a ``recall_text`` column (the human explanation + drift
    reason) so ``recall_by_reason`` can answer "show me everything where the model
    adapted because of a CUSUM breach".
"""

from __future__ import annotations

import os
import sqlite3
import threading
from contextlib import contextmanager
from typing import Iterable, Optional

__all__ = ["Store", "open_store"]

_SCHEMA = """
CREATE TABLE IF NOT EXISTS events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ts            REAL    NOT NULL,
    iso           TEXT    NOT NULL,
    channel       TEXT    NOT NULL,
    value         REAL,
    forecast      REAL,
    residual      REAL,
    sigma         REAL,
    threshold     REAL,
    cusum_pos     REAL,
    cusum_neg     REAL,
    drift_detected INTEGER NOT NULL DEFAULT 0,
    is_anomaly    INTEGER NOT NULL DEFAULT 0,
    score         REAL,
    severity      TEXT,
    recall_text   TEXT    NOT NULL,
    payload       TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_channel ON events(channel);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_anom ON events(is_anomaly, ts);

CREATE TABLE IF NOT EXISTS threshold_shifts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          REAL    NOT NULL,
    iso         TEXT    NOT NULL,
    channel     TEXT    NOT NULL,
    reason      TEXT    NOT NULL,
    base_before REAL,
    base_after  REAL,
    sigma_before REAL,
    sigma_after  REAL
);
CREATE INDEX IF NOT EXISTS idx_shifts_channel ON threshold_shifts(channel);

CREATE TABLE IF NOT EXISTS snapshots (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        REAL    NOT NULL,
    iso       TEXT    NOT NULL,
    channel   TEXT    NOT NULL,
    state_json TEXT   NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snap_channel ON snapshots(channel);
"""


class Store:
    def __init__(self, path: str):
        self.path = path
        parent = os.path.dirname(os.path.abspath(path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        self._local = threading.local()
        # Bootstrap the schema on the main connection once.
        conn = self._connect()
        conn.executescript(_SCHEMA)
        conn.commit()
        conn.close()

    # -- connection management (one per thread, all WAL-sharing) --------------
    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path, timeout=30, check_same_thread=False)
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA busy_timeout=30000")
        conn.row_factory = sqlite3.Row
        return conn

    @contextmanager
    def _conn(self):
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = self._connect()
            self._local.conn = conn
        try:
            yield conn
        finally:
            pass

    # -- writes (append-only) ------------------------------------------------
    def log_event(self, event: dict) -> int:
        recall = event.get("explanation") or event.get("drift_reason") or ""
        payload = _json_dumps(
            {
                k: event[k]
                for k in (
                    "value",
                    "forecast",
                    "residual",
                    "threshold",
                    "cusum_pos",
                    "cusum_neg",
                    "prediction_next",
                )
                if k in event
            }
        )
        with self._conn() as conn:
            cur = conn.execute(
                """
                INSERT INTO events
                (ts, iso, channel, value, forecast, residual, sigma, threshold,
                 cusum_pos, cusum_neg, drift_detected, is_anomaly, score, severity,
                 recall_text, payload)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    event.get("ts"),
                    event.get("iso"),
                    event.get("channel"),
                    event.get("value"),
                    event.get("forecast"),
                    event.get("residual"),
                    event.get("sigma"),
                    event.get("threshold"),
                    event.get("cusum_pos"),
                    event.get("cusum_neg"),
                    1 if event.get("drift_detected") else 0,
                    1 if event.get("is_anomaly") else 0,
                    event.get("score"),
                    event.get("severity"),
                    recall,
                    payload,
                ),
            )
            conn.commit()
            return cur.lastrowid

    def log_threshold_shift(self, event: dict) -> Optional[int]:
        if not event.get("drift_detected"):
            return None
        with self._conn() as conn:
            cur = conn.execute(
                """
                INSERT INTO threshold_shifts
                (ts, iso, channel, reason, base_before, base_after,
                 sigma_before, sigma_after)
                VALUES (?,?,?,?,?,?,?,?)
                """,
                (
                    event.get("ts"),
                    event.get("iso"),
                    event.get("channel"),
                    event.get("drift_reason") or "",
                    event.get("base_before"),
                    event.get("base_after"),
                    event.get("sigma"),
                    event.get("sigma"),
                ),
            )
            conn.commit()
            return cur.lastrowid

    def save_snapshot(self, channel: str, ts: float, iso: str, state: dict) -> int:
        with self._conn() as conn:
            cur = conn.execute(
                "INSERT INTO snapshots (ts, iso, channel, state_json) VALUES (?,?,?,?)",
                (ts, iso, channel, _json_dumps(state)),
            )
            conn.commit()
            return cur.lastrowid

    # -- reads (queryable recall) -------------------------------------------
    def recall(
        self,
        *,
        channel: Optional[str] = None,
        since: Optional[float] = None,
        anomaly_only: bool = False,
        limit: int = 50,
    ) -> list[dict]:
        sql = "SELECT * FROM events WHERE 1=1"
        args: list = []
        if channel is not None:
            sql += " AND channel=?"
            args.append(channel)
        if since is not None:
            sql += " AND ts>=?"
            args.append(since)
        if anomaly_only:
            sql += " AND is_anomaly=1"
        sql += " ORDER BY ts DESC LIMIT ?"
        args.append(int(limit))
        with self._conn() as conn:
            return [dict(r) for r in conn.execute(sql, args)]

    def recall_by_reason(self, substring: str, *, limit: int = 50) -> list[dict]:
        with self._conn() as conn:
            return [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM events WHERE recall_text LIKE ? ORDER BY ts DESC LIMIT ?",
                    (f"%{substring}%", int(limit)),
                )
            ]

    def threshold_shifts(self, *, channel: Optional[str] = None, limit: int = 50) -> list[dict]:
        sql = "SELECT * FROM threshold_shifts WHERE 1=1"
        args: list = []
        if channel is not None:
            sql += " AND channel=?"
            args.append(channel)
        sql += " ORDER BY ts DESC LIMIT ?"
        args.append(int(limit))
        with self._conn() as conn:
            return [dict(r) for r in conn.execute(sql, args)]

    def snapshots(self, channel: str, *, limit: int = 10) -> list[dict]:
        with self._conn() as conn:
            return [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM snapshots WHERE channel=? ORDER BY ts DESC LIMIT ?",
                    (channel, int(limit)),
                )
            ]

    def stats(self) -> dict:
        with self._conn() as conn:
            ev = conn.execute("SELECT COUNT(*) c, SUM(is_anomaly) a FROM events").fetchone()
            sh = conn.execute("SELECT COUNT(*) c FROM threshold_shifts").fetchone()
            return {
                "events": ev["c"],
                "anomalies": ev["a"] or 0,
                "threshold_shifts": sh["c"],
            }

    def close(self):
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            conn.close()
            self._local.conn = None


def _json_dumps(obj) -> str:
    import json

    return json.dumps(obj, default=str)


def open_store(path: str) -> Store:
    return Store(path)
