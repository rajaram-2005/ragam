"""Alerts — connectors, live de-duplication, and dispatch.

Routes high-severity Klyvaron events to Slack / Telegram / email / SCADA /
generic webhooks with zero core-code changes, while collapsing rapid-fire
repeats into a single incident timeline (no alert fatigue) and suppressing
events seen in shadow / dry-run mode.
"""

from .connectors import (
    Connector,
    WebhookConnector,
    SlackConnector,
    TelegramConnector,
    EmailConnector,
    ScadaConnector,
    build_alert_payload,
)
from .incidents import IncidentConsolidator, incident_key
from .dispatcher import Dispatcher, get_dispatcher, SEVERITY_RANK

__all__ = [
    "Connector",
    "WebhookConnector",
    "SlackConnector",
    "TelegramConnector",
    "EmailConnector",
    "ScadaConnector",
    "build_alert_payload",
    "IncidentConsolidator",
    "incident_key",
    "Dispatcher",
    "get_dispatcher",
    "SEVERITY_RANK",
]
