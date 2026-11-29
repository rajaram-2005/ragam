# Provider Connection Center

Implementation date: 2026-11-28. This is an incremental extension of the self-hosted React + zero-dependency Node Core application. It does not change the separate hosted BYOK application or require a hosted service, GPU, downloaded weights or paid infrastructure. Lite/Pro/Max remain free model-independent profiles. Vendor API charges are the operator's responsibility.

## Use

Open Provider Settings in the workspace to enter **Provider Connection Center**. Search the server catalogue, filter Chat/Image/Video/Local, authentication method and current state, and select **Connect** or **Manage accounts**. The API supplies every provider identity, wire, evidence record, instruction and endpoint hint. Diffusers is visible but cannot be configured or selected.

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

See [the generated implementation report](provider-connection-report.md) for the per-entry classification. Existing documentation/evidence is preserved. The Center supports the provider-specific OpenRouter PKCE key flow and the separate operator-configured OAuth/OIDC identity engine below. Owner controls for configured identity grants, cloud identity sources and GitHub App installations appear in the Center. The identity engine does not replace API-key connections or silently turn a website login into an inference credential. See [the dedicated operator deployment guide](provider-identity-and-cloud-auth.md) for the optional Compose overlay and credential-source setup. Hugging Face continues to use manual scoped API tokens in this increment; its alternative OAuth possibilities have not been implemented/qualified. The authentication classification describes the selected implemented credential workflow, not a claim that no alternative vendor workflow exists.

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

## OAuth 2.0 / OIDC account connections

The generic server-side identity engine is configured by the installation operator through `AETHERIS_OAUTH_PROVIDERS` and the exact `AETHERIS_PROVIDER_PUBLIC_ORIGIN`. Client IDs, secrets, issuer metadata and endpoint allowlists are never accepted from browser input. Keep client secrets in the process environment or an external secret manager, not in `.env` committed to Git.

Implemented generic authorization-code providers are Google, Microsoft Entra, GitHub OAuth, GitLab, Okta, Auth0, Keycloak, Authentik, Discord and Slack. The actual supported protocol and special-case requirements come from `providers/provider-oauth-adapters.mjs`; the server rejects a provider configuration that does not match its adapter. OIDC providers use pinned issuer/discovery/JWKS endpoints and cryptographic ID-token checks. OAuth-only providers do not claim OIDC identity verification.

Core constructs the callback path and validates the exact configured origin. Register the provider-specific callback URI shown by the Core setup output; do not send a user-supplied redirect destination. Authorization uses PKCE S256, one-use state, a browser-bound HttpOnly callback cookie, bounded pending flows and owner-session revalidation. Callback codes and raw tokens are never returned to the browser or written into logs.

OAuth grants are stored separately from inference API-key connections. The local vault encrypts access and refresh tokens, records account identity, granted scopes and expiry, and uses single-flight refresh to prevent concurrent refresh races. A scope-aware token request must not exceed the grant's recorded permissions. Disconnect attempts only the provider-specific revocation contract that is configured; where vendor-side revocation is unsupported or unavailable, the UI reports local-only deletion and the operator must revoke through the vendor console.

Microsoft Entra delegated SSO is tenant-specific. The operator must pre-provision the local account and map the verified tenant object ID in `identityMap`; unknown users are rejected rather than auto-registered. The Microsoft Entra all-session revocation action is intentionally separate and requires a clear confirmation because it can revoke sessions across the tenant.

GitHub App authentication is a separate adapter, not generic OAuth. The operator supplies the App ID, private key and explicit installation allowlist on the Core host. Installation JWTs and installation access tokens are short-lived, cached server-side and never returned to the browser. Repository filters and requested permissions are bounded by the configured allowlist.

Cloudflare Access uses its dedicated signed-assertion adapter rather than the generic OAuth authorization-code engine. The Core server validates the Access JWT against the configured team JWKS and audience and accepts only a pre-provisioned local account. Google ADC, Entra Azure CLI and AWS IAM Identity Center are opt-in Core-host credential sources for inference; a successful acquisition probe is credential-source evidence, not a live inference qualification.

The 11-provider coverage matrix and configuration examples are maintained in [the account/auth foundation](provider-auth-account-foundation.md). Fixture tests are not live-vendor certification. No generic client is enabled until its operator configuration is validated and its real service credentials are separately qualified.
## Structured/service credentials

- **Google Vertex:** existing least-privileged service-account JSON + signed JWT exchange; validated project, service identity and RSA private-key structure. Tokens are bounded, in-memory, expiry-aware and concurrent exchanges coalesce. Service-account mode does not probe ambient credentials. Operator-enabled `google_adc` mode now invokes gcloud server-side for Vertex discovery/chat/streaming; see [configuration and deployment](provider-auth-account-foundation.md#inference-identity-integration-2026-11-28). No browser identity or direct metadata-server exchange is implied.
- **AWS Bedrock:** the existing SigV4 wire accepts a structured temporary credential set, and now also supports a named AWS CLI IAM Identity Center SSO profile when the Core operator enables it. Core verifies the SSO profile's session, account and permission-set role, invokes `aws configure export-credentials --profile <name> --format process` without a shell, rejects long-lived or expired keys, and uses the temporary result in memory. The stock Core image does not include AWS CLI v2; install it in a controlled image and mount the protected CLI profile cache through `compose.provider-auth.yaml`. AWS CLI refreshes its own SSO cache; re-authenticate with `aws sso login --profile <name>` after the SSO session expires. This credential-source check is not model discovery or inference.
- **Adobe Firefly:** validated `clientId` + `clientSecret` JSON from a Firefly Services OAuth Server-to-Server integration. Official credential setup reviewed at https://developer.adobe.com/firefly-services/docs/guides/get-started/ . Core alone exchanges the secret at the existing adapter's IMS endpoint. Tokens coalesce, expire, have bounded credential-isolated caches and are invalidated on credential replacement/deletion. The dashboard can report token expiry after authentication verification. No paid image is generated by this test.
- **Azure OpenAI:** existing resource/deployment API-key flow. Operator-enabled `entra_azure_cli` mode now uses an already-authenticated Azure CLI identity, tenant-bound and with the Cognitive Services audience. Direct managed/workload assertion acquisition is not implemented. A consumer Microsoft login is not API authentication.

These API-key and structured/service credential flows remain independent from the OAuth grant store. A configured identity client or a passing fixture test does not establish that a real provider account is authorized, entitled to a model, or ready for billable inference. Registration and live qualification remain operator actions.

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
- `GET /api/provider-auth/catalog`: server-derived protocol and configuration status; no vendor network call.
- `POST /api/provider-auth/{provider}/start` and `GET /api/provider-auth/{provider}/callback`: owner-authorized generic OAuth/OIDC with server-owned redirect URI and one-use PKCE state.
- `GET /api/provider-auth/{provider}/accounts`: sanitized OAuth grant metadata (never token values).
- `POST /api/provider-auth/{provider}/accounts/{grantId}/probe|refresh` and `DELETE /api/provider-auth/{provider}/accounts/{grantId}`: independently probe, refresh or remove one owner-scoped encrypted grant.
- `POST /api/provider-auth/google/adc`, `/api/provider-auth/microsoft-entra/azure-cli` and `/api/provider-auth/aws/identity-center`: server-hosted credential-source checks; response metadata explicitly identifies source-only qualification.
- `GET /api/provider-auth/github-app/status`, `POST /api/provider-auth/github-app/installations/{id}/probe` and `/revoke-tokens`: owner-only GitHub App status and allowlisted installation lifecycle.
- `POST /api/auth/microsoft-entra/start` and callback: pre-provisioned, tenant-mapped Entra SSO. Cloudflare Access uses `POST /api/auth/cloudflare-access` with the signed assertion header.

Installation owners control the provider credential vault. Members cannot create, test, rotate, activate, authorize or delete provider connections or OAuth grants. Schema v4 supports multiple isolated API-key/structured-credential accounts for the same provider, each with its own opaque account ID, label, encrypted value and explicit scope metadata; adding a secondary account does not silently replace the active destination. OAuth grants remain a separate encrypted store with their own grant IDs and actual vendor-granted scopes. Neither store automatically copies credentials between related providers or assumes that metadata scopes grant new vendor permissions. Diffusers remains pending until its adapter is implemented and independently qualified.

## Persistence and backup

The existing `ragam-data` Compose volume persists schema-4 `provider.json`, `master.key`, account identities, encrypted per-account credentials, verification timestamps, independent media selections and the rest of the workspace. The optional `compose.provider-auth.yaml` overlay carries operator OAuth, Cloudflare/GitHub identity and cloud-CLI configuration; the default loopback-only `compose.yaml` remains unchanged. Additive fields are normalized and old schema-1/2/3 files still migrate. OAuth grants are encrypted by the owner-scoped grant store and are included in the same protected data volume. Atomic rename protects each vault update; files are mode 0600 and the data directory mode 0700. Existing master-key permissions are tightened on open. Tokens exchanged by service-account/Adobe flows remain memory-only and are re-exchanged after restart.

Stop Core before a consistent cold backup. Use the existing backup/restore scripts in [self-hosted deployment](22-self-hosted-deployment.md), including **both** encrypted provider data and `master.key`. Restore onto a trusted machine with private file permissions, start Core, inspect status, then explicitly retest connections. Losing the key makes credentials unrecoverable; restoring old backups can restore revoked/expired credentials. Keep backups encrypted and access-controlled. Local deletion cannot guarantee physical erasure from SSD snapshots, old backups or previously running requests; revoke exposed credentials at the vendor.

## Evidence and remaining gates

Tests are deterministic local fixtures, not live vendor qualification. The new tests cover manifest/registry parity, PKCE S256/state/expiry/replay/binding, invalid callbacks and configuration, logout/member rejection, refresh races, AES-GCM persistence/replacement/deletion, backup restoration, expiry, owner/CSRF/SSRF boundaries, rate limits, honest curated catalogues, sanitized failures/model injection, independent modality selection, and inference consent. Frontend coverage uses real server-rendered components and pure filter tests, not a claim of browser automation or accessibility certification.

Real API verification is opt-in and must use credentials and explicit authorization supplied by the operator. No real vendor API or billable generation was run in this implementation session. See the implementation report for exact suite outcomes, pending gates and Docker limitations. Do not interpret this increment as completion of every requirement in the master directive.
