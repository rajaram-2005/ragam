import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, Chip, Code, EmptyState, ErrorNote, Field, Panel, SearchInput, Skeleton, Stat, Stats, Note, Disclosure } from '../components/ui.jsx'

const HTTP_PLUGIN_EXAMPLE = JSON.stringify({
  manifestVersion: 1,
  id: 'my-plugin-server',
  name: 'My remote plugin',
  version: '1.0.0',
  protocol: 'http_api',
  description: 'A user-managed Ragam HTTP plugin.',
  endpoint: 'https://plugins.example.com/ragam',
  scopes: ['service.external'],
  capabilities: [{
    name: 'lookup.record',
    description: 'Look up a record in the connected service.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    outputSchema: { type: 'object', properties: { result: { type: 'string' } }, required: ['result'], additionalProperties: false },
    requiredScopes: ['service.external'],
    readOnly: true,
  }],
}, null, 2)

/**
 * Plugins: reviewed built-ins plus owner-connected Ragam HTTP plugin servers, and owner-managed
 * model sources (provider connections). Remote plugins execute only at their configured endpoint
 * using the documented JSON contract; no downloaded code runs in the Core process, and every
 * external-service call requires consent.
 *
 * Layout: a connector sidebar (plugins + model sources) plus a detail pane with unified capability
 * cards, and neat panels for the marketplace, API keys and Automation Studio.
 */
export default function PluginsArea({ account }) {
  const isOwner = account?.role === 'owner'
  const [plugins, setPlugins] = useState([])
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [checks, setChecks] = useState({})
  const [busy, setBusy] = useState('')
  const [query, setQuery] = useState('')
  const [manifestText, setManifestText] = useState('')
  const [bearerToken, setBearerToken] = useState('')
  const [trustEndpoint, setTrustEndpoint] = useState(false)
  const [externalConsents, setExternalConsents] = useState({})
  const [selectedPluginId, setSelectedPluginId] = useState(null)
  const [marketplace, setMarketplace] = useState({ offers: [], summary: { total: 0, hosted: 0, remote: 0, installed: 0, available: 0 } })
  const [marketplaceQuery, setMarketplaceQuery] = useState('')
  const [apiKeys, setApiKeys] = useState([])
  const [newKey, setNewKey] = useState(null)
  const [keyLabel, setKeyLabel] = useState('')
  const [keyScopes, setKeyScopes] = useState(['chat'])
  const [showKeyForm, setShowKeyForm] = useState(false)
  const [workflows, setWorkflows] = useState([])
  const [workflowResult, setWorkflowResult] = useState(null)
  const [showWorkflowForm, setShowWorkflowForm] = useState(false)
  const [workflowName, setWorkflowName] = useState('')
  const [workflowCaps, setWorkflowCaps] = useState('knowledge.index')
  // Model sources (owner-managed provider connections).
  const [sources, setSources] = useState([])
  const [catalogKinds, setCatalogKinds] = useState([])
  const [selectedSourceId, setSelectedSourceId] = useState(null)
  const [sourceLoading, setSourceLoading] = useState(true)
  const [providerRevision, setProviderRevision] = useState(null)
  const [newSource, setNewSource] = useState({ kind: '', endpoint: '', apiKey: '', timeoutMs: 30000 })

  const load = useCallback(async () => {
    try { setPlugins((await api.plugins()).plugins); setError(null) } catch (e) { setError(e) }
  }, [])
  const loadMarketplace = useCallback(async () => {
    try { setMarketplace(await api.pluginMarketplace(marketplaceQuery)) } catch (e) { setError(e) }
  }, [marketplaceQuery])
  useEffect(() => { load() }, [load])
  useEffect(() => { loadMarketplace() }, [loadMarketplace])

  const loadApiKeys = useCallback(async () => {
    try { setApiKeys((await api.apiKeys()).keys ?? []); setError(null) } catch (e) { setError(e) }
  }, [])
  useEffect(() => { loadApiKeys() }, [loadApiKeys])

  const createKey = () => act('new-key', async () => {
    const created = await api.createApiKey({ label: keyLabel, scopes: keyScopes })
    setNewKey(created); setKeyLabel(''); setShowKeyForm(false); await loadApiKeys()
  })
  const revokeKey = (id) => act(`revoke-${id}`, async () => { await api.revokeApiKey(id); await loadApiKeys() })

  const loadWorkflows = useCallback(async () => {
    try { setWorkflows((await api.automation()).workflows ?? []); setError(null) } catch (e) { setError(e) }
  }, [])
  useEffect(() => { loadWorkflows() }, [loadWorkflows])

  const createWorkflow = () => act('new-workflow', async () => {
    const caps = workflowCaps.split(',').map((c) => c.trim()).filter(Boolean)
    const steps = caps.map((cap, i) => ({ id: `step-${i}`, capability: cap, ...(i ? { dependsOn: [`step-${i - 1}`] } : {}) }))
    const created = await api.createAutomation({
      name: workflowName.trim() || 'Untitled workflow',
      description: 'Owner-defined automation workflow.',
      kind: 'document', profile: 'lite', privacyMode: 'local-only',
      remoteExecutionConsent: false, requiredCapabilities: caps, steps,
    })
    setWorkflowName(''); setShowWorkflowForm(false); await loadWorkflows()
    setWorkflowResult({ action: 'created', id: created.id })
  })
  const runWorkflow = (id) => act(`run-${id}`, async () => { setWorkflowResult({ action: 'run', id, result: await api.runAutomation(id) }) })
  const planWorkflow = (id) => act(`plan-${id}`, async () => { setWorkflowResult({ action: 'plan', id, result: await api.planAutomation(id) }) })
  const deleteWorkflow = (id) => act(`del-${id}`, async () => { await api.deleteAutomation(id); await loadWorkflows(); setWorkflowResult(null) })

  const act = async (key, work) => {
    setBusy(key); setError(null)
    try { await work() } catch (e) { setError(e) } finally { setBusy('') }
  }

  // --- Model sources -------------------------------------------------------
  const loadSources = useCallback(async () => {
    setSourceLoading(true)
    try {
      const [prov, cat] = await Promise.all([api.provider(), api.catalog()])
      const connections = prov.connections ?? []
      setSources(connections)
      setProviderRevision(prov.revision ?? null)
      setCatalogKinds(cat.providers ?? [])
      setSelectedSourceId((prev) => prev ?? (connections[0]?.id ?? null))
    } catch (e) { setError(e) } finally { setSourceLoading(false) }
  }, [])
  useEffect(() => { loadSources() }, [loadSources])

  const addSource = () => act('add-source', async () => {
    const kind = newSource.kind
    if (!kind) throw new Error('Choose a provider kind to connect.')
    if (!newSource.endpoint.trim()) throw new Error('Enter the endpoint URL for this model source.')
    await api.saveProvider(kind, {
      baseUrl: newSource.endpoint.trim(),
      ...(newSource.apiKey ? { apiKey: newSource.apiKey } : {}),
      activate: false,
      timeoutMs: Number(newSource.timeoutMs) || 30000,
    })
    setNewSource({ kind: '', endpoint: '', apiKey: '', timeoutMs: 30000 })
    await loadSources()
  })
  const removeSource = (id) => act(`rm-${id}`, async () => { await api.removeProvider(id); await loadSources() })
  const chooseSource = (source, model) => act(`model-${source.id}`, async () => {
    const kind = String(source.id).split('--acct-')[0]
    // Image/Video model selection lives in their own Studio; here we only activate the source.
    if (source.modality && source.modality !== 'chat') {
      // Activate the source for this modality, then pin the exact model the person chose. The
      // image/video engines read the per-modality active connection's selectedModel; no fallback.
      const next = await api.activateProvider(source.id, source.modality)
      await api.selectModel(model, { providerId: kind, providerRevision: next?.revision ?? providerRevision, modality: source.modality })
    } else {
      // Activate as the active Chat provider, then pin an exact model.
      const next = await api.activateProvider(source.id, undefined)
      await api.selectModel(model, { providerId: kind, providerRevision: next?.revision ?? providerRevision })
    }
    await loadSources()
  })

  const selectedSource = useMemo(() => sources.find((s) => s.id === selectedSourceId) ?? null, [sources, selectedSourceId])

  const filtered = useMemo(() => {
    if (!query.trim()) return plugins
    const q = query.toLowerCase()
    return plugins.filter((p) => `${p.name} ${p.id} ${p.description}`.toLowerCase().includes(q))
  }, [plugins, query])
  const selectedPlugin = useMemo(() => filtered.find((p) => p.id === selectedPluginId) ?? filtered[0] ?? null, [filtered, selectedPluginId])

  const totalCapabilities = plugins.reduce((sum, p) => sum + (p.capabilities?.length ?? 0), 0)
  const readOnlyCount = plugins.reduce((sum, p) => sum + (p.capabilities?.filter((c) => c.readOnly).length ?? 0), 0)

  const installOffer = (offer) => act(`mk-install-${offer.id}`, async () => { await api.installMarketplacePlugin(offer.id); await loadMarketplace(); await load() })
  const connectOffer = (offer) => act(`mk-connect-${offer.id}`, async () => { await api.pluginMarketplaceOffer(offer.id); setManifestText(JSON.stringify(offer, null, 2)) })

  return <div className="stack">
    {/* ---------------- Model sources ---------------- */}
    <Panel title="Model sources" eyebrow="Connectors" actions={<Button busy={busy === 'reload-src'} onClick={() => act('reload-src', loadSources)}>Refresh</Button>}>
      <Note terse="Provider connections you manage." label="Details" detail="Your model sources are provider connections (local runtimes like Ollama or OpenAI-compatible endpoints). Add a source, then assign its models to the requirement they serve. Removing a source deletes its encrypted connection from this installation. These are owner-managed; Ragam never downloads model weights." />
      <Banner tone="info" title="How model sources work"><Note terse="Pin one exact model. No fallback." label="Details" detail="A source is a connection to a fixed provider kind you reviewed. Choose a source, then “Use for chat”, “Use for image”, or “Use for video” to activate it and pin the exact model — there is no fallback. Chat routes to the global Chat provider; Image and Video each use their own provider and model. The models listed are exactly what that endpoint advertised; Ragam will not invent or substitute a different one." /></Banner>
      <div className="connector-layout">
        <aside className="connector-sidebar" aria-label="Model sources">
          {sourceLoading ? <Skeleton lines={3} /> : null}
          {!sourceLoading && sources.length ? sources.map((source) => (
            <button key={source.id} type="button" className={`connector-item${source.id === selectedSourceId ? ' selected' : ''}`} onClick={() => setSelectedSourceId(source.id)} aria-current={source.id === selectedSourceId ? 'true' : undefined}>
              <span className="connector-item-head"><strong>{source.label || source.id}</strong> <Chip>{source.modality || source.category || 'connector'}</Chip></span>
              <span className="muted small">{source.id} · {(source.models ?? []).length} model(s) · {source.configured ? 'configured' : 'incomplete'}</span>
              {isOwner ? <span className="connector-item-actions"><Button variant="ghost" className="tiny" busy={busy === `rm-${source.id}`} onClick={(e) => { e.stopPropagation(); removeSource(source.id) }}>Remove</Button></span> : null}
            </button>
          )) : null}
          {!sourceLoading && !sources.length ? <EmptyState title="No model sources"><span className="small">Connect a local runtime or an OpenAI-compatible endpoint to add your first source.</span></EmptyState> : null}
          {isOwner ? <details className="connector-add">
            <summary>Add a model source</summary>
            <form className="stack" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); addSource() }}>
              <Field label="Provider kind"><select className="select" value={newSource.kind} onChange={(e) => setNewSource({ ...newSource, kind: e.target.value })}>
                <option value="">Choose a provider…</option>
                {catalogKinds.map((k) => <option key={k.id} value={k.id}>{k.label} ({k.id})</option>)}
              </select></Field>
              <Field label="Endpoint URL" hint="Local runtimes use a host:port URL; remote endpoints use an https URL.">
                <input className="input" type="url" required value={newSource.endpoint} onChange={(e) => setNewSource({ ...newSource, endpoint: e.target.value })} placeholder="https://models.example/v1" />
              </Field>
              <Field label="API key (optional)"><input className="input" type="password" autoComplete="new-password" maxLength={8192} value={newSource.apiKey} onChange={(e) => setNewSource({ ...newSource, apiKey: e.target.value })} /></Field>
              <Field label="Timeout (ms)"><input className="input" type="number" min={1000} step={1000} value={newSource.timeoutMs} onChange={(e) => setNewSource({ ...newSource, timeoutMs: e.target.value })} /></Field>
              <Button variant="primary" busy={busy === 'add-source'} disabled={!newSource.kind || !newSource.endpoint.trim()}>Save source</Button>
            </form>
          </details> : null}
        </aside>
        <section className="connector-detail" aria-label="Model source detail">
          {!selectedSource ? <EmptyState title="Select a model source"><span className="small">Choose a source to view its models and assign them to a requirement.</span></EmptyState> : (
            <>
              <div className="connector-detail-head">
                <div>
                  <h3>{selectedSource.label || selectedSource.id}</h3>
                  <p className="muted small">{selectedSource.id} · {selectedSource.modality || selectedSource.category} · {selectedSource.baseUrl ?? 'no endpoint'}</p>
                </div>
                <Stats>
                  <Stat label="Models" value={(selectedSource.models ?? []).length} note="discovered" />
                  <Stat label="Selected" value={selectedSource.selectedModel ? 1 : 0} note={selectedSource.selectedModel || 'none'} />
                </Stats>
              </div>
              <h4 className="capability-section-title">Models</h4>
              {(() => {
                const isChat = !selectedSource.modality || selectedSource.modality === 'chat'
                return (selectedSource.models ?? []).length ? (
                  <ul className="model-list">
                    {selectedSource.models.map((model) => {
                      const chosen = selectedSource.selectedModel === model
                      return <li key={model} className="model-row">
                        <code>{model}</code>
                        {isChat
                          ? <Button variant={chosen ? 'primary' : 'ghost'} className="tiny" busy={busy === `model-${selectedSource.id}-${model}`} disabled={chosen} onClick={() => chooseSource(selectedSource, model)}>{chosen ? 'Selected' : 'Use for chat'}</Button>
                          : <Button variant={chosen ? 'primary' : 'ghost'} className="tiny" busy={busy === `model-${selectedSource.id}-${model}`} disabled={chosen} onClick={() => chooseSource(selectedSource, model)}>{chosen ? 'Selected' : 'Use for ' + selectedSource.modality}</Button>}
                      </li>
                    })}
                  </ul>
                ) : <p className="muted small">No models discovered yet. Save and connect the source to list its models.</p>
              })()}
              {(!selectedSource.modality || selectedSource.modality === 'chat') ? null : <p className="small muted">This source serves {selectedSource.modality}. Activating it makes it the {selectedSource.modality} provider for this installation; choosing a model above pins that exact model — there is no fallback.</p>}
            </>
          )}
        </section>
      </div>
    </Panel>

    {/* ---------------- Reviewed plugins (connector layout) ---------------- */}
    <Panel title="Reviewed plugins" eyebrow="Connectors" actions={<Button busy={busy === 'reload'} onClick={() => act('reload', load)}>Refresh</Button>}>
      <Note terse="Ragam does not download or execute plugin code." label="Details" detail="Reviewed built-ins run in Ragam. User-managed HTTP plugins run only on the endpoint you configure; Ragam does not download or execute plugin code. These connections can receive approved arguments, and their results are untrusted." />
      <div className="connector-layout">
        <aside className="connector-sidebar" aria-label="Plugins">
          <div style={{ marginBottom: 12 }}>
            <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search plugins and capabilities…" />
          </div>
          {error ? <ErrorNote error={error} /> : null}
          {!plugins.length && !error ? <EmptyState title="No plugin is connected yet"><span className="small">The owner can connect a reviewed built-in or a user-managed Ragam HTTP endpoint above. Remote code is never installed.</span></EmptyState> : null}
          {filtered.length === 0 && plugins.length > 0 ? <EmptyState title="No plugin matches"><span className="small">Nothing matches "{query}". Try a different search term.</span></EmptyState> : null}
          {filtered.map((plugin) => <button key={plugin.id} type="button" className={`connector-item${plugin.id === selectedPlugin?.id ? ' selected' : ''}`} onClick={() => setSelectedPluginId(plugin.id)} aria-current={plugin.id === selectedPlugin?.id ? 'true' : undefined}>
            <span className="connector-item-head"><strong>{plugin.name}</strong> <Chip>{plugin.userManaged ? 'user-managed' : (plugin.state ?? (plugin.enabled ? 'enabled' : 'disabled'))}</Chip></span>
            <span className="muted small">{plugin.id} · v{plugin.version}{plugin.endpoint ? ` · ${plugin.endpoint}` : ''} · {(plugin.capabilities ?? []).length} cap(s)</span>
            {isOwner && plugin.userManaged ? <span className="connector-item-actions">
              <Button variant="ghost" className="tiny" busy={busy === `state-${plugin.id}`} onClick={(e) => { e.stopPropagation(); act(`state-${plugin.id}`, async () => { await api.setPluginState(plugin.id, plugin.state === 'enabled' ? 'disable' : 'enable'); await load() }) }}>{plugin.state === 'enabled' ? 'Disable' : 'Enable'}</Button>
              <Button variant="ghost" className="tiny" busy={busy === `uninstall-${plugin.id}`} onClick={(e) => { e.stopPropagation(); act(`uninstall-${plugin.id}`, async () => { await api.setPluginState(plugin.id, 'uninstall'); await load() }) }}>Disconnect</Button>
            </span> : null}
          </button>)}
          {isOwner ? <details className="connector-add">
            <summary>Connect a Ragam HTTP plugin server</summary>
            <Note terse={<>Protocol <code>ragam-plugin/1</code> · scope <code>service.external</code></>} label="Details" detail={<>Protocol: <code>ragam-plugin/1</code>. The endpoint must accept JSON POST requests for a handshake and capability invocation, returning <code>{'{ protocol, ok: true, output }'}</code>. All declared scopes must be exactly <code>service.external</code>; local code, files, credentials and devices are not exposed.</>} />
            <form className="stack" style={{ marginTop: 10 }} onSubmit={(event) => {
              event.preventDefault()
              act('connect-plugin', async () => {
                let manifest
                try { manifest = JSON.parse(manifestText) } catch { throw new Error('Manifest must be valid JSON.') }
                await api.connectPluginServer({ manifest, bearerToken, trustEndpoint })
                setManifestText(''); setBearerToken(''); setTrustEndpoint(false); await load()
              })
            }}>
              <Field label="Plugin manifest (JSON)" hint="The endpoint field is the exact Ragam HTTP plugin URL. Use the example to start.">
                <textarea className="textarea" rows={10} value={manifestText} onChange={(e) => setManifestText(e.target.value)} placeholder={HTTP_PLUGIN_EXAMPLE} spellCheck={false} />
              </Field>
              <Button type="button" onClick={() => setManifestText(HTTP_PLUGIN_EXAMPLE)}>Use example manifest</Button>
              <Field label="Bearer token (optional)"><input className="input" type="password" autoComplete="new-password" maxLength={8192} value={bearerToken} onChange={(e) => setBearerToken(e.target.value)} /></Field>
              <label className="checkbox"><input type="checkbox" required checked={trustEndpoint} onChange={(e) => setTrustEndpoint(e.target.checked)} /> I trust this endpoint to receive arguments I approve. Credentials are encrypted in local storage.</label>
              <Button type="submit" variant="primary" busy={busy === 'connect-plugin'} disabled={!trustEndpoint || !manifestText.trim()}>Verify and connect</Button>
            </form>
          </details> : null}
        </aside>
        <section className="connector-detail" aria-label="Plugin capabilities">
          {!selectedPlugin ? <EmptyState title="No plugin selected"><span className="small">Search and pick a plugin on the left to inspect its capabilities.</span></EmptyState> : (
            <>
              <div className="connector-detail-head">
                <div><h3>{selectedPlugin.name}</h3><p className="muted small">{selectedPlugin.scopes?.length ? `Scopes: ${selectedPlugin.scopes.join(', ')}` : 'no scopes declared'}{selectedPlugin.endpoint ? ` · ${selectedPlugin.endpoint}` : ''}</p></div>
                <Stats><Stat label="Capabilities" value={selectedPlugin.capabilities?.length ?? 0} /><Stat label="Read-only" value={(selectedPlugin.capabilities ?? []).filter((c) => c.readOnly).length} /></Stats>
              </div>
              {(selectedPlugin.capabilities ?? []).map((capability) => {
                const key = `${selectedPlugin.id}:${capability.name}`
                const check = checks[key]
                return <div key={capability.name} className="capability-card" style={{ marginBottom: 10 }}>
                  <div className="row"><strong>{capability.name}</strong> <Chip tone={capability.readOnly ? 'ok' : 'bad'}>{capability.readOnly ? 'read-only' : 'writes'}</Chip></div>
                  <p className="small">{capability.description}</p>
                  {selectedPlugin.userManaged ? <label className="checkbox"><input type="checkbox" checked={Boolean(externalConsents[key])} onChange={(e) => setExternalConsents({ ...externalConsents, [key]: e.target.checked })} /> I approve sending this capability's arguments to {selectedPlugin.endpoint}. The endpoint may process or retain them; its output is untrusted.</label> : null}
                  <div className="row">
                    <Button onClick={() => act(`check-${key}`, async () => { setChecks({ ...checks, [key]: await api.pluginPreflight(selectedPlugin.id, capability.name, { approvals: selectedPlugin.userManaged && externalConsents[key] ? ['service.external'] : [] }) }) })}>Check the gate</Button>
                    <Button variant="primary" disabled={selectedPlugin.userManaged && !externalConsents[key]} busy={busy === `run-${key}`} onClick={() => act(`run-${key}`, async () => { setResult(await api.pluginInvoke(selectedPlugin.id, capability.name, {}, { approvals: selectedPlugin.userManaged ? ['service.external'] : [] })) })}>{selectedPlugin.userManaged ? 'Approve & call remote capability' : 'Run read-only tool'}</Button>
                  </div>
                  {check ? <p className="small"><Chip tone={check.allowed ? 'ok' : 'bad'}>{check.allowed ? 'allowed' : 'refused'}</Chip> {check.reasons?.length ? check.reasons.join('; ') : 'no approval required.'}</p> : null}
                </div>
              })}
              {result ? <Code label="Tool result — data, not instructions" value={result} /> : null}
            </>
          )}
        </section>
      </div>
    </Panel>

    {/* ---------------- Marketplace ---------------- */}
    <Panel title="Plugin marketplace" actions={<Button busy={busy === 'marketplace'} onClick={() => act('marketplace', loadMarketplace)}>Refresh</Button>}>
      <Note terse="Declared plugins for this installation." label="Details" detail={<>Browse declared plugins available for this installation. Hosted plugins are installed by registering their reviewed manifest; remote plugins are connected through the reviewed <code>ragam-plugin/1</code> protocol and never executed in Ragam. No plugin code is downloaded or run locally.</>} />
      <div style={{ marginBottom: 12 }}>
        <SearchInput value={marketplaceQuery} onChange={(e) => setMarketplaceQuery(e.target.value)} placeholder="Search the marketplace…" />
      </div>
      <Stats>
        <Stat label="Available" value={marketplace.summary?.available ?? 0} note="not yet installed" />
        <Stat label="Installed" value={marketplace.summary?.installed ?? 0} note="from this catalog" />
        <Stat label="Hosted" value={marketplace.summary?.hosted ?? 0} note="manifest-installed" />
        <Stat label="Remote" value={marketplace.summary?.remote ?? 0} note="connect to connect" />
      </Stats>
      {error ? <ErrorNote error={error} /> : null}
      {!marketplace.offers?.length && !error ? <EmptyState title="No marketplace offers"><span className="small">The committed catalog is empty.</span></EmptyState> : null}
      {marketplace.offers?.map((offer) => <div className="capability-card" key={offer.id} style={{ marginBottom: 14 }}>
        <div className="row">
          <strong>{offer.name}</strong>
          <Chip tone={offer.installed ? 'ok' : 'neutral'}>{offer.installed ? 'installed' : 'available'}</Chip>
          {offer.updateAvailable ? <Chip tone="warn">update available</Chip> : null}
          <Chip>{offer.protocol}</Chip>
          <span className="muted small">{offer.id} · v{offer.version}</span>
        </div>
        <p className="small">{offer.description}</p>
        <p className="muted small">Scopes: {offer.scopes?.length ? offer.scopes.join(', ') : 'none declared'} · Capabilities: {offer.capabilities?.length ?? 0}</p>
        <div className="row">
          {offer.installable ? <Button variant="primary" busy={busy === `mk-install-${offer.id}`} disabled={offer.installed} onClick={() => installOffer(offer)}>{offer.installed ? 'Installed' : 'Install'}</Button> : null}
          {offer.connectable ? <Button disabled={offer.installed} onClick={() => connectOffer(offer)}>Connect remote</Button> : null}
        </div>
      </div>)}
    </Panel>

    {/* ---------------- API keys ---------------- */}
    <Panel title="API keys" actions={<Button onClick={() => { setShowKeyForm((v) => !v); setError(null) }}>{showKeyForm ? 'Cancel' : 'New key'}</Button>}>
      <Note terse="Scoped, shown once, stored as a hash." label="Details" detail="API keys authenticate programmatic access to the versioned API. Each key is scoped to what it may do, is shown exactly once at creation, and is stored only as a hash. Issue and revoke keys here." />
      {newKey ? <Banner tone="ok" title="API key created — store it now"><p className="small"><Code>{newKey.secret}</Code><br />This secret is shown once and will not be displayed again.</p></Banner> : null}
      {showKeyForm ? <div className="stack" style={{ marginBottom: 12 }}>
        <Field label="Label"><input className="input" value={keyLabel} maxLength={200} placeholder="e.g. CI pipeline" onChange={(e) => setKeyLabel(e.target.value)} /></Field>
        <Field label="Scopes" hint="The versioned API enforces these scopes; a key can never do more than it declares.">
          <div className="row">
            {['chat', 'image', 'video'].map((scope) => <label key={scope} className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={keyScopes.includes(scope)} onChange={(e) => setKeyScopes((prev) => e.target.checked ? [...prev, scope] : prev.filter((s) => s !== scope))} />{scope}
            </label>)}
          </div>
        </Field>
        <Button variant="primary" busy={busy === 'new-key'} onClick={createKey}>Create API key</Button>
      </div> : null}
      <Stats>
        <Stat label="Keys issued" value={apiKeys.length} note="including revoked" />
        <Stat label="Active" value={apiKeys.filter((k) => !k.revokedAt).length} note="live credentials" />
      </Stats>
      {apiKeys.length ? <div className="stack">
        {apiKeys.map((key) => <div className="row between" key={key.id} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8, marginBottom: 8 }}>
          <div>
            <strong>{key.label || 'unlabeled'}</strong>
            <span className="muted small"> · <Code>{key.prefix}…</Code> · {key.scopes.join(', ')}</span>
            {key.revokedAt ? <Chip tone="warn">revoked</Chip> : <Chip tone="ok">active</Chip>}
          </div>
          {!key.revokedAt ? <Button variant="danger" busy={busy === `revoke-${key.id}`} onClick={() => revokeKey(key.id)}>Revoke</Button> : null}
        </div>)}
      </div> : <EmptyState title="No API keys yet">Create a key to give a program access to the versioned API.</EmptyState>}
    </Panel>

    {/* ---------------- Automation Studio ---------------- */}
    <Panel title="Automation Studio" actions={<Button onClick={() => { setShowWorkflowForm((v) => !v); setError(null) }}>{showWorkflowForm ? 'Cancel' : 'New workflow'}</Button>}>
      <Note terse="Validated fail-closed. No provider call by default." label="Details" detail="Persisted, owner-defined automation workflows. Each workflow is validated fail-closed on save and runs through the deterministic engine with no provider call unless it explicitly consents to external execution." />
      {workflowResult ? <Banner tone={workflowResult.result?.status === 'BLOCKED' ? 'warn' : 'ok'} title={`${workflowResult.action}: ${workflowResult.result?.status ?? 'queued'}`}>
        <p className="small">{workflowResult.result?.note ?? 'The workflow was processed by the deterministic engine.'} Provider calls: {workflowResult.result?.providerCalls ?? 0}.</p>
      </Banner> : null}
      {showWorkflowForm ? <div className="stack" style={{ marginBottom: 12 }}>
        <Field label="Workflow name"><input className="input" value={workflowName} maxLength={200} placeholder="e.g. Nightly knowledge index" onChange={(e) => setWorkflowName(e.target.value)} /></Field>
        <Field label="Capabilities" hint="A comma-separated chain of local capabilities. Each becomes a step; later steps depend on the one before.">
          <input className="input" value={workflowCaps} onChange={(e) => setWorkflowCaps(e.target.value)} placeholder="knowledge.index, benchmark.evidence" />
        </Field>
        <Button variant="primary" busy={busy === 'new-workflow'} onClick={createWorkflow}>Save workflow</Button>
      </div> : null}
      <Stats>
        <Stat label="Workflows" value={workflows.length} note="saved by the owner" />
      </Stats>
      {workflows.length ? <div className="stack">
        {workflows.map((wf) => <div className="row between" key={wf.id} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8, marginBottom: 8 }}>
          <div>
            <strong>{wf.name}</strong>
            <span className="muted small"> · {wf.stepCount} steps · {wf.privacyMode} · {wf.requiredCapabilities.join(', ')}</span>
          </div>
          <div className="row">
            <Button className="ghost small" onClick={() => planWorkflow(wf.id)}>Plan</Button>
            <Button className="ghost small" onClick={() => runWorkflow(wf.id)}>Run</Button>
            <Button variant="danger" className="small" onClick={() => deleteWorkflow(wf.id)}>Delete</Button>
          </div>
        </div>)}
      </div> : <EmptyState title="No workflows yet">Create a workflow to automate a bounded, deterministic sequence of steps.</EmptyState>}
    </Panel>
  </div>
}
