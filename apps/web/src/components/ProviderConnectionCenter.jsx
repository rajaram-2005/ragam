import React, { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { filterConnections, officialLink, readableState, chatConnectionSetup } from '../provider-connections.js'
import { Banner, Button, Disclosure, Field, Note } from './ui.jsx'

const time = (value) => value ? new Date(value).toLocaleString() : '—'

// Only https links with no embedded credentials are opened, so a catalogue URL can
// never become a credential-leaking redirect target.
function OfficialLink({ href, children }) {
  const safe = officialLink(href)
  return safe ? <a href={safe} target="_blank" rel="noopener noreferrer">{children} ↗</a> : null
}

// A compact, uniform status chip. One row of these replaces the old long health table.
function chipTone(value) {
  if (['inference_verified', 'authenticated', 'connected'].includes(value)) return 'good'
  if (['connection_failed', 'expired', 'refused'].includes(value)) return 'bad'
  return 'neutral'
}
function Chip({ label, value }) {
  return <span className="cc-chip" data-tone={chipTone(value)} title={label}>
    <span className="cc-chip-label">{label}</span>
    <span className="cc-chip-value">{readableState(value)}</span>
  </span>
}

function DetailBody({ selected, owner, busy, saved, auth, connection, health, chatModel, setChatModel, credentialForm, url, timeoutMs, accountId, model, consent, act, setUrl, setTimeoutMs, setAccountId, setModel, setConsent }) {

  const setup = chatConnectionSetup(selected, saved)
  const chosenModel = chatModel ?? setup.selectedModel
  return <>
    {auth?.modality === 'chat' ? <section className="cc-setup" data-next-step={setup.nextStep} aria-label="Chat connection setup">
      <h4 className="cc-setup-title">Set up Chat, one step at a time</h4>
      <ol className="cc-steps">
        <li data-done={String(Boolean(setup.configured))}><strong>Save</strong></li>
        <li data-done={String(Boolean(setup.models?.length))}><strong>Test</strong></li>
        <li data-done={String(Boolean(setup.selectedModel))}><strong>Select model</strong></li>
      </ol>
      {setup.recovery ? <Banner tone="warn" title="Connection needs attention"><p>{setup.recovery}</p></Banner> : null}
      <Note
        terse={setup.verified ? 'Inference verified for this model.' : 'Inference not verified yet.'}
        detail={<>
          <p>{setup.configured ? 'Saved on Core.' : 'Enter your endpoint and credential below.'} {setup.discoveryNote} {setup.selectedModel ? setup.selectedModel : 'No listed model selected for this provider.'}</p>
          <p>{setup.verified ? 'Inference was previously observed for this exact model; current quota and availability can still change.' : 'Inference has not been verified for this selected model.'} Every Chat transfer still requires its own approval.</p>
        </>}
      />
    </section> : null}
    {auth?.oauth ? <div className="cc-authorization">
      <Button variant="primary" disabled={!owner || busy || !auth.browserAuthorizationEnabled} onClick={() => act(async () => {
        if (connection && !window.confirm('Authorize a replacement key? The saved OpenRouter key will be replaced. Revoke the old key in the provider portal if no longer needed.')) return
        const result = await api.startProviderAuthorization()
        // Server supplies only the qualified provider URL; reject malformed metadata.
        const target = new URL(result.authorizationUrl)
        if (target.origin !== 'https://openrouter.ai' || target.pathname !== '/auth') throw new Error('Invalid authorization destination.')
        window.location.assign(target.href)
      }, 'Continue in the provider authorization window.')}>Authorize in browser (PKCE)</Button>
      {!auth.browserAuthorizationEnabled ? <Note terse="Operator setup required." detail="Operator setup required: configure AETHERIS_PROVIDER_PUBLIC_ORIGIN. Manual API-key entry remains available." /> : null}
    </div> : null}

    <form key={selected.id} ref={credentialForm} className="cc-form" onSubmit={(event) => {
      event.preventDefault()
      const form = event.currentTarget
      const value = new FormData(form).get('credential')
      const body = { baseUrl: url, activate: false, timeoutMs: Number(timeoutMs), ...(value ? { apiKey: value } : {}), ...(auth?.configurationFields?.includes('accountId') ? { options: { accountId } } : {}) }
      form.reset() // remove the secret from the DOM immediately, even if save fails
      void act(() => api.saveProvider(selected.id, body), 'Connection saved on Core. No provider test or inference request was made. Choose Test connection when ready.')
    }}>
      <Field label="Endpoint URL" hint={auth?.endpoint?.shortHint ?? 'API base'}>
        <input className="input" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} disabled={!owner || busy} placeholder={auth?.endpoint?.placeholder ?? ''} />
      </Field>
      <Field label="Timeout (ms)" hint="1–120 s">
        <input className="input" type="number" min={1000} max={120000} step={1000} required value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} disabled={!owner || busy} />
      </Field>
      {auth?.configurationFields?.includes('accountId') ? <Field label="Account ID"><input className="input" required maxLength={128} value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={!owner || busy} /></Field> : null}
      {auth?.credentialType !== 'none' ? <Field label={auth?.credentialType === 'api_key' ? 'API key' : `${readableState(auth?.credentialType)} JSON`} hint={connection?.keyConfigured ? 'Saved · blank keeps it' : 'Stored encrypted on Core'}>
        {auth?.credentialType === 'api_key' ? <input className="input" name="credential" type="password" autoComplete="new-password" maxLength={8192} disabled={!owner || busy} /> : <textarea className="textarea" name="credential" autoComplete="off" spellCheck={false} rows={5} maxLength={16384} disabled={!owner || busy} />}
      </Field> : null}
      <Button variant="primary" type="submit" busy={busy} disabled={!owner || !url}>{connection ? 'Save changes' : 'Save connection'}</Button>
      <Note terse="Credentials stay on Core." label="Details" detail={<>
        <p>{connection?.keyConfigured ? 'A credential is encrypted on Core. Leave blank to keep it, or enter a replacement.' : 'Encrypted on Core, never returned to this browser. Paste only an official API credential.'}</p>
        <p>{auth?.endpoint?.hint ?? 'Enter the documented Core-reachable API base. Private origins require operator approval.'} Requests are bounded to 1–120 seconds.</p>
      </>} />
    </form>

    <div className="cc-actions">
      <Button disabled={!owner || busy || !connection} onClick={() => act(() => api.testProvider(selected.id), 'Non-inference checks complete. Curated model lists do not establish authentication.')}>Test connection</Button>
      <Button disabled={!owner || busy || !connection || (auth?.modality === 'chat' ? saved?.active : saved?.preferred?.[auth?.modality]) === selected.id} onClick={() => act(() => api.activateProvider(selected.id, auth?.modality), `${selected.label} selected for ${auth?.modality}.`)}>Use for {readableState(auth?.modality)}</Button>
      <Button variant="danger" disabled={!owner || busy || !connection} onClick={() => {
        if (window.confirm('Delete this encrypted connection from Core? Other providers and conversations are kept. This does not revoke the credential at the vendor.')) void act(() => api.removeProvider(selected.id), 'Connection and its encrypted credential deleted from Core. Revoke it in the official portal as well.')
      }}>Disconnect</Button>
    </div>

    <Note terse="Saving does not test the endpoint." label="Details" detail="Saving does not test the endpoint. Test connection contacts your configured provider or local runtime to check discovery/authentication where supported; review its pricing first. It does not run text inference or download models." />
    {auth?.modality === 'chat' && setup.models.length ? <form className="cc-form" aria-label="Chat model selection" onSubmit={(event) => {
      event.preventDefault()
      if (!setup.active || !setup.models.includes(chosenModel)) return
      void act(() => api.selectModel(chosenModel, { providerId: selected.id, providerRevision: saved?.revision }), 'Exact Chat model selected. No inference request was made; review the recipient and approve each Chat request separately.')
    }}>
      <Field label="Chat model" hint={setup.active ? 'Choose an exact listed ID. This does not send a prompt.' : 'Select Use for chat first. Other providers and models are never activated automatically.'}>
        <select className="select" value={chosenModel} required onChange={(event) => setChatModel(event.target.value)} disabled={!owner || busy || !setup.active}>
          <option value="">Choose an exact listed model</option>
          {setup.models.map(id => <option key={id} value={id}>{id}</option>)}
        </select>
      </Field>
      <Button type="submit" disabled={!owner || busy || !setup.active || !setup.models.includes(chosenModel)}>Select Chat model</Button>
    </form> : null}

    <Note terse="Disconnect here, revoke at the vendor." label="Details" detail="Disconnecting does not revoke the credential at the vendor — revoke it in the official portal too. Credentials are not implicitly shared across modalities or accounts." />

    {connection?.models?.length ? <details className="cc-models"><summary>{connection.models.length} models</summary>
      <ul>{connection.models.map((id) => <li key={id}><code>{id}</code>{connection.verified?.[id] ? ` · verified ${time(connection.verified[id])}` : ' · inference not verified'}</li>)}</ul>
    </details> : null}

    {connection?.models?.length && auth?.modality === 'chat' ? <details className="cc-inference"><summary>Verify text inference</summary>
      <form className="cc-form" onSubmit={(event) => { event.preventDefault(); void act(() => api.verifyProviderInference(selected.id, { model, authorizeBillableRequest: consent, providerRevision: saved?.revision }), 'Minimal text inference verified for the selected connection and model. No other capability is implied.') }}>
        <Note terse="One small billable request." detail="Sends “Reply OK.” with a 16-token output request to this model. The provider may charge, including reasoning or minimum charges." />
        <Field label="Model to verify"><select className="select" value={model} required onChange={(e) => { setModel(e.target.value); setConsent(false) }} disabled={!owner || busy}><option value="">Choose a listed model</option>{connection.models.map((id) => <option key={id} value={id}>{id}</option>)}</select></Field>
        <label className="cc-consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} disabled={!owner || busy} /> I authorize this possibly billable inference request to {selected.label}.</label>
        <Button type="submit" disabled={!owner || busy || !model || !consent}>Verify inference</Button>
      </form>
    </details> : null}
  </>
}

export default function ProviderConnectionCenter({ account, onClose, onChanged, onAdvanced, catalog: loaded = null, provider: loadedState = null, initialProviderId = null }) {
  const owner = account?.role === 'owner'
  const dialog = useRef(null), credentialForm = useRef(null), detailTitle = useRef(null)
  const [catalog, setCatalog] = useState(loaded), [saved, setSaved] = useState(loadedState)
  const [filters, setFilters] = useState({ search: '', status: '' })
  const [selectedId, setSelectedId] = useState(initialProviderId), [busy, setBusy] = useState(false)
  const [error, setError] = useState(null), [notice, setNotice] = useState('')
  const initialConnection = loaded?.providers?.find(entry => entry.id === initialProviderId)
  const [url, setUrl] = useState(initialConnection?.connection?.baseUrl ?? initialConnection?.authentication?.apiBaseUrl ?? ''), [timeoutMs, setTimeoutMs] = useState(initialConnection?.connection?.timeoutMs ?? 30000)
  const [chatModel, setChatModel] = useState(null)
  const [accountId, setAccountId] = useState(initialConnection?.connection?.options?.accountId ?? ''), [model, setModel] = useState(''), [consent, setConsent] = useState(false)
  const providers = catalog?.providers ?? []
  const selected = providers.find((entry) => entry.id === selectedId)
  // Hydrate a deep-linked selection once its catalogue arrives, without overwriting
  // edits on a background refresh of the same connection.
  const selectedAvailable = Boolean(selected)
  useEffect(() => {
    if (!selected) return
    setUrl(selected.connection?.baseUrl ?? selected.authentication?.apiBaseUrl ?? '')
    setTimeoutMs(selected.connection?.timeoutMs ?? 30000)
    setAccountId(selected.connection?.options?.accountId ?? '')
  }, [selectedId, selectedAvailable])
  const visible = filterConnections(providers, filters)
  const states = [...new Set(providers.map((entry) => entry.health?.state).filter(Boolean))].sort()

  const refresh = async () => {
    const [nextCatalog, nextSaved] = await Promise.all([api.catalog(), api.provider()])
    setCatalog(nextCatalog); setSaved(nextSaved)
  }
  useEffect(() => {
    dialog.current?.showModal()
    let live = true
    Promise.all([api.catalog(), api.provider()]).then(([c, s]) => { if (live) { setCatalog(c); setSaved(s) } }).catch((e) => { if (live) setError(e) })
    if (window.location.hash === '#provider-authorization-saved') {
      setNotice('Browser authorization saved an encrypted OpenRouter key. Test the connection next; inference has not been verified.')
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
    }
    return () => { live = false; dialog.current?.close() }
  }, [])

  const choose = (provider) => {
    setSelectedId(provider.id); setUrl(provider.connection?.baseUrl ?? provider.authentication?.apiBaseUrl ?? '')
    setTimeoutMs(provider.connection?.timeoutMs ?? 30000); setAccountId(provider.connection?.options?.accountId ?? '')
    setModel(''); setChatModel(null); setConsent(false); setError(null); setNotice(''); credentialForm.current?.reset()
    // Focus the detail so keyboard and mobile users land on the result of their choice.
    requestAnimationFrame(() => detailTitle.current?.focus())
  }

  const act = async (action, message) => {
    setBusy(true); setError(null); setNotice(''); setConsent(false)
    try { await action(); setNotice(message); await onChanged?.() }
    catch (e) { setError(e) }
    finally { try { await refresh() } catch (e) { setError((previous) => previous ?? e) }; setBusy(false) }
  }
  const filter = (key) => (event) => setFilters((previous) => ({ ...previous, [key]: event.target.value }))

  const configured = providers.filter((entry) => entry.connection?.configured).length
  const auth = selected?.authentication
  const connection = selected?.connection
  const health = selected?.health ?? {}

  return <dialog className="provider-dialog connection-center" ref={dialog} aria-labelledby="connection-center-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <header className="row between connection-header">
      <div><span className="panel-eyebrow">Aetheris Omni · Klyvaron Core Intelligence</span><h2 id="connection-center-title">Provider Connection Center</h2></div>
      <Button onClick={onClose} disabled={busy}>Close</Button>
    </header>

    <div className="cc-summary" aria-label="Catalogue summary">
      <div><strong>{providers.length}</strong><span>in catalogue</span></div>
      <div><strong>{providers.length}</strong><span>adapter-backed</span></div>
      <div><strong>{configured}</strong><span>configured</span></div>
    </div>

    {!owner ? <Banner tone="info" title="Read-only access">Only this installation’s owner can manage provider credentials. Configurations are installation-wide, not private member accounts.</Banner> : null}
    {error ? <Banner tone="bad" title={error.message}><p className="small">{error.code ? `${error.code} · ` : ''}Review the official setup instructions and endpoint, then retry. No alternate provider was used.</p></Banner> : null}
    {notice ? <Banner tone="info" title={notice} /> : null}

    <div className="cc-toolbar">
      <Field label="Search providers">
        <input className="input" type="search" placeholder="Search by provider name…" value={filters.search} onChange={filter('search')} />
      </Field>
      <Field label="Status">
        <select className="select" value={filters.status} onChange={filter('status')}>
          <option value="">All statuses</option>
          {states.map((value) => <option key={value} value={value}>{readableState(value)}</option>)}
        </select>
      </Field>
      <div className="cc-toolbar-actions">
        <Button busy={busy} onClick={() => act(async () => {}, 'Refreshed.')}>Refresh</Button>
        <Button disabled={busy} onClick={onAdvanced}>Advanced</Button>
      </div>
    </div>

    <div className="cc-body">
      <nav className="cc-list" aria-label="Providers">
        {visible.map((provider) => <button type="button" className="cc-row" key={provider.id} data-selected={selectedId === provider.id} data-state={provider.health?.state} onClick={() => choose(provider)}>
          <span className="cc-row-main">
            <span className="cc-row-name">{provider.label}</span>
            <span className="cc-row-id">{provider.id}</span>
          </span>
          <span className="cc-row-meta">
            <span className="cc-state" data-tone={chipTone(provider.health?.state)}>{readableState(provider.health?.state)}</span>
            <span className="cc-row-configured">{provider.connection ? 'configured' : 'not set'}</span>
          </span>
        </button>)}
        {catalog && !visible.length ? <p className="cc-empty">No providers match this search.</p> : null}
        {!catalog ? <p className="cc-empty">Loading provider catalogue…</p> : null}
      </nav>

      <section className="cc-detail" aria-label={selected ? `${selected.label} connection` : 'Provider connection'}>
        {!selected ? <p className="cc-placeholder">Select a provider.</p> : <>
          <div className="row between cc-detail-head">
            <h3 ref={detailTitle} tabIndex={-1}>{selected.label}</h3>
            <span className="cc-state" data-tone={chipTone(health.state)}>{readableState(health.state)}</span>
          </div>

          <div className="cc-chips">
            <Chip label="Connection" value={health.state} />
            <Chip label="Auth" value={health.authentication} />
            <Chip label="Endpoint" value={health.endpoint} />
            <Chip label="Models" value={health.discovery} />
            <Chip label="Inference" value={health.inference} />
          </div>

          <div className="row cc-links">
            <OfficialLink href={auth?.portalUrl}>{auth?.portalKind === 'developer_console' ? 'Developer portal' : 'Setup guide'}</OfficialLink>
            <OfficialLink href={selected.docsUrl}>API documentation</OfficialLink>
          </div>

          <DetailBody
            selected={selected} owner={owner} busy={busy} saved={saved} auth={auth} connection={connection}
            health={health} chatModel={chatModel} setChatModel={setChatModel} credentialForm={credentialForm} url={url} timeoutMs={timeoutMs} accountId={accountId}
            model={model} consent={consent} act={act} setUrl={setUrl} setTimeoutMs={setTimeoutMs} setAccountId={setAccountId}
            setModel={setModel} setConsent={setConsent}
          />
        </>}
      </section>
    </div>

    <footer className="cc-footer">
      <span className="small">{catalog ? `${visible.length} of ${providers.length} providers shown` : 'Loading…'}</span>
      <Disclosure label="About these results" className="inline">
        <span className="small">Opening a portal never connects a provider. Catalogue evidence is fixture-tested, not live qualification. Provider charges remain your responsibility.</span>
      </Disclosure>
    </footer>
  </dialog>
}
