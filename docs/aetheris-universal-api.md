# Aetheris Universal API

Aetheris API is the stable, versioned discovery facade for the existing Ragam/Aetheris provider system. It composes with the provider catalogue and wire registry; it does not create parallel adapters or imply live vendor qualification.

## Base path

`/api/aetheris/v1` (session-authenticated, read-only).

- `GET /status` — installation readiness.
- `GET /providers` — catalogue, provider status counts, adapter implementation and connection summaries.
- `GET /providers/{providerId}` — provider metadata.
- `GET /providers/{providerId}/wire` — implemented wire/credential contract.

The existing `/api/providers/{providerId}` connection and test routes remain authoritative for credential management and inference. Aetheris API never returns secrets.

## Status semantics

- `ready`: catalogue claims backed by the repository's readiness rules.
- `gateway_only`: a provider-specific adapter exists and has contract tests; live vendor qualification remains pending.
- `pending`: no implemented wire exists; requests are refused.
- `adapterImplemented` is a code-presence fact, not evidence of working credentials or vendor availability.
- `qualification` preserves live-verification state; no automatic model/provider fallback is performed.

## Authentication and security

All routes are behind the existing installation session authentication and provider-management throttling. The facade accepts GET only. Existing egress guard, HTTPS rules, DNS/private-address checks, timeouts, payload bounds, encrypted connection storage and provider-specific authentication remain in the original transport paths. The API returns only an explicit allowlist of connection metadata.

## Integration

Use this discovery API to enumerate providers and capabilities. To connect a provider, use the existing owner-controlled Provider Connection Center. To execute inference, use the existing operation endpoints; this API intentionally does not invent a second network transport.
