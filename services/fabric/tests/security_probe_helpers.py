"""Runtime-only synthetic credentials for redaction and risk-detector tests.

Values are freshly generated when a test needs one; no credential-shaped probe is
persisted in source or test fixtures. These are local strings only and are never sent
outside the test process.
"""

from __future__ import annotations

import base64
import secrets


def _hex(size: int = 16) -> str:
    return secrets.token_hex(size)


def openai_key() -> str:
    return "-".join(("sk", "proj", _hex()))


def anthropic_key() -> str:
    return "-".join(("sk", "ant", "api03", _hex()))


def github_token() -> str:
    return "".join(("gh", "p", "_", _hex()))


def aws_access_key_id() -> str:
    return "".join(("AK", "IA", _hex(8).upper()))


def google_api_key() -> str:
    suffix = base64.urlsafe_b64encode(secrets.token_bytes(24)).decode("ascii").rstrip("=")
    return "".join(("AI", "za", suffix))


def slack_token() -> str:
    return "".join(("xo", "xb")) + "-" + _hex(8) + "-" + _hex(6)


def stripe_key() -> str:
    return "_".join(("sk", "live", _hex(10)))


def private_key_block() -> str:
    boundary = "-" * 5
    label = " ".join(("RSA", "PRIVATE", "KEY"))
    payload = base64.b64encode(secrets.token_bytes(48)).decode("ascii")
    return f"{boundary}BEGIN {label}{boundary}\n{payload}\n{boundary}END {label}{boundary}"


def jwt_token() -> str:
    import json

    def segment(value: bytes) -> str:
        return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")

    header = json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("ascii")
    payload = json.dumps({"sub": _hex(12)}, separators=(",", ":")).encode("ascii")
    return ".".join((segment(header), segment(payload), segment(secrets.token_bytes(32))))


def bearer_header() -> str:
    return "authorization: bearer " + _hex(16)


def password_assignment() -> str:
    return "password: " + _hex(16)


def aws_env_secret() -> str:
    variable = "_".join(("AWS", "SECRET", "ACCESS", "KEY"))
    return f"{variable}={_hex(24)}"


def azure_account_key() -> str:
    return "AccountKey=" + base64.b64encode(secrets.token_bytes(32)).decode("ascii")


def npm_token() -> str:
    return "".join(("npm", "_", _hex(18)))


def connection_string() -> str:
    return "postgres://" + _hex(8) + ":" + _hex(16) + "@db.internal:5432/app"


def url_basic_auth() -> str:
    return "https://" + _hex(8) + ":" + _hex(16) + "@internal.example/api"
