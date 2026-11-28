/**
 * Provider-specific authentication contracts layered over the shared OAuth/OIDC engine.
 * "generic" means the standards-based authorization-code path is available once an
 * operator supplies the provider's registered client and trusted endpoints. It does
 * not qualify the provider's vendor-specific APIs, ADC, app installations, or live access.
 */
const profile = (id, protocols, { special = [], scopeResponseSeparator = ' ', revocation = 'operator_configured', discovery = 'operator_configured', probeKind = 'oidc_userinfo', probeMethod = 'GET', probeScopes = [], probeUrl = null, authorizationParams = {}, genericAuthorizationCode = true, notes = '' } = {}) => Object.freeze({
  id,
  protocols: Object.freeze(protocols),
  genericAuthorizationCode,
  pkce: 'S256',
  scopeResponseSeparator,
  discovery,
  probeKind,
  probeMethod,
  probeScopes: Object.freeze(probeScopes),
  probeUrl,
  authorizationParams: Object.freeze(authorizationParams),
  revocation,
  special: Object.freeze(special),
  qualification: 'fixture_only',
  notes,
})

export const PROVIDER_OAUTH_PROFILES = Object.freeze([
  profile('google', ['oauth2', 'oidc'], {
    special: ['application_default_credentials', 'workload_identity'],
    discovery: 'google_oidc',
    probeScopes: ['openid'],
    probeUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    authorizationParams: { access_type: 'offline', include_granted_scopes: 'true' },
    revocation: 'google_token_endpoint',
    notes: 'Browser OAuth/OIDC is generic. Google ADC and workload identity are separate acquisition adapters.',
  }),
  profile('microsoft-entra', ['oauth2', 'oidc'], {
    probeKind: 'entra_user',
    probeScopes: ['User.Read'],
    probeUrl: 'https://graph.microsoft.com/v1.0/me',
    authorizationParams: { prompt: 'select_account' },
    special: ['tenant_aware_sso', 'workload_identity', 'managed_identity', 'azure_cli_credential_chain'],
    discovery: 'tenant_specific_oidc',
    revocation: 'entra_session_or_graph',
    notes: 'Tenant-specific issuer and authority are required. Browser SSO is generic; managed/workload identity and Graph session revocation are separate adapters.',
  }),
  profile('github', ['oauth2'], {
    special: ['github_app_jwt', 'installation_tokens', 'refresh_token_rotation'],
    scopeResponseSeparator: ',',
    discovery: 'not_applicable',
    probeKind: 'github_user',
    probeScopes: ['read:user'],
    probeUrl: 'https://api.github.com/user',
    revocation: 'github_oauth_app_grant',
    notes: 'OAuth App authorization is generic. GitHub App signing and installation tokens require a distinct adapter.',
  }),
  profile('gitlab', ['oauth2', 'oidc'], {
    probeKind: 'gitlab_user',
    probeScopes: ['read_user'],
    probeUrl: 'https://gitlab.com/api/v4/user',
    discovery: 'gitlab_oidc',
    revocation: 'gitlab_oauth_endpoint',
    notes: 'GitLab.com and self-managed instances require an explicitly trusted instance origin.',
  }),
  profile('okta', ['oauth2', 'oidc'], {
    discovery: 'issuer_discovery',
    probeScopes: ['openid'],
    revocation: 'rfc7009',
    notes: 'Use the intended Okta authorization-server issuer, not an arbitrary org API origin.',
  }),
  profile('auth0', ['oauth2', 'oidc'], {
    discovery: 'issuer_discovery',
    probeScopes: ['openid'],
    revocation: 'auth0_oauth_revoke',
    notes: 'Tenant issuer and API audience are operator-specific; revocation must use the same issuing client.',
  }),
  profile('keycloak', ['oauth2', 'oidc'], {
    discovery: 'realm_discovery',
    probeScopes: ['openid'],
    revocation: 'rfc7009',
    notes: 'Issuer and endpoints are realm-specific; public and confidential client modes differ.',
  }),
  profile('authentik', ['oauth2', 'oidc'], {
    discovery: 'application_slug_discovery',
    probeScopes: ['openid'],
    revocation: 'rfc7009',
    notes: 'Endpoints and issuer include the Authentik application slug.',
  }),
  profile('cloudflare-access', ['oidc'], {
    genericAuthorizationCode: false,
    probeKind: 'cloudflare_access_jwt',
    special: ['access_jwt_validation', 'service_tokens', 'managed_oauth'],
    discovery: 'operator_configured',
    revocation: 'cloudflare_access_session',
    notes: 'Use explicit Access application issuer/audience configuration. Access JWT validation, service tokens and Managed OAuth are distinct paths.',
  }),
  profile('discord', ['oauth2'], {
    discovery: 'not_applicable',
    probeKind: 'discord_user',
    probeScopes: ['identify'],
    probeUrl: 'https://discord.com/api/users/@me',
    revocation: 'discord_oauth_revoke',
    notes: 'OAuth2 user authorization; the Discord token-revocation endpoint uses confidential-client authentication.',
  }),
  profile('slack', ['oauth2', 'oidc'], {
    scopeResponseSeparator: ',',
    discovery: 'slack_oidc_or_operator',
    probeKind: 'slack_auth',
    probeMethod: 'POST',
    probeUrl: 'https://slack.com/api/auth.test',
    revocation: 'slack_auth_revoke',
    notes: 'Workspace installation OAuth and Sign in with Slack OIDC are distinct products; auth.revoke confirms access-token revocation, not refresh-token-family invalidation.',
  }),
])

const byId = new Map(PROVIDER_OAUTH_PROFILES.map((entry) => [entry.id, entry]))

export function providerOAuthProfile(providerId) {
  return byId.get(providerId) ?? null
}

export function providerOAuthCatalog(configured = []) {
  const active = new Set(configured)
  return PROVIDER_OAUTH_PROFILES.map((entry) => ({
    id: entry.id,
    protocols: [...entry.protocols],
    probeKind: entry.probeKind,
    probeMethod: entry.probeMethod,
    probeScopes: [...entry.probeScopes],
    probeUrl: entry.probeUrl,
    authorizationParams: { ...entry.authorizationParams },
    genericAuthorizationCode: entry.genericAuthorizationCode,
    pkce: entry.pkce,
    configured: active.has(entry.id),
    qualification: entry.qualification,
    special: [...entry.special],
    revocation: entry.revocation,
    notes: entry.notes,
  }))
}
