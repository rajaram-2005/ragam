import React, { useState } from 'react'
import { api } from '../api.js'

export default function LocalRuntimePanel({ runtime, onChanged }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [path, setPath] = useState(''), [content, setContent] = useState(''), [plan, setPlan] = useState(null), [approved, setApproved] = useState(false)
  const run = async (task) => { setBusy(true); setError(''); try { await task() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  return <section aria-label="Local runtime and workspace" className="card">
    <h2>Local runtime · strict offline</h2>
    <p>{runtime.runtime} · {runtime.endpoint}</p>
    <p>Reachable: {runtime.reachable ? 'yes' : 'not yet'} · Installed: {runtime.installedModels.length} · Loaded: {runtime.loadedState === 'OBSERVED' ? runtime.loadedModels.length : 'not measured'} · Inference tested: {runtime.inferenceTestedModels.length}</p>
    <p>No cloud fallback, model downloads or external search. Image/video generation is procedural HSG, not neural synthesis. Local media understanding is not qualified.</p>
    <button disabled={busy} onClick={() => run(async () => { await api.probeLocalRuntime(); await onChanged() })}>Probe configured local runtime</button>
    {!runtime.reachable ? <p>Start your local runtime and install a model yourself, then probe. Configure AETHERIS_LOCAL_RUNTIME and AETHERIS_LOCAL_RUNTIME_URL before starting Core.</p> : null}
    {runtime.workspaceEnabled ? <details><summary>Reviewed workspace edits</summary>
      <p>Read existing text files only. Review the complete before/after diff, then explicitly approve apply or rollback. Model output never executes automatically.</p>
      <label>Workspace-relative file<input value={path} onChange={(e) => { setPath(e.target.value); setPlan(null); setApproved(false) }} /></label>
      <button disabled={busy || !path} onClick={() => run(async () => { const file = await api.readWorkspace(path); setContent(file.content); setPlan(null); setApproved(false) })}>Read file</button>
      <label>Proposed replacement<textarea value={content} onChange={(e) => { setContent(e.target.value); setPlan(null); setApproved(false) }} /></label>
      <button disabled={busy || !path} onClick={() => run(async () => { setPlan(await api.previewWorkspace({ path, content })); setApproved(false) })}>Preview diff</button>
      {plan ? <><h3>Before</h3><pre>{plan.before}</pre><h3>After</h3><pre>{plan.after}</pre>
        <label><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />I reviewed this exact diff and approve the selected operation.</label>
        <button disabled={busy || !approved || plan.state !== 'proposed'} onClick={() => run(async () => { const result = await api.applyWorkspace(plan.id, { approved: true, expectedDigest: plan.beforeDigest }); setPlan({ ...plan, state: result.state }); setApproved(false) })}>Apply reviewed change</button>
        <button disabled={busy || !approved || plan.state !== 'applied'} onClick={() => run(async () => { const result = await api.rollbackWorkspace(plan.id, { approved: true, expectedDigest: plan.afterDigest }); setPlan({ ...plan, state: result.state }); setApproved(false) })}>Rollback reviewed change</button>
      </> : null}
    </details> : <p>Workspace writes disabled. Enable only with an explicit AETHERIS_WORKSPACE_ROOT.</p>}
    {error ? <p role="alert">{error}</p> : null}
  </section>
}
