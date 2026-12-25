import React, { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, Disclosure, Field, Note } from './ui.jsx'
import ProviderCatalogue from './ProviderCatalogue.jsx'
import KlyvaronTiers from './KlyvaronTiers.jsx'
// `account` decides what this dialog offers. The gateway connection and its key belong to
// the installation, so only the owner account may change them: if the operator enables
// member registration, letting a member re-point the connection or delete the stored key
// would hand that member control of the owner's provider connection. A member still sees the connection and can
// use it, and is told why the controls are disabled rather than finding them inert.
//
// The runtime is a choice of destination, not a setting of the model. Each option is ONLINE
// inference: the request is sent to the endpoint entered here. A local Ollama or llama.cpp
// server is online in that sense, and the dialog says so rather than calling it local.
export const RUNTIME_OPTIONS = Object.freeze([
  { id: 'ollama', label: 'Ollama (on the Core host)', keyRequired: false, credential: 'api_key', placeholder: 'http://<core-host>:11434/v1', hint: 'Ollama\u2019s OpenAI-compatible base. The Core host must list this exact origin in AETHERIS_TRUSTED_ORIGINS. A key is optional.' },
  { id: 'llamacpp', label: 'llama.cpp server (on the Core host)', keyRequired: false, credential: 'api_key', placeholder: 'http://<core-host>:8080/v1', hint: 'Base of a running llama-server. The Core host must list this exact origin in AETHERIS_TRUSTED_ORIGINS. A key is needed only if the server was started with --api-key.' },
])
// A connection may be one of the built-in local runtimes, a catalogue vendor whose wire this build speaks,
// or a named custom endpoint. Pending adapters are never offered: the server refuses them, and an
// option that the server refuses is a promise this dialog cannot keep.
const CUSTOM_OPTION = { id: 'custom', label: 'Custom OpenAI-compatible endpoint', wire: 'openai_chat', credential: 'api_key' }
// A wire decides what the base URL points at and what the credential is. The server returns both
// on every catalogue entry and every saved connection; this table only supplies the sentence that
// tells a person what to paste, and a missing entry falls back to the generic OpenAI-compatible one.
const endpointFor = () => ({ placeholder: '', hint: 'Enter the documented API base URL. Private endpoints require an exact operator-trusted origin.' })
const CREDENTIAL_FOR_KIND = Object.freeze({
  none: { label: 'No credential', hint: 'This local service does not use an API credential.' },
  api_key: { label: 'API key', hint: 'Stored encrypted on the server; never saved in browser storage or returned by the API.' },
  service_account: { label: 'Service-account JSON', hint: 'Paste the downloaded service-account key file. It is validated and compacted on the server and encrypted at rest; the private key is never returned by the API.' },
  aws_credentials: { label: 'IAM credential JSON', hint: '{"accessKeyId":"\u2026","secretAccessKey":"\u2026"} with optional "sessionToken" and "region". The secret signs requests and is never returned by the API.' },
  // Firefly has no single API key. The client id is public; the secret is the credential.
  client_credentials: { label: 'Adobe client JSON', hint: '{"clientId":"\u2026","clientSecret":"\u2026"} from the Adobe Developer Console. Both are sealed server-side; the secret is never returned.' },
})
const credentialFor = (kind) => CREDENTIAL_FOR_KIND[kind] ?? CREDENTIAL_FOR_KIND.api_key
const gibibytes = (value) => Number.isSafeInteger(value) && value >= 0 ? `${(value / 1024 ** 3).toFixed(1)} GiB` : 'not reported'
// A saved connection that is not one of the built-in local runtimes still needs a label and a key rule on
// screen. Deriving both from the record the server returned is the only way this stays true when a
// catalogue entry is added: the client must not keep a second copy of the catalogue's facts.
const connectionOption = (connection) => ({
  id: connection.id,
  label: connection.label,
  keyRequired: connection.keyRequired,
  wire: connection.wire ?? null,
  credential: connection.credential ?? 'api_key',
  ...endpointFor(connection.wire),
})

// `provider` lets a caller render the dialog with a state already loaded — the server-render test
// does this because effects do not run there, and the browser effect below still refreshes it from
// the server so a stale prop cannot become stale state.
export default function ProviderSettings({ account, onClose, onChanged, provider: loaded = null }) {
  const owner = account?.role === 'owner'
  const dialog = useRef(null)
  const [provider, setProvider] = useState(loaded), [kind, setKind] = useState(loaded?.kind ?? 'ollama'), [url, setUrl] = useState(loaded?.baseUrl ?? ''), [key, setKey] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [notice, setNotice] = useState('')
  const [hardwareInfo, setHardwareInfo] = useState(null), [hardwareError, setHardwareError] = useState(null), [hardwareBusy, setHardwareBusy] = useState(false)
  // Non-fatal: the catalogue is information, and failing to load it must not stop somebody from
  // configuring or testing their connection.
  const [catalog, setCatalog] = useState(null)
  const [oauthCatalog, setOAuthCatalog] = useState(null)
  const [oauthAccounts, setOAuthAccounts] = useState({})
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState(null)
  const [authNotice, setAuthNotice] = useState('')
  const [cloudIdentity, setCloudIdentity] = useState({ google: null, entra: null, github: null })
  const [githubInstallationId, setGithubInstallationId] = useState('')
  const [addKind, setAddKind] = useState('')
  const [addUrl, setAddUrl] = useState(''), [addKey, setAddKey] = useState(''), [addAccountId, setAddAccountId] = useState('')
  const [addAccountLabel, setAddAccountLabel] = useState('Additional account')
  const [addScopes, setAddScopes] = useState('')
  const connections = provider?.connections ?? []
  // The saved connection, when it is for the runtime on screen. Test and remove act on that.
  const saved = connections.find((connection) => connection.id === kind) ?? null
  const selectedEvidence = saved?.modelDetails?.find((entry) => entry.id === saved?.selectedModel) ?? null
  const selectedVerification = saved?.verified?.[saved?.selectedModel] ?? null
  const runtimeOptions = [...RUNTIME_OPTIONS, ...connections
    .filter((connection) => !RUNTIME_OPTIONS.some((option) => option.id === connection.id))
    .map(connectionOption)]
    .map((option) => ({
      ...option,
      ...(catalog?.providers?.find((entry) => entry.id === option.id)?.authentication?.endpoint ?? {}),
      recommended: Boolean(catalog?.providers?.find((entry) => entry.id === option.id)?.recommended),
    }))
  // An id this dialog has never heard of must not be displayed as a different connection. If the server returned
  // a record for it, that record supplies the label and the key rule; only a totally unknown id
  // falls back, and the select will then show the first option while the state keeps the real id —
  // which the server, not this component, validates.
  const runtime = runtimeOptions.find((option) => option.id === kind)
    ?? (saved ? connectionOption(saved) : RUNTIME_OPTIONS[0])
  const addOptions = [
    ...(catalog?.providers ?? [])
      // Every catalogue entry this build can actually drive: a native wire or the
      // OpenAI-compatible transport. `pending` is excluded because the server refuses it.
      .filter((entry) => entry.status !== 'pending' && entry.wire !== null)
      .map((entry) => {
        const hasAccount = connections.some((connection) => (connection.providerId ?? connection.id.split('--acct-')[0]) === entry.id)
        return {
          id: entry.id,
          label: `${entry.recommended ? 'Recommended · ' : ''}${entry.label}${hasAccount ? ' — add another account' : ''}${entry.integrationType === 'gateway-routed' ? ' (gateway-routed API)' : entry.integrationType === 'openai-compatible' ? ' (OpenAI-compatible API)' : entry.integrationType === 'native-vendor' ? ' (native API)' : ''}`,
          recommended: Boolean(entry.recommended),
          wire: entry.wire,
          integrationType: entry.integrationType,
          credential: entry.credential ?? 'api_key',
          ...(entry.authentication?.endpoint ?? endpointFor(entry.wire)),
        }
      }),
    CUSTOM_OPTION,
  ].sort((a, b) => Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)) || a.label.localeCompare(b.label))
  // A provider may have more than one isolated account. Only the server decides
  // whether a new connection is an additional account or a new provider connection.
  const nextAddKind = addOptions.some((option) => option.id === addKind) ? addKind : (addOptions[0]?.id ?? '')
  const nextAdd = addOptions.find((option) => option.id === nextAddKind) ?? CUSTOM_OPTION
  const nextAddHasAccounts = connections.some((connection) => (connection.providerId ?? connection.id.split('--acct-')[0]) === nextAddKind)
  const addCredential = credentialFor(nextAdd.credential)
  const refreshOAuthState = async () => {
    const snapshot = await api.providerAuthCatalog()
    setOAuthCatalog(snapshot)
    const configured = (snapshot.providers ?? []).filter((entry) => entry.configured)
    const rows = await Promise.all(configured.map(async (entry) => {
      try {
        const result = await api.providerOAuthAccounts(entry.id)
        return [entry.id, result.accounts ?? []]
      } catch (error) {
        return [entry.id, [], error]
      }
    }))
    setOAuthAccounts(Object.fromEntries(rows.map(([id, accounts]) => [id, accounts])))
    const firstError = rows.find((row) => row[2])?.[2]
    if (firstError) throw firstError
    return snapshot
  }
  const runAuthAction = async (action) => {
    setAuthBusy(true); setAuthError(null); setAuthNotice('')
    try {
      const result = await action()
      await refreshOAuthState()
      return result
    } catch (error) {
      setAuthError(error)
      return null
    } finally {
      setAuthBusy(false)
    }
  }
  const startOAuth = async (providerId) => {
    setAuthBusy(true); setAuthError(null); setAuthNotice('')
    try {
      const result = await api.startProviderOAuth(providerId)
      window.location.assign(result.authorizationUrl)
    } catch (error) {
      setAuthError(error)
      setAuthBusy(false)
    }
  }
  useEffect(() => {
    dialog.current?.showModal()
    api.provider().then((s) => {
      setProvider(s); setKind(s.kind ?? 'ollama'); setUrl(s.baseUrl)
      const activeConnection = s.connections?.find((connection) => connection.id === s.kind)
      setAddAccountId(activeConnection?.options?.accountId ?? s.options?.accountId ?? '')
    }).catch(setError)
    api.catalog().then(setCatalog).catch(() => setCatalog(null))
    if (owner) {
      refreshOAuthState().catch(setAuthError)
      api.githubAppStatus().then((status) => setCloudIdentity((current) => ({ ...current, github: status }))).catch(() => {})
    }
    return () => { dialog.current?.close() }
  }, [])
  const act = async (action) => {
    setBusy(true); setError(null); setNotice(''); setHardwareInfo(null); setHardwareError(null)
    try {
      const result = await action(); setProvider(result); setKind(result.kind ?? kind); setUrl(result.baseUrl); setKey(''); await onChanged?.()
      return result
    } catch (e) { setError(e); return null } finally { setBusy(false) }
  }
  const inspectComfyHardware = async (connectionId = kind) => {
    setHardwareBusy(true); setHardwareError(null)
    try { setHardwareInfo(await api.providerHardware(connectionId)) } catch (e) { setHardwareError(e) } finally { setHardwareBusy(false) }
  }
  const chooseRuntime = (id) => {
    setKind(id); setKey(''); setError(null); setNotice(''); setHardwareInfo(null); setHardwareError(null)
    // A different runtime is a different recipient, so its endpoint is entered afresh, never copied from the old one.
    const saved = provider?.connections?.find((connection) => connection.id === id)
    setUrl(saved?.baseUrl ?? (provider && provider.kind === id ? provider.baseUrl : ''))
    setAddAccountId(saved?.options?.accountId ?? '')
  }
  return <dialog className="provider-dialog" ref={dialog} onCancel={(e) => { e.preventDefault(); if (!busy) onClose() }} aria-labelledby="provider-settings-title">
    <div className="row between"><h2 id="provider-settings-title">Provider Settings</h2><Button disabled={busy} onClick={onClose}>Close</Button></div>
    <p className="lede">Connect a cloud API or a local service you run. Chat, Image and Video use separate provider connections.</p>
    <Disclosure label="How connections work">
      <p>Connect cloud APIs (OpenAI/ChatGPT, Anthropic/Claude, Google Gemini and others) or an operator-run local service. “Recommended” marks major model providers and API platforms plus selected self-hosted runtimes for optional downloaded models; it is not a live check or a guarantee of quality, reliability, capability, or price. Chat, Image and Video use separate provider connections. Configure Image Studio and Video Studio generation routes in their respective workspaces; each request goes only to the selected connection, with no automatic fallback. API access and charges are controlled by the provider; a ChatGPT or Claude consumer subscription should not be assumed to include API usage. Local Ollama, llama.cpp and ComfyUI endpoints must be reachable from Core and their exact origins listed in AETHERIS_TRUSTED_ORIGINS. Ragam does not install local services or model weights.</p>
    </Disclosure>
    {owner ? null : <Banner tone="info" title="Read-only for this account"><Note terse="Ask the owner to change the connection." detail="Only the owner account of this installation can change its gateway connection or key. You can still choose a model and chat through the connection that is configured." /></Banner>}
    {error ? <Banner tone="bad" title={error.message} /> : null}
    {notice ? <Banner tone="info" title={notice} /> : null}
    {owner ? <section className="provider-hardware" aria-label="OAuth and provider identity accounts">
      <strong>Provider identity accounts</strong>
      <Note terse="OAuth is separate from API keys." label="Details" detail="Manage OAuth 2.0 / OIDC authorizations separately from inference API keys. Tokens and client secrets stay encrypted on the Core host. Only providers configured by the operator are connectable here; fixture coverage is not live vendor qualification." />
      {authError ? <Banner tone="bad" title={authError.message} /> : null}
      {authNotice ? <Banner tone="info" title={authNotice} /> : null}
      {!oauthCatalog ? <p className="small">Loading the Core authentication registry…</p> : <>
        {(oauthCatalog.providers ?? []).map((entry) => {
          const grants = oauthAccounts[entry.id] ?? []
          return <details className="connections" key={entry.id}>
            <summary>{entry.id} · {entry.protocols.join(' / ')} · {entry.configured ? 'configured on Core' : 'not configured'}</summary>
            <p className="small">{entry.notes}</p>
            {entry.id === 'cloudflare-access'
              ? <p className="small">Cloudflare Access uses a dedicated signed-assertion SSO adapter, not the generic authorization-code flow. Configure AETHERIS_CLOUDFLARE_ACCESS_TEAM_DOMAIN and AETHERIS_CLOUDFLARE_ACCESS_AUD on the Core host, then protect the app origin with Cloudflare Access.</p>
              : entry.configured ? <>
              <Button busy={authBusy} disabled={authBusy} onClick={() => startOAuth(entry.id)}>Connect {entry.id} account</Button>
              {grants.length ? <ul className="small" aria-label={`${entry.id} OAuth accounts`}>
                {grants.map((grant) => <li key={grant.id}>
                  <strong>{grant.accountLabel}</strong>
                  {grant.issuer ? ` · ${grant.issuer}` : ''}
                  <div>Scopes: {grant.scopes?.length ? grant.scopes.join(', ') : 'none reported'}</div>
                  <div>Access-token expiry: {grant.expiresAt ? new Date(grant.expiresAt).toLocaleString() : 'not reported'}</div>
                  <div className="row">
                    <Button busy={authBusy} disabled={authBusy} onClick={() => runAuthAction(async () => {
                      const result = await api.probeProviderOAuth(entry.id, grant.id)
                      setAuthNotice(`${entry.id} · ${grant.accountLabel}: authentication probe passed (${result.probeKind}). No model inference was sent.`)
                      return result
                    })}>Test authentication</Button>
                    <Button busy={authBusy} disabled={authBusy} onClick={() => runAuthAction(async () => {
                      const result = await api.refreshProviderOAuth(entry.id, grant.id)
                      setAuthNotice(`${entry.id} · ${grant.accountLabel}: token refresh completed.`)
                      return result
                    })}>Refresh token</Button>
                    {entry.id === 'microsoft-entra'
                      ? <Button variant="danger" disabled={authBusy} onClick={() => {
                          if (!window.confirm('This revokes all Microsoft Entra sign-in sessions and application refresh tokens for this home-tenant member, not just this Ragam grant. Continue?')) return
                          runAuthAction(async () => {
                            const result = await api.revokeEntraSessions(grant.id)
                            setAuthNotice('Microsoft Entra confirmed all-session revocation; the local grant and local Core sessions were removed.')
                            return result
                          })
                        }}>Revoke all Entra sessions</Button>
                      : <Button variant="danger" disabled={authBusy} onClick={() => {
                          if (!window.confirm(`Remove the ${entry.id} authorization? The server will attempt only the configured vendor revocation contract; otherwise it removes the local encrypted grant.`)) return
                          runAuthAction(async () => {
                            const result = await api.revokeProviderOAuth(entry.id, grant.id)
                            setAuthNotice(result.vendorRevocation === 'confirmed'
                              ? `${entry.id} vendor revocation was confirmed and the local grant was removed.`
                              : `${entry.id} local grant was removed; vendor revocation status: ${result.vendorRevocation}. Check the provider console if revocation is unsupported.`)
                            return result
                          })
                        }}>Remove grant</Button>}
                  </div>
                </li>)}
              </ul> : <p className="small">No OAuth accounts are connected for this provider.</p>}
            </> : <p className="small">Set this provider's registered client configuration in the Core host's AETHERIS_OAUTH_PROVIDERS secret and set AETHERIS_PROVIDER_PUBLIC_ORIGIN. Restart Core to load changes. No client secret is accepted by this browser form.</p>}
          </details>
        })}
      </>}
      <Note terse="Never paste tokens into Chat." label="Details" detail={<>Redirect URIs are generated by Core as <code>/api/provider-auth/{'{provider-id}'}/callback</code>. Register the exact callback shown in the operator setup guide. Never enter website passwords, provider tokens or client secrets in Chat.</>} />
      <div className="provider-hardware" aria-label="Cloud identity sources">
        <strong>Core-host identity sources</strong>
        <Note terse="Checked on Core, not in the browser." label="Details" detail="These checks inspect operator-provisioned identities on the machine running Core. They do not transfer credentials to the browser or qualify a live vendor API." />
        <div className="row">
          <Button busy={authBusy} disabled={authBusy} onClick={async () => {
            setAuthBusy(true); setAuthError(null); setAuthNotice('')
            try {
              const result = await api.googleAdcProbe()
              setCloudIdentity((current) => ({ ...current, google: result }))
              setAuthNotice(`Google ADC source detected: ${result.source}; qualification: ${result.qualification}. No bearer token was returned.`)
            } catch (error) { setAuthError(error) } finally { setAuthBusy(false) }
          }}>Check Google ADC</Button>
          <Button busy={authBusy} disabled={authBusy} onClick={async () => {
            setAuthBusy(true); setAuthError(null); setAuthNotice('')
            try {
              const result = await api.entraAzureCliProbe()
              setCloudIdentity((current) => ({ ...current, entra: result }))
              setAuthNotice(`Microsoft Entra CLI source detected: ${result.source}; qualification: ${result.qualification}. No bearer token was returned.`)
            } catch (error) { setAuthError(error) } finally { setAuthBusy(false) }
          }}>Check Entra Azure CLI</Button>
        </div>
        {cloudIdentity.github ? <p className="small">GitHub App: {cloudIdentity.github.configured ? `configured · ${cloudIdentity.github.allowedInstallations} allowlisted installations` : 'not configured on Core'}; token returned to browser: no.</p> : <p className="small">GitHub App status is checked by the Core server when the panel opens.</p>}
        {cloudIdentity.github?.lastProbe ? <p className="small">Last GitHub App probe: installation {cloudIdentity.github.lastProbe.installationId}, {cloudIdentity.github.lastProbe.authenticated ? 'authenticated' : 'not authenticated'}, {cloudIdentity.github.lastProbe.repositoryCount ?? 0} repositories visible. No installation token was returned.</p> : null}
        {cloudIdentity.google ? <p className="small">Google ADC last checked: {cloudIdentity.google.checkedAt ?? cloudIdentity.google.source}; status is credential-source evidence only.</p> : null}
        {cloudIdentity.entra ? <p className="small">Entra CLI last checked: {cloudIdentity.entra.checkedAt ?? cloudIdentity.entra.source}; status is credential-source evidence only.</p> : null}
        <Field label="GitHub App installation ID" hint="Enter an installation ID that the operator has explicitly allowlisted in AETHERIS_GITHUB_APP on the Core host. This never accepts a private key or token.">
          <input className="input" inputMode="numeric" pattern="[1-9][0-9]{0,19}" value={githubInstallationId} onChange={(e) => setGithubInstallationId(e.target.value)} disabled={authBusy} />
        </Field>
        <div className="row">
          <Button busy={authBusy} disabled={authBusy || !/^[1-9][0-9]{0,19}$/.test(githubInstallationId)} onClick={async () => {
            setAuthBusy(true); setAuthError(null); setAuthNotice('')
            try {
              const result = await api.githubAppProbe(githubInstallationId)
              setCloudIdentity((current) => ({ ...current, github: { ...(current.github ?? {}), lastProbe: result } }))
              setAuthNotice(`GitHub App installation ${result.installationId} probe: ${result.authenticated ? 'authenticated' : 'not authenticated'}. No installation token was returned.`)
            } catch (error) { setAuthError(error) } finally { setAuthBusy(false) }
          }}>Test installation</Button>
          <Button variant="danger" disabled={authBusy || !/^[1-9][0-9]{0,19}$/.test(githubInstallationId)} onClick={() => {
            if (!window.confirm('Revoke cached installation tokens for this allowlisted GitHub App installation? This does not uninstall the App or revoke user OAuth grants.')) return
            setAuthBusy(true); setAuthError(null); setAuthNotice('')
            api.githubAppRevokeTokens(githubInstallationId).then((result) => setAuthNotice(`GitHub App installation token revocation completed: ${result.revoked} token(s) revoked.`)).catch(setAuthError).finally(() => setAuthBusy(false))
          }}>Revoke cached tokens</Button>
        </div>
      </div>
    </section> : null}
    <form onSubmit={async (e) => { e.preventDefault(); if (await act(() => api.saveProvider(kind, { baseUrl: url, ...(key ? { apiKey: key } : {}), ...(kind === 'fireworks' ? { options: { accountId: addAccountId } } : {}) }))) setNotice('Connection saved. Test it to fetch models; no prompt is sent by that test.') }}>
      <Field label="Connection" hint="Which saved connection this form edits. Saving a Chat connection activates it; Image and Video connections remain separate and are selected in their own Studio areas.">
        <select aria-label="Connection" className="select" value={kind} onChange={(e) => chooseRuntime(e.target.value)} disabled={busy || !provider || !owner}>
          {runtimeOptions.map((r) => <option key={r.id} value={r.id}>{r.recommended ? `${r.label} · Recommended` : r.label}</option>)}
        </select>
      </Field>
      <Field label={`${runtime.label} API base URL`} hint={runtime.hint}><input autoFocus className="input" type="url" required value={url} placeholder={runtime.placeholder} onChange={(e) => setUrl(e.target.value)} disabled={busy || !provider || !owner} /></Field>
      {kind === 'fireworks' ? <Field label="Fireworks account ID" hint="Required to retrieve your account-scoped model list. Changing this account ID requires supplying the API key again because the destination changes.">
        <input className="input" type="text" required maxLength={128} pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,127}" value={addAccountId} onChange={(e) => setAddAccountId(e.target.value)} disabled={busy || !provider || !owner} />
      </Field> : null}
      {runtime.credential === 'none' ? <p className="small">{credentialFor(runtime.credential).hint}</p> : <Field
        label={`${credentialFor(runtime.credential).label}${runtime.keyRequired ? '' : ' (optional)'}`}
        hint={saved?.keyConfigured
          ? 'A credential is stored securely on the server. Leave blank to keep it for the same runtime and endpoint.'
          : credentialFor(runtime.credential).hint}
      >
        {runtime.credential === 'api_key'
          ? <input className="input" type="password" autoComplete="new-password" value={key} maxLength={8192} onChange={(e) => setKey(e.target.value)} disabled={busy || !provider || !owner} />
          : <textarea className="textarea" autoComplete="off" spellCheck={false} rows={5} value={key} maxLength={16384} onChange={(e) => setKey(e.target.value)} disabled={busy || !provider || !owner} />}
      </Field>}
      <Button type="submit" variant="primary" busy={busy} disabled={!provider || !url || !owner}>Save connection</Button>
    </form>
    <div className="row" style={{ marginTop: 16 }}>
      <Button busy={busy} disabled={!owner || !saved?.configured || url !== saved?.baseUrl || Boolean(key) || (kind === 'fireworks' && addAccountId !== saved?.options?.accountId)} onClick={async () => {
        const s = await act(() => api.testProvider(kind))
        if (s) {
          setNotice(`Model-list check completed: ${s.connections?.find((entry) => entry.id === kind)?.models.length ?? 0} listed models. Curated lists do not verify authentication or endpoint health; inference is separate.`)
          if (kind === 'comfyui') await inspectComfyHardware(kind)
        }
      }}>Test connection &amp; refresh models</Button>
      <Button variant="danger" disabled={busy || !owner || !saved} onClick={async () => { if (window.confirm('Remove the connection and any stored key? Your conversations are kept.')) { if (await act(() => api.removeProvider(kind))) setNotice('Connection and stored credential removed.') } }}>Remove connection</Button>
    </div>
    {runtime.wire === 'comfyui_images' ? <section className="provider-hardware" aria-label="ComfyUI hardware report">
      <div className="row between">
        <strong>ComfyUI hardware and checkpoints</strong>
        <Button busy={hardwareBusy} disabled={!owner || !saved?.configured || busy} onClick={() => inspectComfyHardware(kind)}>{hardwareInfo ? 'Refresh hardware report' : 'Detect hardware'}</Button>
      </div>
      <Note terse="ComfyUI must be reachable from Core." label="Details" detail="ComfyUI must be reachable from the Core container. After testing the connection, Ragam reads ComfyUI’s own device report. This works even when Core runs in Docker and cannot inspect the Windows host directly." />
      {hardwareError ? <Banner tone="warn" title="Hardware report unavailable"><p>{hardwareError.message}</p></Banner> : null}
      {hardwareInfo ? <>
        {hardwareInfo.devices.length
          ? <ul className="small">{hardwareInfo.devices.map((device) => <li key={`${device.index}-${device.name ?? 'device'}`}>
              {device.name ?? `Device ${device.index + 1}`} · {device.backend ?? 'backend not reported'} · VRAM {gibibytes(device.vramTotalBytes)} total, {gibibytes(device.vramFreeBytes)} free at detection
            </li>)}</ul>
          : <p className="small">ComfyUI reported no accelerator devices. This does not prove that the service is CPU-only.</p>}
        <p className="small"><strong>Installed checkpoints:</strong> {saved?.models?.length
          ? `${saved.models.slice(0, 10).join(', ')}${saved.models.length > 10 ? `, and ${saved.models.length - 10} more (available in the Image model list)` : ''}`
          : 'none listed; use Test connection & refresh models to discover them.'}</p>
        <Note terse="Informational only." label="Details" detail="This report does not qualify a checkpoint’s hardware compatibility or a Klyvaron tier. Ragam does not choose, download or silently substitute a model." />
      </> : null}
    </section> : null}
    {selectedEvidence ? <p className="small" aria-label="Selected model capability evidence">
      Catalogue evidence for <strong>{selectedEvidence.name}</strong>: input {selectedEvidence.capabilities.input.join(', ')}, output {selectedEvidence.capabilities.output.join(', ')}
      {selectedEvidence.capabilities.contextTokens ? `, context window ${selectedEvidence.capabilities.contextTokens.toLocaleString()} tokens` : ''}.
      Streaming: {selectedEvidence.capabilities.streaming}; tools and structured output: not exposed by RAGAM Chat.
      {selectedVerification ? ` A text inference succeeded at ${selectedVerification}; this does not qualify streaming or other capabilities.` : ' No successful text inference has been recorded for this model yet.'}
    </p> : null}
    <Note terse="Model selection lives in Chat. No automatic fallback." label="Details" detail="Model selection lives in Chat. Model-list success is not inference verification. No automatic fallback. Remote requests may incur provider charges; this catalogue does not certify free tiers or quotas. Self-hosted inference avoids a vendor API bill but still uses your hardware, electricity and appropriately licensed weights. Image and Video default to native Klyvaron; optional adapters are selected separately in each Studio and are never used as automatic fallbacks." />
    {provider ? <details className="connections" style={{ marginTop: 20 }} open={(provider.connections?.length ?? 0) > 1}>
      <summary>Saved connections ({provider.connections?.length ?? 0})</summary>
      <Note terse="One encrypted credential each." label="Details" detail="Each connection has its own encrypted credential. Only Chat connections can become the active Chat destination. Image and Video connections are selected separately in their Studio areas." />
      <ul className="small" aria-label="Saved connections">
        {(provider.connections ?? []).map((connection) => <li key={connection.id}>
          <strong>{connection.label}</strong>{connection.accountLabel && connection.accountLabel !== 'Default account' ? ` · ${connection.accountLabel}` : ''} — {connection.configured ? (connection.baseUrl || 'configured') : 'not configured'}
          {connection.modality === 'image'
            ? <span> · Image Studio</span>
            : connection.modality === 'video'
              ? <span> · Video Studio</span>
              : connection.id === provider.active
                ? <strong> · active Chat</strong>
                : <Button disabled={busy || !owner} onClick={async () => { if (await act(() => api.activateProvider(connection.id, 'chat'))) setNotice(`${connection.label} is now the active Chat connection.`) }}>Use for Chat</Button>}
          <Button variant="danger" disabled={busy || !owner} onClick={async () => {
            if (window.confirm(`Remove the ${connection.label} connection and its stored key? Other connections are kept.`)) {
              if (await act(() => api.removeProvider(connection.id))) setNotice(`${connection.label} removed.`)
            }
          }}>Remove</Button>
        </li>)}
      </ul>
      {addOptions.length ? <form onSubmit={async (e) => {
        e.preventDefault()
        if (!nextAddKind) return
        const body = {
          baseUrl: addUrl,
          ...(addKey ? { apiKey: addKey } : {}),
          ...(nextAddKind === 'fireworks' ? { options: { accountId: addAccountId } } : {}),
        }
        const result = nextAddHasAccounts
          ? await act(() => api.createProviderAccount(nextAddKind, {
              ...body,
              accountLabel: addAccountLabel.trim() || 'Additional account',
              scopes: addScopes.split(/[\s,]+/).map((scope) => scope.trim()).filter(Boolean),
            }))
          : await act(() => api.saveProvider(nextAddKind, body))
        if (result) {
          const createdId = result.createdConnectionId ?? nextAddKind
          const created = result.connections?.find((connection) => connection.id === createdId)
          setKind(createdId)
          setUrl(created?.baseUrl ?? addUrl)
          setAddKey(''); setAddUrl(''); setAddAccountId('')
          setAddAccountLabel('Additional account'); setAddScopes('')
          setNotice(nextAddHasAccounts
            ? `Additional ${nextAddKind} account saved as ${created?.accountLabel ?? addAccountLabel}. It was not made the active request destination.`
            : created?.modality === 'image'
              ? 'Image connection saved. Select it from the Generation route in Image Studio and test it to fetch models.'
              : created?.modality === 'video'
                ? 'Video connection saved. Select it from the Generation route in Video Studio and test it to fetch models.'
                : 'Chat connection saved and made active. Test it to fetch models; no prompt is sent by that test.')
        }
      }}>
        <Field label="Add a connection" hint="A catalogue provider whose wire format this build implements, or a custom endpoint. Providers with pending adapters are not listed.">
          <select aria-label="Add a connection" className="select" value={nextAddKind} onChange={(e) => setAddKind(e.target.value)} disabled={busy || !owner}>
            {addOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </Field>
        {nextAddHasAccounts ? <Field label="Account label" hint="A separate label for this provider credential. Existing accounts are never overwritten.">
          <input className="input" type="text" required maxLength={80} value={addAccountLabel} onChange={(e) => setAddAccountLabel(e.target.value)} disabled={busy || !owner} />
        </Field> : null}
        <Field label="API base URL" hint={`${nextAdd.hint ?? 'Including /v1 if the endpoint needs it.'} Must be public HTTPS unless the operator trusts this exact origin.`}>
          <input className="input" type="url" required value={addUrl} placeholder={nextAdd.placeholder ?? 'https://api.example.com/v1'} onChange={(e) => setAddUrl(e.target.value)} disabled={busy || !owner} />
        </Field>
        {nextAddHasAccounts ? <Field label="Account metadata scopes (optional)" hint="Space- or comma-separated metadata labels for this credential. They do not request, grant or expand permissions at the provider.">
          <input className="input" type="text" value={addScopes} onChange={(e) => setAddScopes(e.target.value)} disabled={busy || !owner} />
        </Field> : null}
        {nextAddKind === 'fireworks' ? <Field label="Fireworks account ID" hint="Required for the account-scoped model catalogue. This is configuration metadata, not a credential.">
          <input className="input" type="text" required maxLength={128} pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,127}" value={addAccountId} onChange={(e) => setAddAccountId(e.target.value)} disabled={busy || !owner} />
        </Field> : null}
        {nextAdd.credential === 'none' ? <p className="small">{addCredential.hint}</p> : <Field label={addCredential.label} hint={`${addCredential.hint} Leave blank only for endpoints that need none.`}>
          {nextAdd.credential === 'api_key'
            ? <input className="input" type="password" autoComplete="new-password" value={addKey} maxLength={8192} onChange={(e) => setAddKey(e.target.value)} disabled={busy || !owner} />
            : <textarea className="textarea" autoComplete="off" spellCheck={false} rows={5} value={addKey} maxLength={16384} onChange={(e) => setAddKey(e.target.value)} disabled={busy || !owner} />}
        </Field>}
        <Button type="submit" disabled={busy || !owner || !addUrl}>Save and use</Button>
      </form> : null}
    </details> : null}
    <KlyvaronTiers providers={provider} owner={owner} onChanged={onChanged} />
    <ProviderCatalogue catalog={catalog} />
  </dialog>
}
