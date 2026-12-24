"""Live alert de-duplication via incident consolidation.

Rapid-fire repeated threshold breaches (a stuck sensor, a sustained fault) would
otherwise spam operators. The ``IncidentConsolidator`` groups consecutive
anomalies per logical key into a single *incident* with a timeline, so the alert
layer fires once on open and optionally once on close — eliminating alert
fatigue while preserving a full audit trail.
"""

from __future__ import annotations

from typing import Optional

__all__ = ["IncidentConsolidator", "incident_key"]


def incident_key(event: dict) -> str:
    """Logical identity a single incident is grouped under."""
    return "::".join([
        str(event.get("tenant") or "_"),
        str(event.get("asset") or "_"),
        str(event.get("channel") or "_"),
        str(event.get("regime") or "default"),
    ])


class IncidentConsolidator:
    def __init__(self, window_seconds: float = 300.0, store=None):
        # key -> {id, last_ts, severity}
        self.window = float(window_seconds)
        self.store = store
        self._open: dict[str, dict] = {}

    def consider(self, event: dict) -> dict:
        """Fold an event into the incident state.

        Returns ``{"incident_id", "action"}`` where ``action`` is one of
        ``open`` (brand-new incident), ``update`` (same incident continuing), or
        ``none`` (non-anomaly / ignored).
        """
        if not event.get("is_anomaly"):
            return {"incident_id": None, "action": "none"}

        key = incident_key(event)
        now = float(event.get("ts") or 0.0)
        existing = self._open.get(key)

        if existing is None or (now - existing["last_ts"]) > self.window:
            # New incident (or the previous one already lapsed).
            if existing is not None:
                self._close(key, now)
            inc_id = self._open_new(key, event, now)
            self._open[key] = {"id": inc_id, "last_ts": now,
                               "severity": event.get("severity")}
            return {"incident_id": inc_id, "action": "open"}

        # Continuing incident.
        inc_id = existing["id"]
        existing["last_ts"] = now
        if self.store is not None:
            try:
                self.store.update_incident(inc_id, event)
            except Exception:
                pass
        return {"incident_id": inc_id, "action": "update"}

    def _open_new(self, key: str, event: dict, now: float) -> Optional[int]:
        event["incident_id"] = None
        if self.store is not None:
            try:
                inc_id = self.store.open_incident(key, event)
                event["incident_id"] = inc_id
                return inc_id
            except Exception:
                return None
        return None

    def _close(self, key: str, now: float) -> None:
        rec = self._open.pop(key, None)
        if rec is None or self.store is None:
            return
        try:
            self.store.close_incident(rec["id"], now)
        except Exception:
            pass

    def tick(self, now: float) -> list[int]:
        """Close any incident quiet longer than the window. Call periodically."""
        closed = []
        for key, rec in list(self._open.items()):
            if (now - rec["last_ts"]) > self.window:
                self._close(key, now)
                closed.append(rec["id"])
        return closed

    def flush(self, now: float) -> list[int]:
        """Close every open incident and return the ids that were closed."""
        closed: list[int] = []
        for key in list(self._open.keys()):
            # Capture the id *before* closing: _close() pops the key, so reading
            # it back afterwards always yielded None and this returned [].
            rec = self._open.get(key)
            inc_id = rec.get("id") if rec else None
            self._close(key, now)
            if inc_id is not None:
                closed.append(inc_id)
        return closed
