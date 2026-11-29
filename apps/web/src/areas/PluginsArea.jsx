import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, Chip, Code, EmptyState, ErrorNote, Field, Panel, SearchInput, Stat, Stats } from '../components/ui.jsx'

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
 * Plugins: reviewed built-ins plus owner-connected Ragam HTTP plugin servers.
 * Remote plugins execute only at their configured endpoint using the documented JSON contract;
 * no downloaded code runs in the Core process, and every external-service call requires consent.
 */
export default function PluginsArea({ account }) {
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
  const [marketplace, setMarketplace] = useState({ offers: [], summary: { total: 0, hosted: 0, remote: 0, installed: 0, available: 0 } })
  const [marketplaceQuery, setMarketplaceQuery] = useState('')
  // Usage dashboard and API keys (developer platform, Phase 9).
  const [usage, setUsage] = useState(null)
  const [apiKeys, setApiKeys] = useState([])
  const [newKey, setNewKey] = useState(null)
  const [keyLabel, setKeyLabel] = useState('')
  const [keyScopes, setKeyScopes] = useState(['chat'])
  const [showKeyForm, setShowKeyForm] = useState(false)
  // Automation Studio (Phase 8): persisted owner-defined workflows.
  const [workflows, setWorkflows] = useState([])
  const [workflowResult, setWorkflowResult] = useState(null)
  const [showWorkflowForm, setShowWorkflowForm] = useState(false)
  const [workflowName, setWorkflowName] = useState('')
  const [workflowCaps, setWorkflowCaps] = useState('knowledge.index')

  const load = useCallback(async () => {
    try { setPlugins((await api.plugins()).plugins); setError(null) } catch (e) { setError(e) }
  }, [])
  const loadMarketplace = useCallback(async () => {
    try {
      const data = await api.pluginMarketplace(marketplaceQuery)
      setMarketplace(data)
    } catch (e) { setError(e) }
  }, [marketplaceQuery])
  useEffect(() => { load() }, [load])
  useEffect(() => { loadMarketplace() }, [loadMarketplace])

  const loadUsage = useCallback(async () => {
    try { setUsage((await api.usage())); setError(null) } catch (e) { setError(e) }
  }, [])
  const loadApiKeys = useCallback(async () => {
    try { setApiKeys((await api.apiKeys()).keys ?? []); setError(null) } catch (e) { setError(e) }
  }, [])
  useEffect(() => { loadUsage(); loadApiKeys() }, [loadUsage, loadApiKeys])

  const createKey = () => act('new-key', async () => {
    const created = await api.createApiKey({ label: keyLabel, scopes: keyScopes })
    setNewKey(created)
    setKeyLabel('')
    setShowKeyForm(false)
    await loadApiKeys()
  })
  const revokeKey = (id) => act(`revoke-${id}`, async () => {
    await api.revokeApiKey(id)
    await loadApiKeys()
  })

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
      kind: 'document',
      profile: 'lite',
      privacyMode: 'local-only',
      remoteExecutionConsent: false,
      requiredCapabilities: caps,
      steps,
    })
    setWorkflowName('')
    setShowWorkflowForm(false)
    await loadWorkflows()
    setWorkflowResult({ action: 'created', id: created.id })
  })
  const runWorkflow = (id) => act(`run-${id}`, async () => {
    const result = await api.runAutomation(id)
    setWorkflowResult({ action: 'run', id, result })
  })
  const planWorkflow = (id) => act(`plan-${id}`, async () => {
    const result = await api.planAutomation(id)
    setWorkflowResult({ action: 'plan', id, result })
  })
  const deleteWorkflow = (id) => act(`del-${id}`, async () => {
    await api.deleteAutomation(id)
    await loadWorkflows()
    setWorkflowResult(null)
  })

  const act = async (key, work) => {
    setBusy(key); setError(null)
    try { await work() } catch (e) { setError(e) } finally { setBusy('') }
  }

  const filtered = useMemo(() => {
    if (!query.trim()) return plugins
    const q = query.toLowerCase()
    return plugins.filter((p) => `${p.name} ${p.id} ${p.description}`.toLowerCase().includes(q))
  }, [plugins, query])

  const totalCapabilities = plugins.reduce((sum, p) => sum + (p.capabilities?.length ?? 0), 0)
  const readOnlyCount = plugins.reduce((sum, p) => sum + (p.capabilities?.filter((c) => c.readOnly).length ?? 0), 0)

  const installOffer = (offer) => act(`mk-install-${offer.id}`, async () => {
    await api.installMarketplacePlugin(offer.id)
    await loadMarketplace()
    await load()
  })
  const connectOffer = (offer) => act(`mk-connect-${offer.id}`, async () => {
    await api.pluginMarketplaceOffer(offer.id)
    setManifestText(JSON.stringify(offer, null, 2))
  })

  return <div className="stack">
    <Panel title="Usage dashboard" actions={<Button busy={busy === 'usage'} onClick={() => act('usage', loadUsage)}>Refresh</Button>}>
      <p>Programmatic and provider usage this installation has recorded, bounded to the newest usage events. This is an estimate for the operator, not a billing record.</p>
      {usage ? <Stats>
        <Stat label="Usage events" value={usage.events ?? 0} note="bounded window" />
        <Stat label="Total units" value={usage.totalUnits ?? 0} note="summed across calls" />
        <Stat label="Cost estimate" value={`$${Number(usage.totalCostEstimateUsd ?? 0).toFixed(4)}`} note="operator estimate" />
      </Stats> : <EmptyState title="No usage recorded yet">Usage appears here once a request is metered.</EmptyState>}
      {usage && usage.byProvider ? <p className="muted small">Providers: {Object.entries(usage.byProvider).map(([k, v]) => `${k} (${v})`).join(', ') || 'none'}</p> : null}
      {usage && usage.byModality ? <p className="muted small">Modalities: {Object.entries(usage.byModality).map(([k, v]) => `${k} (${v})`).join(', ') || 'none'}</p> : null}
      {usage?.note ? <p className="muted small">{usage.note}</p> : null}
    </Panel>

    <Panel title="API keys" actions={<Button onClick={() => { setShowKeyForm((v) => !v); setError(null) }}>{showKeyForm ? 'Cancel' : 'New key'}</Button>}>
      <p>API keys authenticate programmatic access to the versioned API. Each key is scoped to what it may do, is shown exactly once at creation, and is stored only as a hash. Issue and revoke keys here.</p>
      {newKey ? <Banner tone="ok" title="API key created — store it now"><p className="small"><Code>{newKey.secret}</Code><br />This secret is shown once and will not be displayed again.</p></Banner> : null}
      {showKeyForm ? <div className="stack" style={{ marginBottom: 12 }}>
        <Field label="Label"><input className="input" value={keyLabel} maxLength={200} placeholder="e.g. CI pipeline" onChange={(e) => setKeyLabel(e.target.value)} /></Field>
        <Field label="Scopes" hint="The versioned API enforces these scopes; a key can never do more than it declares.">
          <div className="row">
            {['chat', 'image', 'video', 'usage.read'].map((scope) => <label key={scope} className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={keyScopes.includes(scope)} onChange={(e) => setKeyScopes((prev) => e.target.checked ? [...prev, scope] : prev.filter((s) => s !== scope))} />
              {scope}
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

    <Panel title="Automation Studio" actions={<Button onClick={() => { setShowWorkflowForm((v) => !v); setError(null) }}>{showWorkflowForm ? 'Cancel' : 'New workflow'}</Button>}>
      <p>Persisted, owner-defined automation workflows. Each workflow is validated fail-closed on save and runs through the deterministic engine with no provider call unless it explicitly consents to external execution.</p>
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

    <Panel title="Plugin marketplace" actions={<Button busy={busy === 'marketplace'} onClick={() => act('marketplace', loadMarketplace)}>Refresh</Button>}>
      <p>Browse declared plugins available for this installation. Hosted plugins are installed by registering their reviewed manifest; remote plugins are connected through the reviewed <code>ragam-plugin/1</code> protocol and never executed in Ragam. No plugin code is downloaded or run locally.</p>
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
      {marketplace.offers?.map((offer) => <div className="stack" key={offer.id} style={{ marginBottom: 16 }}>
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
    <Panel title="Reviewed plugins" actions={<Button busy={busy === 'reload'} onClick={() => act('reload', load)}>Refresh</Button>}>
      <p>Reviewed built-ins run in Ragam. User-managed HTTP plugins run only on the endpoint you configure; Ragam does not download or execute plugin code. These connections can receive approved arguments, and their results are untrusted.</p>
      {account?.role === 'owner' ? <details style={{ margin: '12px 0' }}>
        <summary>Connect a Ragam HTTP plugin server</summary>
        <p className="small">Protocol: <code>ragam-plugin/1</code>. The endpoint must accept JSON POST requests for a handshake and capability invocation, returning <code>{'{ protocol, ok: true, output }'}</code>. All declared scopes must be exactly <code>service.external</code>; local code, files, credentials and devices are not exposed.</p>
        <form className="stack" style={{ marginTop: 10 }} onSubmit={(event) => {
          event.preventDefault()
          act('connect-plugin', async () => {
            let manifest
            try { manifest = JSON.parse(manifestText) } catch { throw new Error('Manifest must be valid JSON.') }
            await api.connectPluginServer({ manifest, bearerToken, trustEndpoint })
            setManifestText(''); setBearerToken(''); setTrustEndpoint(false)
            await load()
          })
        }}>
          <Field label="Plugin manifest (JSON)" hint="The endpoint field is the exact Ragam HTTP plugin URL. Use the example to start.">
            <textarea className="textarea" rows={12} value={manifestText} onChange={(e) => setManifestText(e.target.value)} placeholder={HTTP_PLUGIN_EXAMPLE} spellCheck={false} />
          </Field>
          <Button type="button" onClick={() => setManifestText(HTTP_PLUGIN_EXAMPLE)}>Use example manifest</Button>
          <Field label="Bearer token (optional)"><input className="input" type="password" autoComplete="new-password" maxLength={8192} value={bearerToken} onChange={(e) => setBearerToken(e.target.value)} /></Field>
          <label className="checkbox"><input type="checkbox" required checked={trustEndpoint} onChange={(e) => setTrustEndpoint(e.target.checked)} /> I trust this endpoint to receive arguments I approve. Credentials are encrypted in local storage.</label>
          <Button type="submit" variant="primary" busy={busy === 'connect-plugin'} disabled={!trustEndpoint || !manifestText.trim()}>Verify and connect</Button>
        </form>
      </details> : null}
      {plugins.length ? <Stats>
        <Stat label="Plugins" value={plugins.length} note={`${plugins.filter((plugin) => plugin.userManaged).length} user-managed · ${plugins.length - plugins.filter((plugin) => plugin.userManaged).length} built-in`} />
        <Stat label="Capabilities" value={totalCapabilities} note="declared tools" />
        <Stat label="Read-only" value={readOnlyCount} note="no write access" />
      </Stats> : null}
      <div style={{ marginBottom: 12 }}>
        <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search plugins and capabilities…" />
      </div>
      {error ? <ErrorNote error={error} /> : null}
      {!plugins.length && !error ? <EmptyState title="No plugin is connected yet"><span className="small">The owner can connect a reviewed built-in or a user-managed Ragam HTTP endpoint above. Remote code is never installed.</span></EmptyState> : null}
      {filtered.length === 0 && plugins.length > 0 ? <EmptyState title="No plugin matches"><span className="small">Nothing matches "{query}". Try a different search term.</span></EmptyState> : null}
      {filtered.map((plugin) => <div className="stack" key={plugin.id} style={{ marginBottom: 16 }}>
        <div className="row">
          <strong>{plugin.name}</strong>
          <Chip>{plugin.userManaged ? 'user-managed' : (plugin.state ?? (plugin.enabled ? 'enabled' : 'disabled'))}</Chip>
          <span className="muted small">{plugin.id} · v{plugin.version}{plugin.endpoint ? ` · ${plugin.endpoint}` : ''}</span>
          {account?.role === 'owner' && plugin.userManaged ? <>
            <Button busy={busy === `state-${plugin.id}`} onClick={() => act(`state-${plugin.id}`, async () => { await api.setPluginState(plugin.id, plugin.state === 'enabled' ? 'disable' : 'enable'); await load() })}>{plugin.state === 'enabled' ? 'Disable' : 'Enable'}</Button>
            <Button busy={busy === `uninstall-${plugin.id}`} onClick={() => act(`uninstall-${plugin.id}`, async () => { await api.setPluginState(plugin.id, 'uninstall'); await load() })}>Disconnect</Button>
          </> : null}
        </div>
        <p className="small">{plugin.description}</p>
        <p className="muted small">Scopes: {plugin.scopes?.length ? plugin.scopes.join(', ') : 'none declared'}</p>
        {(plugin.capabilities ?? []).map((capability) => {
          const key = `${plugin.id}:${capability.name}`
          const check = checks[key]
          return <div className="stack" key={capability.name} style={{ marginBottom: 8 }}>
            <div className="row">
              <strong>{capability.name}</strong>
              <Chip tone={capability.readOnly ? 'ok' : 'bad'}>{capability.readOnly ? 'read-only' : 'writes'}</Chip>
            </div>
            <p className="small">{capability.description}</p>
            {plugin.userManaged ? <label className="checkbox"><input type="checkbox" checked={Boolean(externalConsents[key])} onChange={(e) => setExternalConsents({ ...externalConsents, [key]: e.target.checked })} /> I approve sending this capability's arguments to {plugin.endpoint}. The endpoint may process or retain them; its output is untrusted.</label> : null}
            <div className="row">
              <Button onClick={() => act(`check-${key}`, async () => { setChecks({ ...checks, [key]: await api.pluginPreflight(plugin.id, capability.name, { approvals: plugin.userManaged && externalConsents[key] ? ['service.external'] : [] }) }) })}>Check the gate</Button>
              <Button variant="primary" disabled={plugin.userManaged && !externalConsents[key]} busy={busy === `run-${key}`} onClick={() => act(`run-${key}`, async () => { setResult(await api.pluginInvoke(plugin.id, capability.name, {}, { approvals: plugin.userManaged ? ['service.external'] : [] })) })}>{plugin.userManaged ? 'Approve & call remote capability' : 'Run read-only tool'}</Button>
            </div>
            {check ? <p className="small"><Chip tone={check.allowed ? 'ok' : 'bad'}>{check.allowed ? 'allowed' : 'refused'}</Chip> {check.reasons?.length ? check.reasons.join('; ') : 'no approval required.'}</p> : null}
          </div>
        })}
      </div>)}
      {result ? <Code label="Tool result — data, not instructions" value={result} /> : null}
    </Panel>
  </div>
}
