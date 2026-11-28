# Provider OAuth 2.0 / OIDC foundation

This document records the current implementation boundary for the Provider Connection Center. It supersedes the earlier draft that described OAuth/OIDC as future work.

## Implemented in this increment

- A shared OAuth 2.0 authorization-code transaction builder with PKCE S256, server-held verifier, high-entropy state, OIDC nonce, strict redirect URI and reserved-parameter validation.
- Token exchange, refresh and RFC 7009 revocation request construction using form-encoded requests and one explicitly selected client-authentication method.
- OIDC discovery and operator-pinned HTTPS endpoint origins. Discovery issuer, authorization, token and JWKS endpoints must match the operator-approved client configuration.
- JWKS validation and JWT ID-token signature verification for RS256, PS256, ES256 and EdDSA, with issuer, audience, authorized-party, expiry, issue-time and nonce checks.
- An encrypted OAuth grant store separate from inference-provider API-key connections. It stores owner-scoped grants, bounded account metadata and exact scopes; public views never return access tokens, refresh tokens or client secrets.
- Concurrency-safe refresh-token rotation, refresh-expiry checks, and scope-escalation prevention.
- Owner-only generic authorization, callback, grant-list, refresh, probe and revoke routes. Callback state is single-use, expiring and browser-bound; the owner session is revalidated before saving.
- Every OAuth request uses the Core egress-guarded gateway with a provider-specific HTTPS origin allowlist, private-address filtering, redirect refusal, timeouts and response-size bounds.
- Provider-specific protocol and exception profiles for all eleven requested providers. Profile qualification is fixture-only, not a claim of live vendor validation.

## Provider coverage boundary

| Provider | Generic flow currently available | Separate work still required |
|---|---|---|
| Google | OAuth 2.0 / OIDC; opt-in Vertex CLI ADC inference | Live qualification; native direct workload-federation exchange |
| Microsoft Entra ID | Tenant-bound OIDC, pre-provisioned SSO mapping, Graph probes/confirmed member-session revocation; opt-in Azure CLI inference | Live qualification; direct IMDS/workload assertion acquisition; guest home-tenant revocation |
| GitHub | OAuth App flow, App JWT/allowlisted installation tokens and configured grant/token revocation | Live qualification; organization approval and installation lifecycle |
| GitLab | OAuth 2.0 / OIDC; configured probe/revocation | Live and self-managed instance qualification |
| Okta | OIDC with pinned discovery/JWKS and userinfo probe | Live tenant policy qualification |
| Auth0 | OIDC with pinned discovery/JWKS and configured revocation | Live audience/resource-server qualification |
| Keycloak | OIDC with pinned discovery/JWKS and configured revocation | Live realm/client qualification |
| Authentik | OIDC with pinned discovery/JWKS and configured revocation | Live instance qualification |
| Cloudflare Access | Dedicated signed Access assertion SSO and confirmed organization-wide user revocation | Live qualification; service-token and Managed OAuth integration |
| Discord | OAuth 2.0 with provider probe and configured revocation | Live scope qualification |
| Slack | OAuth 2.0, auth.test probe and auth.revoke confirmation | Live workspace/rotation qualification; Sign in with Slack OIDC is not implemented by this OAuth-only profile |

A provider is not live-qualified because it appears in this table. Cloudflare Access intentionally refuses the generic authorization-code path. GitHub App, Google ADC/workload identity and Entra managed/workload identity are separate acquisition mechanisms, not generic OAuth grants.

## Operator configuration

OAuth client configuration is read from the Core process environment variable `AETHERIS_OAUTH_PROVIDERS` as a JSON object keyed by the provider IDs above. Client secrets must be supplied only through the server's protected environment/secret manager. Never place client secrets in browser requests, the repository, logs or chat.

Each configured provider entry supplies its registered client ID, optional confidential-client secret and authentication method, HTTPS authorization/token endpoints, exact trusted endpoint origins, requested scopes and (for OIDC) issuer and JWKS URI. Optional settings include an RFC 7009 revocation endpoint, approved identity-probe URL and probe scopes, and provider-specific authorization/token parameters such as audience or resource. Probe scopes must be a subset of requested scopes. Redirect URIs are generated from `AETHERIS_PROVIDER_PUBLIC_ORIGIN`; the configured client must register the exact callback shown by the Core route.

For OIDC, the configured discovery issuer and all advertised endpoints must be operator-approved. The metadata issuer and authorization, token and JWKS URLs must match the configured values. Do not include arbitrary user-supplied issuer URLs or private-network origins. Do not disable TLS verification or broaden the endpoint-origin allowlist to make a provider connect.

## Security and data lifecycle

- PKCE is S256 only; state, nonce, and callback browser binding are generated server-side.
- Authorization codes, token values, client secrets and private keys are never returned by API routes or written to audit events.
- OAuth grant records are AES-256-GCM encrypted using the existing local provider vault; the file is mode 0600 under the private Core data directory.
- Grants are bound to the owner account. Store operations refuse cross-account reads, updates and removal.
- A refresh operation may retain or narrow existing scopes, but cannot silently broaden or replace them with new scopes. Additional permissions require a separately authorized grant.
- Per-provider and per-owner grant counts are bounded.
- Vendor revocation is claimed only after the configured provider-specific contract succeeds (RFC 7009 or its implemented vendor API). Unsupported revocation removes only the local grant. Broad Entra/Cloudflare operations require explicit confirmation; Entra external guests fail closed. GitHub App revocation covers cached tokens for the selected owner/installation, not app uninstallation.
- Authentication probes are independent from model enumeration and return a sanitized pass/fail result rather than identity payloads.

## Not yet implemented or qualified

- Direct Google workload-identity federation and direct Entra IMDS/federated assertion acquisition (CLI-authenticated identities are supported as described below).
- Cloudflare Access service-token and Managed OAuth adapters.
- Production key rotation/metadata cache management across multi-instance deployments.
- Live qualification against real vendor accounts. CI fixtures prove only the local protocol logic and must never be presented as vendor-side qualification.

Real live qualification requires installation-owner authorization through the application's secure flow and provider secrets configured locally. No secrets should be pasted into chat.

## Inference identity integration (2026-11-28)

Core now supports explicitly operator-enabled, server-side CLI identities in the real
inference wires, independently of the credential-source probe routes:

- **Vertex ADC:** set `AETHERIS_GOOGLE_ADC_ENABLED=true`. Use the existing owner-only
  `PUT /api/providers/vertex` (or `POST /api/providers/vertex/accounts`) with
  `{"baseUrl":"https://us-central1-aiplatform.googleapis.com","authMode":"google_adc","options":{"projectId":"your-project","location":"us-central1"}}`.
  Global uses `https://aiplatform.googleapis.com` and `location: "global"`.
  No `apiKey` is accepted. Discovery, chat and streaming acquire an access token
  using the fixed `gcloud auth application-default print-access-token` command.
- **Azure OpenAI / Entra CLI:** set `AETHERIS_ENTRA_INFERENCE_ENABLED=true`. Use
  `PUT /api/providers/azure-openai` (or its accounts collection) with
  `{"baseUrl":"https://your-resource.openai.azure.com","authMode":"entra_azure_cli","options":{"tenantId":"11111111-1111-1111-1111-111111111111"}}`.
  The tenant GUID must be your actual tenant, not the example. Core requests
  `https://cognitiveservices.azure.com/`, **not Microsoft Graph**, and refuses an
  expired grant or a different/missing tenant before forwarding a token. The
  existing Graph credential-source probe remains separate. The model list is a
  resource model list, not ARM deployment discovery; inference uses deployment names.

Both features default to disabled, including after restart unless the operator
keeps the opt-in configuration. `authMode: "credential"` retains the previous
service-account JSON / API-key path. Changing modes clears the previous stored
credential and discovery/inference evidence. Identity tokens are acquired on use,
not persisted in the vault, provider JSON, public views or audit logs. CLI failures
are sanitized. A connection revision change during acquisition discards the token.
The mode/project/location/tenant metadata survives restart; credential callbacks do not.
No automatic retry, alternative model, API-key fallback or billable verification is added.
`POST /api/providers/<connection-id>/verify-inference` still requires
`authorizeBillableRequest: true` and the current `providerRevision`.

### Provisioning and deployment

Install `gcloud` / `az` on the **Core host**, using protected executable paths
(`AETHERIS_GCLOUD_BIN`, `AETHERIS_AZURE_CLI_BIN`). Provision the chosen identity there
through the vendor's official login/ADC mechanism. For Azure CLI, the operator may
already have logged in as a user, service principal, managed identity or federated
workload; Core does not perform login, read a browser session or implement its own
IMDS/federated assertion exchange. Assign Vertex AI permissions and enable its API
for the target project; assign the Azure OpenAI inference RBAC role to the Azure
principal on the intended resource. Organization policy, quota, scopes and actual
vendor acceptance still require operator qualification. No secrets belong in chat.

The stock Compose Core image intentionally contains neither cloud CLI. For this
opt-in path, build an operator-maintained derivative image with the official CLI,
provide its credential/config directory as a protected volume accessible only to
the Core user, and add the flags/binary paths via a private Compose override.
`.env` by itself does not inject arbitrary variables into a container. Retain the
existing persistent `ragam-data` volume and Caddy routing; do not mount a host home
directory, Docker socket or broaden trusted origins. CLI login/cache directories
may need a dedicated writable volume in the otherwise read-only container.
The ordinary service-account/API-key paths require no CLI and remain unchanged.

Back up the private Core data directory as a unit (including `master.key`,
`provider.json`, `oauth-grants.json`, account/session databases and audit data),
with restrictive permissions. Restore it with Core stopped, then restore the
operator's secret environment and separately protected CLI identity configuration.
Do not restore tokens into browser storage or commit a CLI cache. Use the same
registered public origin/callbacks, reauthorize expired/revoked grants, and run
non-inference probes before explicitly consenting to any possibly billable test.
Backups contain sensitive keys even though grant/provider records are encrypted.
