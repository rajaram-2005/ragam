# Ragam Universal API (Aetheris-integrated)

Ragam is the single product and API host. Aetheris capabilities are integrated into Ragam's existing runtime, provider catalogue, wire adapters, egress guard and account data model. A provider connection is configured once in Ragam and is shared by the common API.

## Base URL and authentication

Canonical versioned base path: `/api/v1`.

Send the Ragam-issued key with every request:

```http
Authorization: Bearer ragam_<key>
```

The same bearer key can access all enabled Ragam/Aetheris capabilities allowed by its scopes. Do not send vendor API credentials to clients. Vendor credentials are configured once in Ragam's owner-controlled Provider Connection Center and remain encrypted in the provider vault.

The former `/api/aetheris/v1` path remains as a compatibility alias; new integrations should use `/api/v1`.

## Developer key lifecycle

Use an owner browser session to create, list and revoke keys:

- `POST /api/api-keys` with `{ "label": "my app", "scopes": ["chat.write", "model.read"] }` creates a key. The plaintext is returned once.
- `GET /api/api-keys` lists the current account's keys without hashes or secrets.
- `DELETE /api/api-keys/{id}` revokes one key owned by the signed-in account.

An API key cannot mint or revoke other keys, change provider connections, manage OAuth credentials or change installation settings.

## Scope model

Keys receive only the scopes selected at issue time. Relevant scopes include:

- Chat: `chat.write`, `chat` (legacy), `usage.read`
- Models/providers: `model.read`
- Images: `image`, `image.write`
- Video: `video`, `video.write`
- Voice/audio: `audio.write`
- Account context: `knowledge.read`, `knowledge.write`, `memory.read`, `memory.write`, `file.read`, `file.write`
- Runtime discovery and execution: `plugin.read`, `tool.discover`, `tool.execute`, `mcp.read`, `mcp.execute`, `workflow.read`, `workflow.write`; owner-only operations still require an interactive owner session.
- Mixed-modality media listings: `media.read` (modality-specific keys use their corresponding image/video routes).
- Reserved scope names such as `agent.read`, `task.read`, `task.control` do not enable unimplemented routes; unknown routes fail closed.
- Administration: `api_keys.manage` (key management remains restricted to an interactive owner session).

## Capability discovery\n\n`GET /api/v1/capabilities` returns the versioned machine-readable capability manifest. The same payload is available at `/api/aetheris/v1/capabilities`. Each entry records its real operation path, method, modality, required scope, streaming/job semantics, availability and whether it is restricted to an interactive owner session. The manifest describes implemented routes; it does not claim that every provider supports every modality or that fixture-tested adapters are live-qualified.\n\nThe manifest source is `services/core/src/online/capability-manifest.mjs`. It intentionally separates read-only discovery endpoints from inference/media/context/tool routes, which reuse the existing guarded native handlers. Owner-only credential and API-key management operations are visible in discovery but cannot be performed by universal bearer keys.\n\n## Common v1 endpoints

| Method | Path | Required scope |
|---|---|---|
| GET | `/status` | authenticated key |
| GET | `/usage` | `usage.read` |
| GET | `/providers` | `model.read` |
| GET | `/providers/{providerId}` | `model.read` |
| GET | `/api-keys` | `api_keys.manage` |
| POST | `/chat` (existing route: `/api/chat`) | `chat.write` |
| GET | `/models` (existing route: `/api/models`) | `model.read` |
| POST | `/image/generate` | `image.write` |
| POST | `/video/generate` | `video.write` |
| POST | `/voice/synthesize` | `audio.write` |

For compatibility, inference/media endpoints retain the established `/api/...` operation paths and use the same Authorization bearer. The existing account-scoped history, knowledge, memory, files, plugins, tools, MCP, workflows and task routes remain part of the runtime; scope guards are applied at their route boundary rather than duplicating their business logic in a second dispatcher.

## Provider truth and security

The catalogue distinguishes an implemented wire/fixture-tested adapter from live vendor qualification. `ready`, `gateway_only` and `pending` are not interchangeable. A configured provider is not automatically live-verified. Unknown capabilities are not advertised as supported. Requests never silently switch to another provider or model.

Ragam's existing per-provider authentication manifests, OAuth/ADC/SigV4 handling, encrypted credentials, egress filtering, DNS/private-address checks, redirect refusal, timeout and payload limits, cancellation, usage metering and audit ledger remain authoritative. No provider credential or Ragam API key is returned after issuance.

The legacy `chat`, `image`, `video`, `audio` and `provider.read` scopes remain supported. The `universal` scope grants all supported runtime scopes, never interactive owner administration. Native `/api/...`, canonical `/api/v1/...` and compatibility `/api/aetheris/v1/...` operations share the same scope boundary. External media requests additionally require `authorization.remoteMediaConfirmed: true` and respect Local-only mode. HSG editing and understanding remain unavailable.

Keys are atomically persisted in `api-keys.json` with restrictive file permissions; only SHA-256 hashes of random secrets are stored. Unreadable or malformed stores fail closed. Non-GET requests require `x-aetheris-request: 1` and same-origin mutation policy. No live provider qualification is claimed.
