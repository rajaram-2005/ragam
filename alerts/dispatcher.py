"""Alert dispatcher — routes high-severity Klyvaron events to connectors.

Wires three capabilities together:
  * **One-click connectors** — any registered ``Connector`` (Slack/Telegram/
    email/SCADA/webhook) receives the alert payload.
  * **Live de-duplication** — an ``IncidentConsolidator`` collapses rapid repeats
    so only *open* / *close* notifications fire (no alert fatigue).
  * **Shadow suppression** — events flagged ``shadow=True`` (dry-run mode) never
    leave the box; they are logged but not dispatched.

Sends run on a thread pool so a slow SMTP/HTTP endpoint can never stall
ingestion. A broken connector is logged and skipped; it never raises.
"""

from __future__ import annotations

import os
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Iterable, Optional

from .connectors import Connector, build_alert_payload
from .incidents import IncidentConsolidator, incident_key

__all__ = ["Dispatcher", "get_dispatcher", "SEVERITY_RANK"]

SEVERITY_RANK = {"ok": 0, "info": 1, "warning": 2, "critical": 3}


def _rank(sev: Optional[str]) -> int:
    return SEVERITY_RANK.get(str(sev or "ok").lower(), 0)


class Dispatcher:
    def __init__(
        self,
        store=None,
        min_severity: str = "warning",
        shadow_suppress: bool = True,
        max_workers: int = 4,
        alert_on: str = "open",   # "open" | "open_and_close" | "all"
    ):
        self.store = store
        self.min_severity = min_severity
        self.shadow_suppress = shadow_suppress
        self.alert_on = alert_on
        self.connectors: list[Connector] = []
        self.consolidator = IncidentConsolidator(store=store)
        self._exec = ThreadPoolExecutor(max_workers=max_workers)

    # -- configuration ------------------------------------------------------
    def add(self, connector: Connector) -> "Dispatcher":
        self.connectors.append(connector)
        return self

    def add_many(self, connectors: Iterable[Connector]) -> "Dispatcher":
        for c in connectors:
            self.add(c)
        return self

    def register(self, connector: Connector) -> "Dispatcher":
        return self.add(connector)

    # -- core ---------------------------------------------------------------
    def dispatch(self, event: dict) -> dict:
        """Decide whether ``event`` becomes an alert and deliver it.

        Returns a small report: whether it was dispatched, the incident id, and
        the per-connector send statuses. Never raises.
        """
        result = {"dispatched": False, "incident_id": None,
                  "action": "none", "connector_status": []}

        if self.shadow_suppress and event.get("shadow"):
            if self.store is not None:
                try:
                    self.store.log_alert(
                        ts=event.get("ts"), iso=event.get("iso"),
                        channel=event.get("channel"), tenant=event.get("tenant"),
                        asset=event.get("asset"), severity=event.get("severity"),
                        connector="(shadow)", status="suppressed",
                        detail="shadow mode — not dispatched")
                except Exception:
                    pass
            return result

        if _rank(event.get("severity")) < _rank(self.min_severity):
            return result

        cons = self.consolidator.consider(event)
        result["incident_id"] = cons["incident_id"]
        result["action"] = cons["action"]

        if cons["action"] == "none":
            return result
        # Only fire on incident open (and, optionally, close) to avoid fatigue.
        if cons["action"] == "update" and self.alert_on != "all":
            return result

        result["dispatched"] = True
        payload = build_alert_payload(event, incident_id=cons["incident_id"])
        for c in self.connectors:
            self._exec.submit(self._send, c, payload)
        if self.store is not None:
            for c in self.connectors:
                try:
                    self.store.log_alert(
                        ts=event.get("ts"), iso=event.get("iso"),
                        channel=event.get("channel"), tenant=event.get("tenant"),
                        asset=event.get("asset"), severity=event.get("severity"),
                        connector=c.name, status="queued")
                except Exception:
                    pass
        return result

    def _send(self, connector: Connector, payload: dict) -> None:
        try:
            status, detail = connector.send(payload)
        except Exception as e:  # defensive: connectors promise not to raise
            status, detail = "failed", str(e)[:200]
        if self.store is not None:
            try:
                self.store.log_alert(
                    ts=payload.get("ts"), iso=payload.get("iso"),
                    channel=payload.get("channel"), tenant=payload.get("tenant"),
                    asset=payload.get("asset"), severity=payload.get("severity"),
                    connector=connector.name, status=status, detail=detail)
            except Exception:
                pass

    def tick(self, now: Optional[float] = None) -> list[int]:
        return self.consolidator.tick(now if now is not None else time.time())

    def close(self) -> None:
        try:
            self.consolidator.flush(time.time())
        except Exception:
            pass
        self._exec.shutdown(wait=False)


# -- process-wide singleton ------------------------------------------------
_dispatcher: Optional[Dispatcher] = None


def get_dispatcher() -> Dispatcher:
    """Lazily build the shared dispatcher (connectors auto-loaded from env/file)."""
    global _dispatcher
    if _dispatcher is None:
        _dispatcher = Dispatcher(shadow_suppress=True)
        _load_connectors_from_env(_dispatcher)
    return _dispatcher


def _load_connectors_from_env(disp: Dispatcher) -> None:
    """One-click connectors via env (machine-deployable, no code changes).

    KLYVARON_CONNECTORS is a ``;``-separated list of JSON objects, e.g.:
      export KLYVARON_CONNECTORS='[{"type":"slack","webhook_url":"https://..."}]'
    A mounted ``/data/connectors.json`` (same shape) is also honoured. This is
    how an operator wires Telegram/Slack/SCADA without touching core code.
    """
    raw = os.environ.get("KLYVARON_CONNECTORS", "")
    try:
        import json as _json

        specs = []
        if raw.strip():
            specs = _json.loads(raw)
        path = os.environ.get("KLYVARON_CONNECTORS_FILE",
                              os.path.join(os.environ.get("DATA_DIR", "/data"),
                                           "connectors.json"))
        if os.path.exists(path):
            with open(path) as fh:
                specs = _json.load(fh)
        for spec in specs:
            c = _build_connector(spec)
            if c:
                disp.add(c)
    except Exception:
        pass


def _build_connector(spec: dict) -> Optional[Connector]:
    from .connectors import (
        WebhookConnector, SlackConnector, TelegramConnector,
        EmailConnector, ScadaConnector,
    )

    t = (spec.get("type") or "").lower()
    name = spec.get("name", t)
    try:
        if t == "webhook":
            return WebhookConnector(spec["url"], name=name,
                                    headers=spec.get("headers"))
        if t == "scada":
            return ScadaConnector(spec["url"], name=name,
                                  headers=spec.get("headers"))
        if t == "slack":
            return SlackConnector(spec["webhook_url"], name=name)
        if t == "telegram":
            return TelegramConnector(spec["token"], spec["chat_id"], name=name)
        if t == "email":
            return EmailConnector(
                spec["smtp_host"], spec["smtp_port"], spec["to"], spec["from"],
                user=spec.get("user"), password=spec.get("password"),
                use_tls=spec.get("use_tls", True), name=name)
    except Exception:
        return None
    return None
