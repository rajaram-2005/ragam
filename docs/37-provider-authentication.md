# Provider authentication, account isolation and qualification

This guide describes the **self-hosted Core** provider-authentication lifecycle. Provider catalogue
metadata is not proof of live vendor access. The OAuth engine is generic, but it is enabled only for
catalogue entries that explicitly declare `oauthFlow: oidc_authorization_code`. In this branch,
Azure OpenAI is the only bundled OIDC provider. Other vendors remain on their documented API-key or
service-credential path until their actual authentication contract is implemented and tested.

## Connection identity and storage

A saved connection has two different identifiers:

- `providerId`: the immutable catalogue/runtime vendor id.
- `connectionId`: the independently stored account connection, for example
  `azure-openai-personal` or `bedrock-engineering`.

The Core store uses schema 4 and migrates the legacy schema-1 through schema-3 records. Each
connection keeps its own endpoint, account label, model selection and encrypted credential. Multiple
accounts for the same provider do not overwrite one another; only the active connection is selected
for a given request. Provider API responses expose account metadata and auth expiry/scopes, never
plaintext API keys, OAuth access tokens, refresh tokens, client secrets or cloud credentials.

Secrets are encrypted with AES-256-GCM using the installation's local master key. Protect and back
up the Core data directory as a unit. Anyone who obtains both the encrypted provider store and its
master key can decrypt those credentials.

## OAuth 2.0 / OIDC authorization-code flow

The supported generic flow is:

1. The signed-in installation owner begins an account connection.
2. Core loads OIDC discovery from an operator-allow-listed HTTPS issuer and checks discovered
   endpoints against endpoint-host allow-lists and public DNS resolution.
3. Core creates a one-use random `state`, OIDC `nonce`, browser-binding secret and S256 PKCE
   verifier/challenge. The verifier and transaction remain server-side; the browser receives only
   the authorization URL and an HttpOnly, Secure, short-lived, SameSite=Lax binding cookie.
4. The callback consumes the transaction once, exchanges the code with the verifier, verifies the
   ID-token signature using the issuer JWKS, and checks issuer, audience, authorized party, subject,
   expiry, issued-at, not-before and nonce.
5. Core checks returned scopes against the operator-approved request and writes the access token,
   optional refresh token and client secret as encrypted values.
6. Requests renew expiring tokens through the refresh grant. Concurrent calls for one connection
   share one refresh, and rotated refresh tokens are persisted before the refreshed credentials are
   used.

Do not expose Core's callback route to an untrusted reverse proxy or change the callback URL without
updating the registered redirect URI at the identity provider. Never accept provider passwords,
consumer browser cookies or copied consumer-account sessions.

### Azure OpenAI example

Set the environment variables on the machine/container running Core. Keep client secrets in the
server's secret manager or protected environment file, not in the React build.

| Variable | Required | Meaning |
|---|---:|---|
| `AETHERIS_PUBLIC_URL` | Yes | Public HTTPS origin of this Core deployment; the callback path is `/api/provider-auth/callback`. |
| `AETHERIS_OAUTH_AZURE_OPENAI_ISSUER` | Yes | Exact tenant issuer, normally `https://login.microsoftonline.com/<tenant-id>/v2.0`. |
| `AETHERIS_OAUTH_AZURE_OPENAI_CLIENT_ID` | Yes | App registration client id. |
| `AETHERIS_OAUTH_AZURE_OPENAI_CLIENT_SECRET` | Depending on registration | Secret for a confidential client; leave unset only for a public client whose OIDC metadata advertises `none`. |
| `AETHERIS_OAUTH_AZURE_OPENAI_AUDIENCE` | Yes | Resource audience identity used by the grant-sharing policy. This must describe the intended API resource. |
| `AETHERIS_OAUTH_AZURE_OPENAI_SCOPES` | Yes | Space/comma-separated approved scopes; include `openid` and the documented resource scopes, and request `offline_access` when the provider requires it for refresh tokens. |
| `AETHERIS_OAUTH_AZURE_OPENAI_API_BASE_URL` | Yes | HTTPS Azure OpenAI resource endpoint configured for the connection. |
| `AETHERIS_OAUTH_AZURE_OPENAI_TRUSTED_ISSUER_HOSTS` | No | Exact issuer hosts. Default includes Microsoft login hosts. |
| `AETHERIS_OAUTH_AZURE_OPENAI_TRUSTED_ENDPOINT_HOSTS` | No | Exact discovery endpoint hosts. Default includes Microsoft login and Graph hosts. |
| `AETHERIS_OAUTH_AZURE_OPENAI_RESOURCE_PROBE_URLS` | No | Up to eight comma/space-separated HTTPS GET endpoints for independent API-auth checks. |
| `AETHERIS_OAUTH_AZURE_OPENAI_RESOURCE_HOSTS` | No | Exact host allow-list for the resource probe URLs. Defaults to the configured API base URL host. |
| `AETHERIS_OAUTH_AZURE_OPENAI_USERINFO_PROBE_URL` | No | Optional userinfo endpoint. Configure only when the access token's audience is valid for that endpoint. |
| `AETHERIS_OAUTH_AZURE_OPENAI_USERINFO_PROBE_HOSTS` | No | Exact host allow-list for the optional userinfo probe. If omitted, the configured URL's host is used. |

The discovery issuer must be explicitly trusted. Do not add broad wildcard host rules. A resource
probe sends the connected access token as a bearer token, so probe endpoints must be controlled by
the operator and must accept the exact token audience. The probe implementation validates the
entire destination list before sending any request, refuses non-HTTPS URLs and unlisted hosts,
refuses redirects, applies timeouts, and uses GET only.

Example resource probe configuration (replace the endpoint with the actual resource API route):

```dotenv
AETHERIS_PUBLIC_URL=https://aetheris.example.com
AETHERIS_OAUTH_AZURE_OPENAI_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0
AETHERIS_OAUTH_AZURE_OPENAI_CLIENT_ID=<app-registration-client-id>
AETHERIS_OAUTH_AZURE_OPENAI_CLIENT_SECRET=<server-side-secret>
AETHERIS_OAUTH_AZURE_OPENAI_AUDIENCE=https://cognitiveservices.azure.com/
AETHERIS_OAUTH_AZURE_OPENAI_SCOPES=openid offline_access https://cognitiveservices.azure.com/.default
AETHERIS_OAUTH_AZURE_OPENAI_API_BASE_URL=https://<resource-name>.openai.azure.com
AETHERIS_OAUTH_AZURE_OPENAI_RESOURCE_PROBE_URLS=https://<resource-name>.openai.azure.com/openai/v1/models
AETHERIS_OAUTH_AZURE_OPENAI_RESOURCE_HOSTS=<resource-name>.openai.azure.com
```

Register the exact callback URL
`https://aetheris.example.com/api/provider-auth/callback` in the identity provider. Confirm
that the selected tenant/app registration exposes the resource scope and returns a refresh token
before relying on unattended renewal. If the vendor does not issue a refresh token, the connection
must be re-authorized when its access token expires.

## Host-managed cloud acquisition

These methods obtain credentials from CLIs already installed and signed in on the Core host.
They do not install cloud CLIs, collect user passwords, or sign in through the user's browser.

| Provider | Catalogue path | Host prerequisite | Acquisition |
|---|---|---|---|
| Google Vertex AI | `google_adc` | Install Google Cloud CLI and run `gcloud auth application-default login` with the intended principal/scopes. | Core runs `gcloud auth application-default print-access-token`; renewal re-reads ADC. |
| Amazon Bedrock | `aws_sso` | Configure an AWS IAM Identity Center profile and run `aws sso login --profile <profile>`. | Core runs `aws configure export-credentials --profile <profile> --format process`; only expiring temporary credentials are accepted. |
| Azure OpenAI | `entra_cli` | Install Azure CLI and sign in on the Core host with the intended tenant. | Core runs `az account get-access-token --scope <resource-scope>`; renewal re-reads the CLI token. |

Managed credentials are encrypted at rest and renewed shortly before expiry. If the host CLI is
signed out, the provider account must be signed in again on that host. Disconnecting an Aetheris
connection deliberately does **not** log out the shared CLI session because other applications or
profiles on the host may depend on it.

## Scope-aware credential sharing

The `auth/share-check` route is an eligibility check, not a token-copy endpoint and not OAuth token
down-scoping. It allows a requested grant only when provider account id, issuer, subject and resource
audience exactly match the saved grant and every requested scope is already in the saved scope set.
A different user, account, issuer, audience or additional scope is rejected. No endpoint returns or
duplicates the source credential.

## Authentication probes

`POST /api/providers/<connectionId>/auth/test` performs read-only authenticated checks:

- Optional OIDC userinfo only when the operator explicitly configures a userinfo probe URL and
  allow-lists its host.
- Up to eight independently configured resource GET endpoints, each reported separately.
- For API-key and host-managed connections, the provider's model-catalogue GET path remains the
  independent resource authentication check.

A failed probe does not suppress the result of another endpoint. A successful GET proves only that
the token/key can reach that endpoint; it does not prove inference, quota, regional entitlement,
model availability for every model, or billing status. Probe results never send prompts or execute
inference.

## Revocation and disconnect

Deleting an OIDC connection attempts the issuer's RFC 7009 token-revocation endpoint when discovery
advertised one. Core submits the refresh token when available, otherwise the access token, and records
whether vendor revocation was supported and confirmed. Local encrypted secrets are removed even if
the endpoint is absent or revocation fails; the response reports the vendor result separately from
the local deletion.

There is no safe generic way to revoke every vendor's API key, cloud CLI session or Microsoft/Google/
AWS account session. For those cases, revoke the API key or session in the provider's official
console/CLI. Core will not run a broad account sign-out command that could disrupt other applications.

## Live qualification and cost boundary

`POST /api/providers/<connectionId>/qualify` first refreshes the provider's model catalogue using
the saved account. That stage is a read-only authenticated request and does not run inference.
The optional inference stage requires both `runInference: true` and
`confirmProviderCharges: true`; the Web UI asks for confirmation before sending those flags. It
uses one fixed, short prompt, a maximum of eight output tokens, no chat history, files, tools or
memory, and applies a per-connection one-minute rate limit. The provider can still charge for that
request according to its pricing and minimum billing rules; Ragam cannot guarantee a zero-cost
result.

CI uses synthetic OIDC issuers, JWKS, tokens, credential-command fakes and provider HTTP fixtures.
CI does not possess real cloud credentials and does not call live vendor APIs. Live qualification
must be run by the installation owner in the deployment with their own valid credentials and
permissions.

## Supported versus intentionally not claimed

- Generic OIDC protocol support does not make every catalogue vendor an OAuth provider. Only entries
  that declare the supported flow and have an operator-configured issuer/client/resource may use it.
- Google ADC, AWS IAM Identity Center and Microsoft Entra acquisition depend on the corresponding
  CLI, local sign-in state, tenant/account configuration, IAM role assignments and provider policies.
- Revocation is vendor-specific; RFC 7009 support is attempted only when the issuer advertises an
  endpoint. Local deletion is independent of remote revocation.
- Scope-aware grant checks are not cross-user token sharing or delegated token exchange.
- Contract fixtures are not live qualification. Mark a provider live-qualified only after an
  authorized real deployment test.
