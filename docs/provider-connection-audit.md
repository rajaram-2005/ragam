# Provider Connection Center — repository audit

Audit base: `fc6bb764a3e4e064f7172d0604adbba1d0fc1a6c`, branch `arena/fdbc3a7c-ragam`.

## Reuse

- Active entry: `services/core/src/server.mjs` → `online/app.mjs`; legacy App is not the product server.
- `providers/catalog.mjs` is the authoritative registry (46 records at audit, 45 adapter-backed; Diffusers pending). Evidence and adapter integration classes must remain unchanged.
- `providers/wires/index.mjs` dispatches existing vendor-specific wires. Google service-account JWT exchange, AWS SigV4 + temporary session credentials, and Adobe client-credentials exchange already exist.
- `online/store.mjs`: schema-3 multi-provider AES-256-GCM vault, random IVs, atomic rename, master key beside encrypted records. Credentials are installation-owned, not per-member. Only installation owners can mutate; members can use configured providers.
- `online/gateway.mjs`: DNS filtering at socket lookup, exact trusted origins, no redirects, bounded bodies and request deadlines. Reuse for every new outbound request.
- Existing React Provider Settings supports encrypted credential entry and separate media connections. Preserve its advanced/custom endpoint and ComfyUI hardware workflows.
- Docker Compose persists the online data directory and master key in `ragam-data`, with Caddy same-origin routing. No hosted service needed.

## Missing / incorrect behavior to address

- No centralized authentication classification or unified searchable provider cards.
- Model-list success is not necessarily an authenticated check: several image/video adapters return curated constants without network access. Never promote these to authenticated or account-discovered.
- Model refresh activates the inspected connection; background checks should not change the request recipient.
- No persisted normalized last failure or stage-specific verification dashboard.
- No provider-management-specific network concurrency/rate limits.
- Existing Adobe cache is indexed by client ID only, incorrectly reusing a token after secret rotation; cache needs credential isolation, bounds and invalidation.
- No browser authorization framework. OpenRouter's documented PKCE flow returns an API key (not OIDC or a refreshable OAuth access token). Do not invent refresh/revocation endpoints for it.
- ADC, IAM Identity Center and Entra browser flows are not implemented by the existing wires. A valid service-account or temporary IAM JSON workflow must not be labelled as browser/cloud identity completion.
- Vault permits several provider IDs, but not multiple accounts for the same catalogue ID. Shared identities require an explicit ownership/scopes model; no automatic cross-modality key copying.

## Baseline evidence

- Web: 143/143 passed.
- Core: 1077 passed, five failed, four skipped; failures require the documented Python/NumPy worker prerequisite, absent from initial environment.
- Docker CLI is absent; Compose runtime validation is blocked in this environment.

## Documentation qualification

Existing adapter documentation references are retained, not upgraded to live qualification. During implementation, re-read official OpenRouter PKCE/authentication and Adobe Firefly credential guides. Portal URL validation checks HTTPS structure; it is not evidence of reachability, API entitlement or live authentication. No ordinary test may use real vendor credentials.
