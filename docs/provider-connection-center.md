# Provider Connection Center

Implementation date: 2026-11-28. This is an incremental extension of the self-hosted React + zero-dependency Node Core application. It does not change the separate hosted BYOK application or require a hosted service, GPU, downloaded weights or paid infrastructure. Lite/Pro/Max remain free model-independent profiles. Vendor API charges are the operator's responsibility.

## Use

Open Provider Settings in the workspace to enter **Provider Connection Center**. Search the server catalogue, filter Chat/Image/Video/Local, authentication method and current state, and select **Connect** or **Manage connection**. The API supplies every provider identity, wire, evidence record, instruction and endpoint hint. Diffusers is visible but cannot be configured or selected.

1. Read the official API documentation or developer console linked in the provider dashboard. Where a separate console link has not been qualified, the button explicitly opens the official developer setup documentation instead. Links are not a sign-in or a connectivity test.
2. Create the documented API credential. Never paste website passwords, browser cookies or consumer-session tokens. A consumer ChatGPT/Claude subscription does not establish API entitlement.
3. Enter the Core-reachable base URL and credential. **Save connection & test** encrypts the credential and runs non-inference checks. The Center does not activate it implicitly. Existing legacy API clients still activate on save unless they supply `activate: false`.
4. Review each stage. For adapters with a curated model catalogue, the endpoint and authentication remain unchecked unless a separate authentication probe exists. A model endpoint response is labelled provider-listed, not a guarantee that every model is entitled for the account. Authentication remains `not_separately_verified` unless an independent qualified check or successful inference established acceptance. No generic claim that all model-list endpoints validate credentials is made.
5. Select **Use for chat/image/video**. Image and Video preferences persist independently of Chat. Legacy default media preference rules remain in place when no explicit preference is saved; no failed request retries through another provider.
6. Optionally choose a Chat model and check the explicit billable-request authorization. Verification sends only `Reply OK.` with a requested 16 output tokens. Some vendors enforce minimum/reasoning charges or reject the small output budget. No automatic retry or budget increase occurs.
7. **Disconnect** deletes the Core connection and its encrypted credential, not the vendor-side key. Revoke that credential separately in the official portal. Other provider connections and conversations are retained.

The advanced settings entry retains custom endpoints, old client workflows, ComfyUI hardware reporting and capability evidence. Normal successful Chat inference also remains separately recorded. Historical verification does not prove a credential remains valid indefinitely. Dashboard refresh reads local metadata only; there is no unannounced vendor polling.

## Authentication registry

`providers/catalog.mjs` remains authoritative. `providers/auth-manifest.mjs` derives its manifest from each catalogue descriptor and actual wire. `providers/endpoint-instructions.mjs` contains the endpoint presentation hints migrated from advanced settings, not another provider catalogue. Validation checks unique IDs, classification values and safe HTTPS documentation links. It does **not** certify network reachability or prove every vendor's current authentication policy.

See [the generated implementation report](provider-connection-report.md) for the per-entry classification. Existing documentation/evidence is preserved. The built-in Center button uses the explicitly reviewed OpenRouter contract below. Operator-configured OAuth/OIDC server APIs and opt-in inference identities are documented in [the account/auth foundation](provider-auth-account-foundation.md); they do not yet have Center form selectors. Hugging Face uses manual scoped API tokens in this increment; its separately documented OAuth possibilities have not been implemented/qualified. The authentication classification describes the selected implemented credential workflow, not a claim that no alternative vendor workflow exists.

## Built-in browser authorization: OpenRouter

Official references reviewed during this change:

- https://openrouter.ai/docs/guides/overview/auth/oauth
- https://openrouter.ai/docs/api_reference/authentication
- https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key

OpenRouter's flow is provider-specific PKCE **key authorization**. `/auth` takes `callback_url`, `state`, `code_challenge` and mandatory `code_challenge_method=S256`. Core exchanges the authorization code at `/api/v1/auth/keys` using the server-held verifier. The result is an API key, not an OIDC ID token or a refreshable access token. Do not substitute a generic OAuth `/token` endpoint or invent scopes, client IDs, refresh or revocation endpoints. No OAuth app/client-secret registration is required for this documented flow; the provider displays attribution based on the callback origin.

Configure the exact browser-facing origin:

```dotenv
AETHERIS_PROVIDER_PUBLIC_ORIGIN=https://omni.example.org
```

The only callback is:

```text
https://omni.example.org/api/provider-auth/openrouter/callback
```

For the default same-origin, loopback-only Docker deployment, `http://localhost` may be used; HTTP is rejected for non-loopback hosts. The callback host and port must match exactly. No redirect destination is accepted from a request body, forwarded header, query or browser URL. Reverse proxies must preserve the configured Host. The existing optional LAN overlay rewrites Host to localhost, so browser authorization is **not qualified with that overlay**; use API-key entry there. Do not weaken the local-single-user Host guard or expose the default loopback deployment publicly to work around this.

The provider flow is separate from installation login. A random HttpOnly SameSite=Lax callback-binding cookie allows the installation's ordinary Strict session cookie to remain Strict. HTTPS always uses a Secure binding cookie. Core revalidates the original live owner session from server-held state before exchange and checks the store revision before and after exchange. State is single-use, bounded (32 flows), expires after ten minutes and is lost on restart. Restart requires starting authorization again; saved encrypted keys survive. Callback code/state should also be excluded from reverse-proxy access logs; do not enable raw URL logging on the callback path. Responses have no-store and no-referrer policies.

After return, the Center opens with a saved-key notice. Run **Test & refresh models** to check the key via `/api/v1/key` separately from the public `/models` catalogue. Only finite usage/limit/remaining USD values and expiry are retained from the key-info response; labels, identity information and raw responses are not exposed.

OpenRouter key expiration is tracked when reported. Reconnect/replace to renew it. Disconnect is local deletion; vendor revocation must be done in OpenRouter's portal. If a concurrent configuration change prevents saving a newly exchanged key, revoke the unused key there.

## Structured/service credentials

- **Google Vertex:** existing least-privileged service-account JSON + signed JWT exchange; validated project, service identity and RSA private-key structure. Tokens are bounded, in-memory, expiry-aware and concurrent exchanges coalesce. Service-account mode does not probe ambient credentials. Operator-enabled `google_adc` mode now invokes gcloud server-side for Vertex discovery/chat/streaming; see [configuration and deployment](provider-auth-account-foundation.md#inference-identity-integration-2026-11-28). No browser identity or direct metadata-server exchange is implied.
- **AWS Bedrock:** existing SigV4 credentials, with optional temporary `sessionToken`, `region` and ISO `expiration`. Prefer role/Identity Center temporary credentials; never root keys. Example field names: `accessKeyId`, `secretAccessKey`, `sessionToken`, `region`, `expiration`. Expired supplied credentials are refused before network access. Renew through the official AWS workflow and replace them here. IAM Identity Center login/role acquisition is not automated by Core.
- **Adobe Firefly:** validated `clientId` + `clientSecret` JSON from a Firefly Services OAuth Server-to-Server integration. Official credential setup reviewed at https://developer.adobe.com/firefly-services/docs/guides/get-started/ . Core alone exchanges the secret at the existing adapter's IMS endpoint. Tokens coalesce, expire, have bounded credential-isolated caches and are invalidated on credential replacement/deletion. The dashboard can report token expiry after authentication verification. No paid image is generated by this test.
- **Azure OpenAI:** existing resource/deployment API-key flow. Operator-enabled `entra_azure_cli` mode now uses an already-authenticated Azure CLI identity, tenant-bound and with the Cognitive Services audience. Direct managed/workload assertion acquisition is not implemented. A consumer Microsoft login is not API authentication.

These flows are not falsely labelled as browser/cloud identity completion. The separate [OAuth/OIDC account foundation](provider-auth-account-foundation.md) provides operator-configured client endpoints, encrypted grants, rotation and pinned OIDC validation. Registration remains an operator action in official vendor consoles. None of the fixture coverage establishes live vendor qualification.

## Local runtimes

Ollama, llama.cpp, vLLM, LocalAI and ComfyUI remain operator-installed optional HTTP services. Enter a URL reachable from Core, optional auth where the existing wire supports it, and a per-request timeout from 1000 to 120000 ms (also bounded by Core's global deadline). List each private destination's exact origin in `AETHERIS_TRUSTED_ORIGINS`. The Center never adds an origin, installs a runtime, trusts arbitrary private networks or invents a Diffusers HTTP API.

## API compatibility

All management routes remain behind owner authorization, ordinary mutation CSRF checks and shared provider-management throttling (120 requests/owner, 180/source and 240/installation per minute; callback has separate limits). At most two checks run concurrently and at most one per connection. Limits are per Core process; a distributed deployment would require a shared limiter and is not claimed here.

- `GET /api/providers`: backward-compatible public vault view, plus per-connection stage reports, timeout, expiry and sanitized usage snapshot.
- `GET /api/providers/catalog`: existing descriptors/evidence plus authentication metadata, connection view and derived health. Reading metadata never contacts vendors.
- `PUT /api/providers/{id}`: existing encrypted save/replace; optional `timeoutMs` and `activate: false`. Default legacy activation remains compatible.
- `POST /api/providers/{id}/test`: non-inference checks and model refresh; now does not activate the inspected provider.
- `DELETE /api/providers/{id}`: local credential deletion and local token-cache invalidation; no false claim of remote revocation.
- `PUT /api/providers/active`: existing `{id}`, optionally `{id, modality: "chat"|"image"|"video"}` for independent selection with wire validation.
- `GET /api/providers/{id}/health`: normalized local verification report and public connection metadata.
- `POST /api/providers/{id}/verify-inference`: explicit `model`, `authorizeBillableRequest: true`, current `providerRevision`; text only, no generated output persisted by this check. Image/Video verification must remain separately authorized in their product workflows.
- `POST /api/provider-auth/openrouter/start`: owner + CSRF protected; returns only the official authorization URL and sets an HttpOnly flow-binding cookie.
- `GET /api/provider-auth/openrouter/callback`: independently validated state, browser binding, exact redirect, session and revision. Does not depend on a cross-site installation cookie. Returns a fixed 303, never a decrypted credential.

Installation owners control a shared installation vault, as before. Members cannot create, test, rotate, activate, authorize or delete credentials. This is **not** multiple private vendor accounts per catalogue ID. Several different providers coexist; multiple same-provider identities and cross-modality shared credential identities remain unimplemented. Credentials are never automatically copied between related or unrelated providers.

## Persistence and backup

The existing `ragam-data` Compose volume persists schema-3 `provider.json`, `master.key`, verification timestamps, independent media selections and the rest of the workspace. Additive fields are normalized and old schema-1/2/3 files still migrate. Atomic rename protects each vault update; files are mode 0600 and the data directory mode 0700. Existing master-key permissions are tightened on open. Tokens exchanged by service-account/Adobe flows remain memory-only and are re-exchanged after restart.

Stop Core before a consistent cold backup. Use the existing backup/restore scripts in [self-hosted deployment](22-self-hosted-deployment.md), including **both** encrypted provider data and `master.key`. Restore onto a trusted machine with private file permissions, start Core, inspect status, then explicitly retest connections. Losing the key makes credentials unrecoverable; restoring old backups can restore revoked/expired credentials. Keep backups encrypted and access-controlled. Local deletion cannot guarantee physical erasure from SSD snapshots, old backups or previously running requests; revoke exposed credentials at the vendor.

## Evidence and remaining gates

Tests are deterministic local fixtures, not live vendor qualification. The new tests cover manifest/registry parity, PKCE S256/state/expiry/replay/binding, invalid callbacks and configuration, logout/member rejection, refresh races, AES-GCM persistence/replacement/deletion, backup restoration, expiry, owner/CSRF/SSRF boundaries, rate limits, honest curated catalogues, sanitized failures/model injection, independent modality selection, and inference consent. Frontend coverage uses real server-rendered components and pure filter tests, not a claim of browser automation or accessibility certification.

Real API verification is opt-in and must use credentials and explicit authorization supplied by the operator. No real vendor API or billable generation was run in this implementation session. See the implementation report for exact suite outcomes, pending gates and Docker limitations. Do not interpret this increment as completion of every requirement in the master directive.
