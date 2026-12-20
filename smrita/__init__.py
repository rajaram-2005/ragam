"""Smrita — Memory & Recall layer.

Append-only, serverless persistence for everything Klyvaron decides:
anomaly events, threshold shifts, and periodic state snapshots. Backed by SQLite
in WAL mode (no external DB server, safe for edge / offline-first deployment).

Use ``open_store(path)`` to get a ``Store``; it is safe to share across threads.
"""

from .store import Store, open_store

__all__ = ["Store", "open_store"]
