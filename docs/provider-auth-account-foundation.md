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
| Google | OAuth 2.0 / OIDC | ADC, workload identity and Google-specific probes/revocation qualification |
| Microsoft Entra ID | Tenant-configured OAuth 2.0 / OIDC | Interactive/managed identity acquisition, Graph-specific operations and session revocation |
| GitHub | OAuth App authorization-code flow | GitHub App JWT, installation tokens and GitHub-specific revocation |
| GitLab | OAuth 2.0 / OIDC | Self-managed instance qualification and vendor-specific probes |
| Okta | OAuth 2.0 / OIDC | Authorization-server-specific live qualification |
| Auth0 | OAuth 2.0 / OIDC | Tenant, audience and API-specific live qualification |
| Keycloak | Realm-configured OAuth 2.0 / OIDC | Realm/client-specific live qualification |
| Authentik | Application-configured OAuth 2.0 / OIDC | Application-specific live qualification |
| Cloudflare Access | Not enabled in the generic code-flow controller | Dedicated Access JWT, service-token and session integration |
| Discord | OAuth 2.0 | Discord-specific token probe and revocation qualification |
| Slack | OAuth 2.0; OIDC client configuration is available | Workspace-installation versus Sign in with Slack qualification and Slack-specific revocation |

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
- Vendor revocation is claimed only when a compatible, operator-configured RFC 7009 endpoint completes successfully. Otherwise the local grant is removed and the API reports vendor revocation as unsupported.
- Authentication probes are independent from model enumeration and return a sanitized pass/fail result rather than identity payloads.

## Not yet implemented or qualified

- Google ADC, Workload Identity Federation, Entra managed identity and workload identity.
- GitHub App JWT signing and installation-token acquisition/renewal.
- Cloudflare Access JWT validation, service-token and Managed OAuth adapters.
- Provider-specific non-RFC revocation APIs for GitHub, Discord, Slack, Entra and Cloudflare Access.
- Production key rotation/metadata cache management across multi-instance deployments.
- Live qualification against real vendor accounts. CI fixtures prove only the local protocol logic and must never be presented as vendor-side qualification.

Real live qualification requires installation-owner authorization through the application's secure flow and provider secrets configured locally. No secrets should be pasted into chat.
