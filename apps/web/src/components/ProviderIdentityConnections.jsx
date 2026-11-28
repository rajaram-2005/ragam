import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, Field } from './ui.jsx'

const stamp = (value) => value ? new Date(value).toLocaleString() : 'Not reported'
const safeAuthorizationUrl = (value) => {
  const url = new URL(value)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('Core returned an authorization URL that is not HTTPS.')
  }
  if (url.username || url.password) throw new Error('Core returned an invalid authorization URL.')
  return url.href
}

/**
 * OAuth identity grants are deliberately separate from inference-provider credentials.
 * This component exposes the existing Core-owned authorization, refresh, probe and
 * revocation routes in the Provider Connection Center without implying that an identity
 * grant grants access to an AI model API.
 */
export default function ProviderIdentityConnections({ owner = false, onChanged }) {
  const [catalog, setCatalog] = useState(null)
  const [accounts, setAccounts] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')
  const [cloud, setCloud] = useState({ google: null, entra: null, aws: null })
  const [awsProfileName, setAwsProfileName] = useState('default')
  const [github, setGithub] = useState(null)
  const [installationId, setInstallationId] = useState('')

  const refresh = async () => {
    const snapshot = await api.providerAuthCatalog()
    setCatalog(snapshot)
    const configured = (snapshot.providers ?? []).filter((entry) => entry.configured)
    const rows = await Promise.all(configured.map(async (entry) => {
      try {
        const result = await api.providerOAuthAccounts(entry.id)
        return [entry.id, result.accounts ?? []]
      } catch (failure) {
        return [entry.id, [], failure]
      }
    }))
    setAccounts(Object.fromEntries(rows.map(([id, grants]) => [id, grants])))
    const firstError = rows.find((row) => row[2])?.[2]
    if (firstError) throw firstError
    return snapshot
  }

  useEffect(() => {
    if (!owner) return undefined
    let live = true
    Promise.all([refresh(), api.githubAppStatus()]).then(([, status]) => {
      if (live) setGithub(status)
    }).catch((failure) => { if (live) setError(failure) })
    return () => { live = false }
  }, [owner])

  const run = async (action, success) => {
    setBusy(true); setError(null); setNotice('')
    try {
      const result = await action()
      await refresh()
      setNotice(typeof success === 'function' ? success(result) : success)
      await onChanged?.()
      return result
    } catch (failure) {
      setError(failure)
      return null
    } finally {
      setBusy(false)
    }
  }

  const connect = async (providerId) => {
    setBusy(true); setError(null); setNotice('')
    try {
      const result = await api.startProviderOAuth(providerId)
      window.location.assign(safeAuthorizationUrl(result.authorizationUrl))
    } catch (failure) {
      setError(failure)
      setBusy(false)
    }
  }

  const checkGoogle = () => run(async () => {
    const result = await api.googleAdcProbe()
    setCloud((previous) => ({ ...previous, google: result }))
    return result
  }, (result) => `Google ADC source verified: ${result.source}. Qualification: ${result.qualification}; no token was returned.`)

  const checkAws = () => run(async () => {
    const result = await api.awsIdentityCenterProbe(awsProfileName)
    setCloud((previous) => ({ ...previous, aws: result }))
    return result
  }, (result) => `AWS IAM Identity Center profile ${result.profileName} supplied a temporary credential through the Core-host AWS CLI. Expires ${stamp(result.expiresAt)}; no key or session token was returned.`)

  const checkEntra = () => run(async () => {
    const result = await api.entraAzureCliProbe()
    setCloud((previous) => ({ ...previous, entra: result }))
    return result
  }, (result) => `Microsoft Entra CLI source verified: ${result.source}. Qualification: ${result.qualification}; no token was returned.`)

  const probeGitHub = () => run(async () => {
    const result = await api.githubAppProbe(installationId)
    setGithub((previous) => ({ ...(previous ?? {}), lastProbe: result }))
    return result
  }, (result) => `GitHub App installation ${result.installationId}: ${result.authenticated ? 'authenticated' : 'not authenticated'}; ${result.repositoryCount ?? 0} repositories visible. No installation token was returned.`)

  const revokeGitHub = () => {
    if (!window.confirm('Revoke cached installation tokens for this allowlisted GitHub App installation? This does not uninstall the App or revoke user OAuth grants.')) return
    void run(() => api.githubAppRevokeTokens(installationId), (result) => `GitHub App token revocation completed: ${result.revoked} token(s) revoked.`)
  }

  if (!owner) return null

  return <section className="provider-hardware connection-identity" aria-label="OAuth, OIDC and cloud identity accounts">
    <h3>Identity and cloud authentication</h3>
    <p className="small">These are real identity-provider flows configured by the Core operator. Their encrypted OAuth grants are separate from AI inference API keys: a successful identity probe does not establish model API entitlement or inference capability.</p>
    {error ? <Banner tone="bad" title={error.message} /> : null}
    {notice ? <Banner tone="info" title={notice} /> : null}
    {!catalog ? <p className="small">Loading the Core authentication registry…</p> : <>
      <p className="small">{catalog.enabled ? 'Generic OAuth/OIDC is enabled on Core.' : 'Generic OAuth/OIDC client configurations are not enabled on Core.'} Configure client IDs, secrets and trusted HTTPS endpoints using the operator-only AETHERIS_OAUTH_PROVIDERS secret. Client secrets are never entered in this browser.</p>
      {(catalog.providers ?? []).map((entry) => {
        const grants = accounts[entry.id] ?? []
        return <details className="connections" key={entry.id}>
          <summary>{entry.id} · {entry.protocols.join(' / ')} · {entry.configured ? 'configured on Core' : 'not configured'}</summary>
          <p className="small">{entry.notes}</p>
          {entry.id === 'cloudflare-access' ? <p className="small">Cloudflare Access uses its dedicated signed-assertion login route, not the generic authorization-code flow. Configure the Core-side team domain and audience, then protect the application origin with the corresponding Access application.</p> : entry.configured ? <>
            <Button busy={busy} disabled={busy} onClick={() => connect(entry.id)}>Authorize {entry.id} account (PKCE)</Button>
            {grants.length ? <ul className="small" aria-label={`${entry.id} OAuth identity grants`}>
              {grants.map((grant) => <li key={grant.id}>
                <strong>{grant.accountLabel}</strong>{grant.issuer ? ` · ${grant.issuer}` : ''}
                <div>Scopes: {grant.scopes?.length ? grant.scopes.join(', ') : 'none reported'}</div>
                <div>Access-token expiry: {stamp(grant.expiresAt)}</div>
                <div className="row">
                  <Button busy={busy} disabled={busy} onClick={() => void run(() => api.probeProviderOAuth(entry.id, grant.id), (result) => `${entry.id} identity probe passed (${result.probeKind}). No model inference was sent.`)}>Test identity</Button>
                  <Button busy={busy} disabled={busy} onClick={() => void run(() => api.refreshProviderOAuth(entry.id, grant.id), `${entry.id} token refresh completed.`)}>Refresh token</Button>
                  {entry.id === 'microsoft-entra'
                    ? <Button variant="danger" disabled={busy} onClick={() => {
                        if (!window.confirm('This revokes all Microsoft Entra sign-in sessions and application refresh tokens for this home-tenant member, not only this local grant. Continue?')) return
                        void run(() => api.revokeEntraSessions(grant.id), 'Microsoft Entra confirmed all-session revocation; the local grant and local Core sessions were removed.')
                      }}>Revoke all Entra sessions</Button>
                    : <Button variant="danger" disabled={busy} onClick={() => {
                        if (!window.confirm(`Remove the ${entry.id} authorization? Core will attempt only the configured vendor revocation contract; otherwise it removes only the local encrypted grant.`)) return
                        void run(() => api.revokeProviderOAuth(entry.id, grant.id), (result) => result.vendorRevocation === 'confirmed'
                          ? `${entry.id} vendor revocation confirmed; local grant removed.`
                          : `${entry.id} local grant removed; vendor revocation: ${result.vendorRevocation}. Check the vendor console if unsupported.`)
                      }}>Remove grant</Button>}
                </div>
              </li>)}
            </ul> : <p className="small">No identity grants saved for this provider.</p>}
          </> : <p className="small">Register this application's exact Core-generated callback URI in the provider's official console, then configure its client ID, secret, HTTPS endpoints and scopes in AETHERIS_OAUTH_PROVIDERS. Core validates the configured endpoints and requested scopes.</p>}
        </details>
      })}
    </>}
    <div className="connection-cloud-identity">
      <div className="connection-aws-identity">
        <strong>AWS IAM Identity Center (Amazon Bedrock)</strong>
        <p className="small">Core checks an already configured AWS CLI SSO profile and obtains temporary role credentials through the AWS CLI. Configure with aws configure sso and authenticate with aws sso login on the Core host. The AWS CLI owns its local SSO cache; no credentials are returned to this browser.</p>
        <Field label="AWS CLI SSO profile name"><input className="input" value={awsProfileName} onChange={(event) => setAwsProfileName(event.target.value)} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9_.-]{0,63}" disabled={busy} /></Field>
        <Button busy={busy} disabled={busy || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(awsProfileName)} onClick={checkAws}>Check AWS SSO profile</Button>
        {cloud.aws ? <p className="small">AWS SSO checked {stamp(cloud.aws.checkedAt)} · {cloud.aws.qualification} · expires {stamp(cloud.aws.expiresAt)}; key material returned: no.</p> : null}
      </div>
      <strong>Core-host cloud identity sources</strong>
      <p className="small">These checks prove that a CLI credential source can issue a token. The relevant Vertex AI or Azure OpenAI connection must still be configured and tested separately. CLI identities are not shipped in the stock Compose image.</p>
      <div className="row">
        <Button busy={busy} disabled={busy} onClick={checkGoogle}>Check Google ADC</Button>
        <Button busy={busy} disabled={busy} onClick={checkEntra}>Check Entra Azure CLI</Button>
      </div>
      {cloud.google ? <p className="small">Google ADC checked {stamp(cloud.google.checkedAt)} · {cloud.google.qualification}; token returned: no.</p> : null}
      {cloud.entra ? <p className="small">Entra CLI checked {stamp(cloud.entra.checkedAt)} · tenant {cloud.entra.tenant ?? 'not reported'} · {cloud.entra.qualification}; token returned: no.</p> : null}
      <p className="small">GitHub App: {github?.configured ? `configured · ${github.allowedInstallations} allowlisted installations` : 'not configured on Core'}; token returned to browser: no.</p>
      <Field label="Allowlisted GitHub App installation ID">
        <input className="input" inputMode="numeric" pattern="[1-9][0-9]{0,19}" value={installationId} onChange={(event) => setInstallationId(event.target.value)} disabled={busy} />
      </Field>
      <div className="row">
        <Button busy={busy} disabled={busy || !/^[1-9][0-9]{0,19}$/.test(installationId)} onClick={probeGitHub}>Test installation</Button>
        <Button variant="danger" busy={busy} disabled={busy || !/^[1-9][0-9]{0,19}$/.test(installationId)} onClick={revokeGitHub}>Revoke cached tokens</Button>
      </div>
      {github?.lastProbe ? <p className="small">Last probe: installation {github.lastProbe.installationId} · {github.lastProbe.authenticated ? 'authenticated' : 'not authenticated'} · {github.lastProbe.repositoryCount ?? 0} repositories.</p> : null}
    </div>
    <p className="small">OAuth callbacks return to a fixed server-owned route and require state, browser binding and owner-session validation. Unsupported provider-side revocation is reported as unsupported; deleting a local grant is not described as remote revocation.</p>
  </section>
}
