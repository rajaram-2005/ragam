"""One-click alert connectors (stdlib only — no extra dependencies).

Each connector turns a normalised alert payload into an outbound message:
  * ``WebhookConnector`` — generic JSON POST (any HTTP endpoint).
  * ``SlackConnector``    — Slack incoming webhook.
  * ``TelegramConnector`` — Telegram Bot API ``sendMessage``.
  * ``EmailConnector``    — SMTP (TLS) email.
  * ``ScadaConnector``    — generic JSON POST to a plant SCADA endpoint.

Connectors never raise: ``send`` returns ``(status, detail)`` so a single broken
integration can never take down ingestion.
"""

from __future__ import annotations

import json
import smtplib
import ssl
import urllib.error
import urllib.parse
import urllib.request
from email.message import EmailMessage
from typing import Optional

__all__ = [
    "Connector",
    "WebhookConnector",
    "SlackConnector",
    "TelegramConnector",
    "EmailConnector",
    "ScadaConnector",
    "build_alert_payload",
]


def build_alert_payload(event: dict, *, incident_id: Optional[int] = None) -> dict:
    """Compact, integration-friendly alert shape sent to every connector."""
    return {
        "kind": "klyvaron.alert",
        "incident_id": incident_id,
        "channel": event.get("channel"),
        "tenant": event.get("tenant"),
        "asset": event.get("asset"),
        "regime": event.get("regime"),
        "severity": event.get("severity"),
        "score": round(event.get("score", 0.0), 3),
        "value": event.get("value"),
        "forecast": event.get("forecast"),
        "threshold": event.get("threshold"),
        "ts": event.get("ts"),
        "iso": event.get("iso"),
        "explanation": event.get("explanation"),
    }


class Connector:
    kind = "base"

    def __init__(self, name: str):
        self.name = name

    def send(self, payload: dict) -> tuple[str, str]:
        raise NotImplementedError

    # -- helpers ------------------------------------------------------------
    @staticmethod
    def _http_post(url: str, body: dict, headers: Optional[dict] = None,
                   timeout: float = 5.0) -> tuple[str, str]:
        data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            url, data=data, method="POST",
            headers={"Content-Type": "application/json", **(headers or {})},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return "sent", f"HTTP {resp.status}"
        except urllib.error.HTTPError as e:
            return "failed", f"HTTP {e.code}"
        except Exception as e:  # network down, DNS, timeout, ...
            return "failed", str(e)[:200]

    @staticmethod
    def _http_get(url: str, timeout: float = 5.0) -> tuple[str, str]:
        try:
            with urllib.request.urlopen(url, timeout=timeout) as resp:
                return "sent", f"HTTP {resp.status}"
        except urllib.error.HTTPError as e:
            return "failed", f"HTTP {e.code}"
        except Exception as e:
            return "failed", str(e)[:200]


class WebhookConnector(Connector):
    kind = "webhook"

    def __init__(self, url: str, name: str = "webhook", headers: Optional[dict] = None):
        super().__init__(name)
        self.url = url
        self.headers = headers or {}

    def send(self, payload: dict) -> tuple[str, str]:
        return self._http_post(self.url, payload, headers=self.headers)


class SlackConnector(Connector):
    kind = "slack"

    def __init__(self, webhook_url: str, name: str = "slack"):
        super().__init__(name)
        self.webhook_url = webhook_url

    def send(self, payload: dict) -> tuple[str, str]:
        text = (
            f"[{payload['severity'].upper()}] {payload['channel']} "
            f"(score {payload['score']}): {payload.get('explanation','')}"
        )
        return self._http_post(self.webhook_url, {"text": text})


class TelegramConnector(Connector):
    kind = "telegram"

    def __init__(self, token: str, chat_id: str, name: str = "telegram"):
        super().__init__(name)
        self.token = token
        self.chat_id = chat_id

    def send(self, payload: dict) -> tuple[str, str]:
        text = (
            f"[{payload['severity'].upper()}] {payload['channel']} "
            f"(score {payload['score']})\n{payload.get('explanation','')}"
        )
        url = (
            f"https://api.telegram.org/bot{self.token}/sendMessage"
            f"?chat_id={self.chat_id}&text={urllib.parse.quote(text)}"
        )
        return self._http_get(url)


class EmailConnector(Connector):
    kind = "email"

    def __init__(self, smtp_host: str, smtp_port: int, to_addr: str,
                 from_addr: str, user: Optional[str] = None,
                 password: Optional[str] = None, use_tls: bool = True,
                 name: str = "email"):
        super().__init__(name)
        self.host = smtp_host
        self.port = int(smtp_port)
        self.to = to_addr
        self.frm = from_addr
        self.user = user
        self.password = password
        self.use_tls = use_tls

    def send(self, payload: dict) -> tuple[str, str]:
        msg = EmailMessage()
        msg["Subject"] = (
            f"Klyvaron {payload['severity'].upper()} — {payload['channel']}"
        )
        msg["From"] = self.frm
        msg["To"] = self.to
        msg.set_content(payload.get("explanation", "") or json.dumps(payload, indent=2))
        try:
            with smtplib.SMTP(self.host, self.port, timeout=10) as s:
                if self.use_tls:
                    s.starttls(context=ssl.create_default_context())
                if self.user and self.password:
                    s.login(self.user, self.password)
                s.send_message(msg)
            return "sent", "email queued"
        except Exception as e:
            return "failed", str(e)[:200]


class ScadaConnector(Connector):
    """Route high-severity events to a plant SCADA / historian endpoint."""

    kind = "scada"

    def __init__(self, url: str, name: str = "scada", headers: Optional[dict] = None,
                 timeout: float = 5.0):
        super().__init__(name)
        self.url = url
        self.headers = headers or {}
        self.timeout = timeout

    def send(self, payload: dict) -> tuple[str, str]:
        return self._http_post(self.url, payload, headers=self.headers,
                               timeout=self.timeout)
