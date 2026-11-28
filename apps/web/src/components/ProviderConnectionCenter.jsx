import React, { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { filterConnections, officialLink, readableState } from '../provider-connections.js'
import { Banner, Button, Field } from './ui.jsx'
import ProviderIdentityConnections from './ProviderIdentityConnections.jsx'

const time = (value) => value ? new Date(value).toLocaleString() : 'Not recorded'
function OfficialLink({ href, children }) {
  const safe = officialLink(href)
  return safe ? <a href={safe} target="_blank" rel="noopener noreferrer">{children} ↗</a> : null
}
function Health({ provider, active, selectedConnection, selectedHealth }) {
  const health = selectedHealth ?? provider.health ?? {}
  const connection = selectedConnection ?? provider.connection
  return <dl className="connection-health">
    <div><dt>Connection state</dt><dd>{readableState(health.state)}</dd></div>
    <div><dt>Authentication validity</dt><dd>{readableState(health.authentication)}</dd></div>
    <div><dt>Endpoint health</dt><dd>{readableState(health.endpoint)}</dd></div>
    <div><dt>Model discovery</dt><dd>{readableState(health.discovery)}</dd></div>
    <div><dt>Inference verification</dt><dd>{readableState(health.inference)}</dd></div>
    <div><dt>Credential expiration</dt><dd>{connection?.credentialExpiresAt ? time(connection.credentialExpiresAt) : 'Not reported'}</dd></div>
    <div><dt>Access token expiration</dt><dd>{time(health.tokenExpiresAt)}</dd></div>
    <div><dt>Token renewal</dt><dd>{provider.authentication?.credentialType === 'client_credentials' ? 'Automatic server-side exchange on demand' : 'No refresh-token workflow configured'}</dd></div>
    <div><dt>Last successful test</dt><dd>{time(health.lastSuccessAt)}</dd></div>
    <div><dt>Last failure</dt><dd>{time(health.lastFailureAt)}{health.errorCategory ? ` · ${readableState(health.errorCategory)}` : ''}</dd></div>
    <div><dt>Active connection</dt><dd>{active === connection?.id ? 'Yes' : 'No'}</dd></div>
  </dl>
}

export default function ProviderConnectionCenter({ account, onClose, onChanged, onAdvanced, catalog: loaded = null, provider: loadedState = null, initialProviderId = null }) {
  const owner = account?.role === 'owner'
  const dialog = useRef(null), credentialForm = useRef(null), detailTitle = useRef(null)
  const [catalog, setCatalog] = useState(loaded), [saved, setSaved] = useState(loadedState)
  const initialRecord = (loadedState?.connections ?? []).find((entry) => entry.id === initialProviderId)
    ?? (loadedState?.connections ?? []).find((entry) => entry.id.startsWith(`${initialProviderId}--acct-`))
    ?? null
  const [filters, setFilters] = useState({ search: '', category: '', authentication: '', status: '' })
  const [selectedId, setSelectedId] = useState(initialProviderId), [busy, setBusy] = useState(false)
  const [error, setError] = useState(null), [notice, setNotice] = useState('')
  const [url, setUrl] = useState(''), [timeoutMs, setTimeoutMs] = useState(30000)
  const [accountId, setAccountId] = useState(''), [model, setModel] = useState(''), [consent, setConsent] = useState(false)
  const [selectedAccountId, setSelectedAccountId] = useState(initialRecord?.id ?? null), [addingAccount, setAddingAccount] = useState(false)
  const [accountLabel, setAccountLabel] = useState('Additional account'), [scopes, setScopes] = useState('')
  const [authMode, setAuthMode] = useState(initialRecord?.authMode ?? 'credential'), [projectId, setProjectId] = useState(initialRecord?.options?.projectId ?? ''), [location, setLocation] = useState(initialRecord?.options?.location ?? 'us-central1'), [tenantId, setTenantId] = useState(initialRecord?.options?.tenantId ?? ''), [awsProfileName, setAwsProfileName] = useState(initialRecord?.options?.profileName ?? 'default'), [awsRegion, setAwsRegion] = useState(initialRecord?.options?.region ?? 'us-east-1')
  const providers = catalog?.providers ?? []
  const selected = providers.find((entry) => entry.id === selectedId)
  const accountConnections = selected ? (saved?.connections ?? []).filter((entry) => entry.id === selected.id || entry.id.startsWith(`${selected.id}--acct-`)) : []
  const defaultConnection = accountConnections.find((entry) => entry.id === selected?.id) ?? accountConnections[0] ?? selected?.connection ?? null
  const connection = accountConnections.find((entry) => entry.id === selectedAccountId) ?? defaultConnection
  const connectionId = connection?.id ?? selected?.id
  const activeConnectionId = selected?.authentication?.modality === 'chat' ? saved?.active : saved?.preferred?.[selected?.authentication?.modality]
  const health = connection?.connectionCheck && Object.keys(connection.connectionCheck).length ? connection.connectionCheck : selected?.health
  const visible = filterConnections(providers, filters)
  const classifications = [...new Set(providers.map((entry) => entry.authentication?.classification).filter(Boolean))].sort()
  const states = [...new Set(providers.map((entry) => entry.health?.state).filter(Boolean))].sort()
  const refresh = async () => {
    const [nextCatalog, nextSaved] = await Promise.all([api.catalog(), api.provider()])
    setCatalog(nextCatalog); setSaved(nextSaved)
  }
  useEffect(() => {
    dialog.current?.showModal()
    let live = true
    Promise.all([api.catalog(), api.provider()]).then(([c, s]) => { if (live) { setCatalog(c); setSaved(s) } }).catch((e) => { if (live) setError(e) })
    if (window.location.hash === '#provider-identity-grant-saved') {
      setNotice('OAuth/OIDC identity grant saved in the encrypted identity vault. It is separate from inference API credentials; no model API entitlement or inference has been verified.')
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
    } else if (window.location.hash === '#provider-authorization-saved') {
      setNotice('Browser authorization saved an encrypted OpenRouter API key. Test the connection next; inference has not been verified.')
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
    }
    return () => { live = false; dialog.current?.close() }
  }, [])
  const choose = (provider) => {
    const matches = (saved?.connections ?? []).filter((entry) => entry.id === provider.id || entry.id.startsWith(`${provider.id}--acct-`))
    const record = matches.find((entry) => entry.id === provider.id) ?? matches[0] ?? provider.connection ?? null
    setSelectedId(provider.id); setSelectedAccountId(record?.id ?? provider.id); setUrl(record?.baseUrl ?? provider.authentication?.apiBaseUrl ?? '')
    setTimeoutMs(record?.timeoutMs ?? 30000); setAccountId(record?.options?.accountId ?? '')
    setAuthMode(record?.authMode ?? 'credential'); setProjectId(record?.options?.projectId ?? ''); setLocation(record?.options?.location ?? 'us-central1'); setTenantId(record?.options?.tenantId ?? ''); setAwsProfileName(record?.options?.profileName ?? 'default'); setAwsRegion(record?.options?.region ?? 'us-east-1')
    setModel(record?.selectedModel ?? ''); setConsent(false); setAddingAccount(false); setAccountLabel('Additional account'); setScopes(''); setError(null); setNotice(''); credentialForm.current?.reset()
    // Details precede the cards so mobile/keyboard users do not need to traverse the
    // complete catalogue after each selection.
    requestAnimationFrame(() => detailTitle.current?.focus())
  }
  const act = async (action, message) => {
    setBusy(true); setError(null); setNotice(''); setConsent(false)
    try { await action(); setNotice(message); await onChanged?.() }
    catch (e) { setError(e) }
    finally { try { await refresh() } catch (e) { setError((previous) => previous ?? e) }; setBusy(false) }
  }
  const chooseAccount = (id) => {
    const record = accountConnections.find((entry) => entry.id === id)
    if (!record) return
    setSelectedAccountId(id); setUrl(record.baseUrl ?? ''); setTimeoutMs(record.timeoutMs ?? 30000)
    setAccountId(record.options?.accountId ?? ''); setAuthMode(record.authMode ?? 'credential')
    setProjectId(record.options?.projectId ?? ''); setLocation(record.options?.location ?? 'us-central1'); setTenantId(record.options?.tenantId ?? ''); setAwsProfileName(record.options?.profileName ?? 'default'); setAwsRegion(record.options?.region ?? 'us-east-1')
    setModel(record.selectedModel ?? ''); setConsent(false); setAddingAccount(false); credentialForm.current?.reset()
  }
  const filter = (key) => (event) => setFilters((previous) => ({ ...previous, [key]: event.target.value }))
  const savedProviderIds = new Set((saved?.connections ?? []).map((entry) => entry.id.split('--acct-')[0]))
  const configured = providers.filter((entry) => savedProviderIds.has(entry.id)).length
  const pending = providers.filter((entry) => entry.status === 'pending').length
  const auth = selected?.authentication
  return <dialog className="provider-dialog connection-center" ref={dialog} aria-labelledby="connection-center-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <header className="row between connection-header">
      <div><span className="panel-eyebrow">Aetheris Omni · Klyvaron Core Intelligence</span><h2 id="connection-center-title">Provider Connection Center</h2></div>
      <Button onClick={onClose} disabled={busy}>Close</Button>
    </header>
    <p className="connection-intro">Your services. Your credentials. Verifiable connections.<br /><span className="small">Discover cloud APIs and self-hosted runtimes without automatic fallback or mandatory hosted infrastructure.</span></p>
    <div className="connection-summary" aria-label="Catalogue summary">
      <div><strong>{providers.length}</strong><span>catalogue entries</span></div>
      <div><strong>{providers.length - pending}</strong><span>adapter-backed</span></div>
      <div><strong>{configured}</strong><span>saved configurations, not live proof</span></div>
      <div><strong>{pending}</strong><span>pending adapters</span></div>
    </div>
    <p className="small">Catalogue evidence is fixture-tested, not live qualification. Opening a portal never connects a provider. Model lists do not prove inference, and public or curated catalogues do not prove authentication. External vendor charges remain your responsibility. All Klyvaron profiles stay free.</p>
    {!owner ? <Banner tone="info" title="Read-only access">Only this installation’s owner can manage provider credentials. Configurations are installation-wide, not private member accounts.</Banner> : null}
    {error ? <Banner tone="bad" title={error.message}><p className="small">{error.code ? `${error.code} · ` : ''}Review the official setup instructions and endpoint, then retry. No alternate provider was used.</p></Banner> : null}
    {notice ? <Banner tone="info" title={notice} /> : null}
    <div className="row connection-tools"><Button busy={busy} onClick={() => act(async () => {}, 'Connection dashboard refreshed. No vendor request was sent.')}>Refresh status</Button><Button disabled={busy} onClick={onAdvanced}>Advanced settings &amp; custom endpoints</Button></div>
    <section className="connection-filters" aria-label="Provider filters">
      <Field label="Search providers"><input className="input" type="search" placeholder="Search by provider name…" value={filters.search} onChange={filter('search')} /></Field>
      <Field label="Category"><select className="select" value={filters.category} onChange={filter('category')}><option value="">All categories</option>{['chat', 'image', 'video', 'local'].map((value) => <option key={value} value={value}>{readableState(value)}</option>)}</select></Field>
      <Field label="Authentication method"><select className="select" value={filters.authentication} onChange={filter('authentication')}><option value="">All methods</option>{classifications.map((value) => <option key={value} value={value}>{readableState(value)}</option>)}</select></Field>
      <Field label="Connection status"><select className="select" value={filters.status} onChange={filter('status')}><option value="">All statuses</option>{states.map((value) => <option key={value} value={value}>{readableState(value)}</option>)}</select></Field>
    </section>
    <ProviderIdentityConnections owner={owner} onChanged={onChanged} />
    {selected ? <section className="connection-detail" aria-label={`${selected.label} connection dashboard`}>
      <div className="row between"><h3 ref={detailTitle} tabIndex={-1}>{selected.label}</h3><Button disabled={busy} onClick={() => { setSelectedId(null); credentialForm.current?.reset() }}>Close details</Button></div>
      <p>{auth?.instructions}</p>
      <div className="row connection-links"><OfficialLink href={auth?.portalUrl}>{auth?.portalKind === 'developer_console' ? 'Official developer portal' : 'Official developer setup guide'}</OfficialLink><OfficialLink href={selected.docsUrl}>API documentation</OfficialLink></div>
      {accountConnections.length ? <Field label="Saved provider account"><select className="select" value={connection?.id ?? ''} onChange={(event) => chooseAccount(event.target.value)} disabled={busy}><option value="" disabled>Select an account</option>{accountConnections.map((entry) => <option key={entry.id} value={entry.id}>{entry.accountLabel ?? 'Default account'}{entry.id === activeConnectionId ? ' · active' : ''}{entry.keyConfigured ? ' · credential stored' : ' · no credential stored'}</option>)}</select></Field> : null}
      <Health provider={selected} active={activeConnectionId} selectedConnection={connection} selectedHealth={health} />
      <p className="small">{auth?.billingNotice}</p>
      {connection?.providerUsage ? <p className="small" aria-label="Provider-reported usage">Provider-reported USD usage: {connection.providerUsage.usageUsd ?? 'not reported'} · limit: {connection.providerUsage.limitUsd ?? 'not reported'} · remaining: {connection.providerUsage.remainingUsd ?? 'not reported'} · observed {time(connection.providerUsage.observedAt)}. This is a snapshot, not a billing guarantee.</p> : null}
      {selected.status !== 'pending' ? <>
        {auth?.cloudIdentityMode ? <section className="connection-cloud-mode" aria-label="Cloud identity mode">
          <Field label="Credential source"><select className="select" value={authMode} onChange={(event) => setAuthMode(event.target.value)} disabled={!owner || busy}>
            <option value="credential">{auth.credentialType === 'service_account' ? 'Service-account JSON' : 'API key'}</option>
            <option value={auth.cloudIdentityMode.mode} disabled={!auth.cloudIdentityMode.enabled}>{auth.cloudIdentityMode.label}{auth.cloudIdentityMode.enabled ? '' : ' (disabled by Core operator)'}</option>
          </select></Field>
          <p className="small">{auth.cloudIdentityMode.enabled ? `${auth.cloudIdentityMode.label} is enabled on Core. Token acquisition remains server-side.` : `To enable this mode, the Core operator must set ${auth.cloudIdentityMode.operatorFlag}=true and provision the corresponding CLI identity on the Core host. The stock Compose image does not include that CLI.`}</p>
        </section> : null}
        {auth?.oauth ? <div className="connection-authorization">
          <Button variant="primary" disabled={!owner || busy || !auth.browserAuthorizationEnabled} onClick={() => act(async () => {
            if (connection && !window.confirm('Authorize a replacement key? The saved OpenRouter key will be replaced. Revoke the old key in the provider portal if no longer needed.')) return
            const result = await api.startProviderAuthorization()
            // Server supplies only the qualified provider URL; reject malformed metadata.
            const target = new URL(result.authorizationUrl)
            if (target.origin !== 'https://openrouter.ai' || target.pathname !== '/auth') throw new Error('Invalid authorization destination.')
            window.location.assign(target.href)
          }, 'Continue in the provider authorization window.')}>Authorize in browser (PKCE)</Button>
          {!auth.browserAuthorizationEnabled ? <p className="small">Operator setup required: configure AETHERIS_PROVIDER_PUBLIC_ORIGIN. Manual API-key entry remains available.</p> : null}
          <p className="small">This provider’s documented PKCE exchange creates an API key, not a refreshable access token. Revoke keys in its portal. No password or browser session is collected.</p>
        </div> : null}
        <form key={`${selected.id}:${connectionId}:${addingAccount}`} ref={credentialForm} className="connection-credential-form" onSubmit={(event) => {
          event.preventDefault()
          const form = event.currentTarget
          const value = new FormData(form).get('credential')
          const options = authMode === 'google_adc' ? { projectId, location }
            : authMode === 'entra_azure_cli' ? { tenantId }
              : authMode === 'aws_iam_identity_center' ? { profileName: awsProfileName, region: awsRegion }
                : auth?.configurationFields?.includes('accountId') ? { accountId } : undefined
          const body = { baseUrl: url, activate: false, timeoutMs: Number(timeoutMs), authMode,
            ...(authMode === 'credential' && value ? { apiKey: value } : {}), ...(options ? { options } : {}) }
          form.reset() // remove the secret from the DOM immediately, even if save fails
          void act(async () => {
            if (addingAccount) {
              const created = await api.createProviderAccount(selected.id, { ...body, accountLabel, scopes: scopes.split(',').map((item) => item.trim()).filter(Boolean) })
              const createdId = created.createdConnectionId
              setSelectedAccountId(createdId); setAddingAccount(false)
              await api.testProvider(createdId)
            } else {
              await api.saveProvider(connectionId, body)
              await api.testProvider(connectionId)
            }
          }, addingAccount ? 'Separate provider account saved and non-inference checks completed. Review the recorded verification stages.' : 'Credential saved and the available non-inference checks completed. Review each verification stage below.')
        }}>
          {addingAccount ? <>
            <Field label="New account label"><input className="input" value={accountLabel} onChange={(event) => setAccountLabel(event.target.value)} maxLength={80} required disabled={!owner || busy} /></Field>
            <Field label="Account scopes / permissions (comma-separated, optional)" hint="Metadata only. Scopes are not merged between accounts and do not grant extra permissions."><input className="input" value={scopes} onChange={(event) => setScopes(event.target.value)} maxLength={1024} disabled={!owner || busy} /></Field>
          </> : null}
          <Field label="API endpoint URL" hint={auth?.endpoint?.hint ?? 'Enter the documented Core-reachable API base. Private origins require operator approval.'}><input className="input" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} disabled={!owner || busy} placeholder={auth?.endpoint?.placeholder ?? ''} /></Field>
          <Field label="Connection timeout (milliseconds)" hint="Applies per outbound request; bounded to 1–120 seconds."><input className="input" type="number" min={1000} max={120000} step={1000} required value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} disabled={!owner || busy} /></Field>
          {auth?.configurationFields?.includes('accountId') && authMode === 'credential' ? <Field label="Account ID"><input className="input" required maxLength={128} value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={!owner || busy} /></Field> : null}
          {authMode === 'google_adc' ? <>
            <Field label="Google Cloud project ID"><input className="input" value={projectId} onChange={(event) => setProjectId(event.target.value)} required maxLength={128} disabled={!owner || busy} /></Field>
            <Field label="Vertex AI location"><input className="input" value={location} onChange={(event) => setLocation(event.target.value)} required maxLength={64} disabled={!owner || busy} placeholder="us-central1 or global" /></Field>
          </> : null}
          {authMode === 'aws_iam_identity_center' ? <>
            <Field label="AWS IAM Identity Center profile name" hint="Use the local profile configured with aws configure sso, then authenticate it with aws sso login --profile <name>."><input className="input" value={awsProfileName} onChange={(event) => setAwsProfileName(event.target.value)} required pattern="[A-Za-z0-9][A-Za-z0-9_.-]{0,63}" maxLength={64} disabled={!owner || busy} /></Field>
            <Field label="Amazon Bedrock AWS region"><input className="input" value={awsRegion} onChange={(event) => setAwsRegion(event.target.value)} required pattern="[a-z0-9][a-z0-9-]{1,30}[a-z0-9]" maxLength={32} disabled={!owner || busy} /></Field>
          </> : null}
          {authMode === 'entra_azure_cli' ? <Field label="Microsoft Entra tenant ID"><input className="input" value={tenantId} onChange={(event) => setTenantId(event.target.value)} required pattern="[0-9a-fA-F-]{36}" maxLength={36} disabled={!owner || busy} /></Field> : null}
          {authMode === 'credential' && auth?.credentialType !== 'none' ? <Field label={auth?.credentialType === 'api_key' ? 'API key' : `${readableState(auth?.credentialType)} JSON`} hint={connection?.keyConfigured ? 'A credential is encrypted on Core. Leave blank to keep it for the unchanged destination, or enter a replacement.' : 'Encrypted on Core, never returned to this browser. Paste only an official API credential, never passwords or cookies.'}>
            {auth?.credentialType === 'api_key' ? <input className="input" name="credential" type="password" autoComplete="new-password" maxLength={8192} disabled={!owner || busy} /> : <textarea className="textarea" name="credential" autoComplete="off" spellCheck={false} rows={5} maxLength={16384} disabled={!owner || busy} />}
          </Field> : null}
          <div className="row">
            <Button variant="primary" type="submit" busy={busy} disabled={!owner || !url || (addingAccount && !accountLabel.trim()) || (authMode === 'google_adc' && (!auth?.cloudIdentityMode?.enabled || !projectId.trim() || !location.trim())) || (authMode === 'entra_azure_cli' && (!auth?.cloudIdentityMode?.enabled || !tenantId.trim())) || (authMode === 'aws_iam_identity_center' && (!auth?.cloudIdentityMode?.enabled || !awsProfileName.trim() || !awsRegion.trim()))}>{addingAccount ? 'Create isolated account & test' : connection ? 'Save / reconnect & test' : 'Save connection & test'}</Button>
            {addingAccount ? <Button type="button" disabled={busy} onClick={() => { setAddingAccount(false); setAccountLabel('Additional account'); setScopes('') }}>Cancel new account</Button> : null}
          </div>
        </form>
        <div className="row connection-tools">
          <Button disabled={!owner || busy || !connection} onClick={() => act(() => api.testProvider(connectionId), 'The selected account non-inference checks completed. Curated model lists do not establish authentication.')}>Test &amp; refresh models</Button>
          <Button disabled={!owner || busy || !connection || !auth?.modality || activeConnectionId === connectionId} onClick={() => act(() => api.activateProvider(connectionId, auth?.modality), `${selected.label} account selected for ${auth?.modality}.`)}>Use for {readableState(auth?.modality)}</Button>
          <Button disabled={!owner || busy || !connection || addingAccount} onClick={() => { setAddingAccount(true); setAccountLabel('Additional account'); setScopes(''); setAuthMode(connection?.authMode ?? 'credential') }}>Add another account</Button>
          <Button variant="danger" disabled={!owner || busy || !connection || addingAccount} onClick={() => {
            if (window.confirm('Delete only this encrypted account from Core? Other accounts and providers remain. This does not revoke the credential at the vendor.')) void act(() => api.removeProvider(connectionId), 'Selected account and its encrypted credential deleted. Vendor-side revocation is separate.')
          }}>Disconnect account</Button>
        </div>
        <p className="small">Chat, Image and Video retain independent selections. Credentials are not implicitly shared across modalities or accounts.</p>
        <details className="connection-models"><summary>{connection?.models?.length ?? 0} {health?.discovery === 'adapter_catalogue' ? 'adapter-listed (not account-discovered)' : 'provider-listed'} models</summary>
          <ul>{(connection?.models ?? []).map((id) => <li key={id}><code>{id}</code>{connection.verified?.[id] ? ` · text inference observed ${time(connection.verified[id])}` : ' · inference not verified'}</li>)}</ul>
        </details>
        {connection?.models?.length && auth?.modality === 'chat' ? <form className="connection-inference" onSubmit={(event) => { event.preventDefault(); void act(() => api.verifyProviderInference(connectionId, { model, authorizeBillableRequest: consent, providerRevision: saved?.revision }), 'Minimal text inference verified for the selected account and model. No other capability is implied.') }}>
          <h4>Optional inference verification</h4><p className="small">Sends “Reply OK.” with a 16-token output request to this model. The provider may charge, including reasoning/minimum charges. No image or video is generated.</p>
          <Field label="Model to verify"><select className="select" value={model} required onChange={(e) => { setModel(e.target.value); setConsent(false) }} disabled={!owner || busy}><option value="">Choose a listed model</option>{connection.models.map((id) => <option key={id} value={id}>{id}</option>)}</select></Field>
          <label className="connection-consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} disabled={!owner || busy} /> I authorize this possibly billable inference request to {selected.label}.</label>
          <Button type="submit" disabled={!owner || busy || !model || !consent}>Verify text inference</Button>
        </form> : null}
      </> : <Banner tone="warn" title="Adapter pending">No credential can be saved and no connection test or inference can run for this entry.</Banner>}
    </section> : null}
    <p className="small" role="status">{catalog ? `${visible.length} of ${providers.length} providers shown` : 'Loading provider catalogue…'}</p>
    <div className="connection-grid" aria-label="Provider catalogue">
      {visible.map((provider) => <article className="connection-card" key={provider.id} data-selected={selectedId === provider.id}>
        <div className="row between"><span className="connection-category">{readableState(provider.authentication?.category)}</span><span className="connection-state" data-state={provider.health?.state}>{readableState(provider.health?.state)}</span></div>
        <h3>{provider.label}</h3><code className="small">{provider.id}</code>
        <dl><dt>Integration</dt><dd>{provider.integrationType ?? (provider.wire ? 'native / existing wire' : 'pending')}</dd><dt>Authentication</dt><dd>{readableState(provider.authentication?.classification)}</dd><dt>Models</dt><dd>{(saved?.connections ?? []).filter((entry) => entry.id === provider.id || entry.id.startsWith(`${provider.id}--acct-`)).reduce((sum, entry) => sum + (entry.models?.length ?? 0), 0)} listed across {(saved?.connections ?? []).filter((entry) => entry.id === provider.id || entry.id.startsWith(`${provider.id}--acct-`)).length} account(s)</dd><dt>Last verified</dt><dd>{time(provider.health?.lastSuccessAt)}</dd></dl>
        <p className="small">{provider.adapterStatus ?? (provider.status === 'pending' ? 'Adapter pending' : 'Fixture-tested adapter path')} · Live qualification: {provider.liveVerification ?? 'not recorded'}</p>
        <div className="row between"><Button disabled={busy} onClick={() => choose(provider)}>{provider.status === 'pending' ? 'View pending integration' : (saved?.connections ?? []).some((entry) => entry.id === provider.id || entry.id.startsWith(`${provider.id}--acct-`)) ? 'Manage accounts' : 'Connect'}</Button><OfficialLink href={provider.docsUrl}>Docs</OfficialLink></div>
      </article>)}
    </div>
    {catalog && !visible.length ? <p>No providers match these filters. Try a different name or clear a filter.</p> : null}
  </dialog>
}
