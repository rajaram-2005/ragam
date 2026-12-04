# Aetheris Universal API in Ragam

Ragam is the single runtime, provider catalogue, connection store, model router, usage meter and API-key authority. The Aetheris-compatible API is a versioned route facade over Ragam's real handlers; it does not run a second provider stack or claim to embed Aetheris-only local runtime modules that have not been ported.

## Base path and authentication

Base path: `/api/aetheris/v1`.

Send the one-time Ragam API key as `Authorization: Bearer ragam_...`. For non-GET requests also send `x-aetheris-request: 1`, as required by Ragam's same-origin mutation guard. Create a key from Ragam's owner API-key settings with the `universal` scope. The key is hashed at rest, shown once, revocable, account-bound and audited. A `universal` key grants all currently supported Aetheris-compatible scopes; scoped keys can instead be issued with `chat`, `image`, `video`, `audio`, `usage.read`, `provider.read` and `model.read`.

## Supported routes

| Aetheris route | Ragam handler | Required scope |
|---|---|---|
| `GET /status`, `GET /ready` | installation readiness | any authenticated key |
| `GET /usage` | account usage summary | `usage.read` |
| `GET /providers` | full provider catalogue and wire metadata | `provider.read` |
| `GET /providers/{id}` | provider metadata | `provider.read` |
| `GET /providers/{id}/wire` | provider wire contract | `provider.read` |
| `GET /models` | configured model catalogue | `model.read` |
| `POST /chat`, `POST /chat/stream` | Ragam chat and streaming | `chat` |
| `POST /image/generate`, `/image/edit`, `/image/understand`; `GET /image/jobs` | image operations | `image` |
| `POST /video/generate`, `/video/storyboard`, `/video/understand`; `GET /video/jobs` | video operations | `video` |
| `POST /voice/synthesize`, `/voice/transcribe` | voice operations | `audio` |
| `GET /media/jobs` | account media jobs | `image` |

These aliases reuse the existing Ragam account ownership checks, provider adapters, network egress protections, job storage, usage accounting and audit ledger. Unsupported Aetheris-only runtime endpoints are not mapped to fake success responses.

## Provider qualification

Catalogue presence, adapter implementation, configured credentials and live vendor qualification are distinct states. An API key does not create vendor credentials. Connect providers through Ragam's Provider Connection Center using the vendor's supported OAuth, API-key, service-account or local-endpoint method. No silent model/provider substitution is performed.

## Security

- API keys are issued once; only their SHA-256 digest and display prefix are stored.
- Revocation is enforced at authentication.
- Scope checks fail closed for API-key calls.
- Provider discovery never returns secrets.
- Existing provider egress checks, endpoint validation, timeout limits and account-isolated media storage remain authoritative.
- All API-key and API-facade operations are audited.
