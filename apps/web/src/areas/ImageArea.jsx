import StudioInput from '../components/StudioInput.jsx'
import { StudioHeader, StudioStage, KlyvaronProfiles, StudioProviders } from '../components/StudioWorkspace.jsx'
import { sceneToHsgScene } from '../hsg-scene.js'
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, CollapsedText, CopyButton, EmptyState, ErrorNote, Field, Panel, SegmentedControl, Stat, Stats, Note } from '../components/ui.jsx'
import PromptComposer from '../components/PromptComposer.jsx'
import DocumentsPanel from '../components/DocumentsPanel.jsx'
const LayersPanel = lazy(() => import('../components/LayersPanel.jsx').then((m) => ({ default: m.LayersPanel })))
const Viewport3D = lazy(() => import('../components/Viewport3D.jsx').then(m => ({ default: m.Viewport3D })))
import { boxGeometry } from '../geometry.js'
import { createHistory, commit, undo, redo, canUndo, canRedo, current } from '../history.js'
import { buildMentionContext } from '../mention-context.js'
import { parsePrompt } from '../mentions.js'

// The Image area is a real provider surface, not a placeholder.
//
// It can only render an `<img>` for a job whose artifact the Core validated and stored; a queued,
// failed or deleted job has no image element at all. The prompt that produced each image, the
// provider and model that answered, and the measured dimensions/digest are shown beside it, because
// an image with no provenance is indistinguishable from a stock picture.

const DEFAULT_SIZES = ['1024x1024', '1536x1024', '1024x1536', 'auto']
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'timed_out'])
const JOB_FILTER_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'succeeded', label: 'Succeeded' },
  { value: 'failed', label: 'Failed' },
]

const bytesOf = (value) => {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}
const when = (value) => {
  const time = Number(value)
  return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString() : '—'
}

export default function ImageArea({ provider, readiness, refreshReadiness, onSettings, industryMode = false }) {
  const [jobs, setJobs] = useState([])
  const [prompt, setPrompt] = useState('')
  const [useScene, setUseScene] = useState(false)
  const [promptHistory, setPromptHistory] = useState([])
  const [docs, setDocs] = useState([])
  const initialScene = [{
    id: 'scene-cube',
    name: 'Cube',
    transform: { position: [0, 1, 0], rotation: [20, 30, 0], scale: [1, 1, 1] },
    geometry: boxGeometry(1),
    visible: true,
    locked: false,
  }]
  // The committed scene lives in an undo/redo history (directive §5/§13).
  // During a gizmo drag a live preview scene updates continuously; on
  // pointer-up the preview is committed as one discrete history entry.
  const [history, setHistory] = useState(() => createHistory({ initial: initialScene }))
  const [previewScene, setPreviewScene] = useState(null)
  const scene = previewScene ?? current(history)
  const [gizmoMode, setGizmoMode] = useState('move')
  const [selectedObjectId, setSelectedObjectId] = useState(null)
  // Commit the live preview into history as one discrete undo step.
  const commitScene = useCallback((next) => {
    const state = next ?? previewScene ?? current(history)
    setHistory((h) => commit(h, state, 'Edit 3D scene'))
    setPreviewScene(null)
  }, [previewScene, history])
  const doUndo = useCallback(() => {
    setHistory((h) => undo(h).history)
    setPreviewScene(null)
  }, [])
  const doRedo = useCallback(() => {
    setHistory((h) => redo(h).history)
    setPreviewScene(null)
  }, [])
  const [size, setSize] = useState('auto')
  const [remoteApproval, setRemoteApproval] = useState(null)
  const submitting = useRef(false), jobAction = useRef(false)
  const [actingJob, setActingJob] = useState(null)
  const [model, setModel] = useState('')
  const [selectedConnectionId, setSelectedConnectionId] = useState(readiness?.media?.image?.connectionId ?? 'klyvaron-native')
  const routeInitialized = useRef(Boolean(readiness?.media?.image))
  useEffect(() => {
    if (routeInitialized.current || !readiness?.media?.image) return
    routeInitialized.current = true
    setSelectedConnectionId(readiness.media.image.connectionId ?? 'klyvaron-native')
  }, [readiness?.media?.image])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')
  const [jobFilter, setJobFilter] = useState('all')
  const [jobView, setJobView] = useState('list')
  const [confirmClear, setConfirmClear] = useState(false)

  // The server publishes which configured connection an image request will use, and what
  // controls that wire documents. Reading both from the readiness record means this area
  // cannot disagree with the route: an adapter that offers no size control simply gets no
  // size field, rather than sending a value the provider never defined.

  const inputSection = useRef(null)
  const nativeModels = readiness?.klyvaron?.modelIdentities?.image ?? (readiness?.media?.image?.connectionId === 'klyvaron-native' ? readiness.media.image.models ?? [] : [])
  const chooseNativeProfile = async id => {
    if (submitting.current || busy || !nativeModels.includes(id)) return
    submitting.current = true
    setBusy(true); setRemoteConfirmed(false); setError(null)
    try {
      await api.activateProvider('klyvaron-native', 'image')
      setSelectedConnectionId('klyvaron-native'); setModel(id)
      await refreshReadiness?.()
      setNotice(`Selected ${id}. Review the prompt before generating; no render started.`)
    } catch (error) { setError(error) } finally { submitting.current = false; setBusy(false) }
  }

  const connection = useMemo(() => {
    const mediaImage = readiness?.media?.image
    const candidates = (provider?.connections ?? []).filter((entry) => entry.modality === 'image' && entry.configured)
    const nativeModels = readiness?.klyvaron?.modelIdentities?.image ?? (mediaImage?.connectionId === 'klyvaron-native' ? mediaImage.models : [])
    const native = nativeModels?.length ? {
      id: 'klyvaron-native', label: 'Klyvaron Native (procedural HSG)', firstParty: true,
      configured: true, models: nativeModels, sizes: mediaImage?.connectionId === 'klyvaron-native' ? (mediaImage.sizes ?? []) : [],
    } : null
    if (selectedConnectionId === 'klyvaron-native') return native
    if (selectedConnectionId) return candidates.find((entry) => entry.id === selectedConnectionId) ?? null
    if (mediaImage?.connectionId === 'klyvaron-native') return native
    return candidates.find((entry) => entry.id === mediaImage?.connectionId)
      ?? null
  }, [provider, readiness, selectedConnectionId])
  const review = useMemo(() => ({}), [selectedConnectionId, provider?.revision, model, size, prompt, docs, industryMode, useScene, scene])
  const remoteConfirmed = remoteApproval === review
  const setRemoteConfirmed = value => setRemoteApproval(value ? review : null)
  useEffect(() => { setRemoteApproval(null) }, [review])
  const models = connection?.models ?? []
  const SIZES = connection?.sizes?.length ? connection.sizes : (connection ? [] : DEFAULT_SIZES)

  // Referenceable documents become @ mention resources.
  const fileMentions = useMemo(
    () => docs.filter((doc) => doc.text != null && doc.text.trim()).map((doc) => ({ id: doc.id, label: doc.filename, description: doc.label })),
    [docs],
  )

  // The @ mention context for this workspace: image models + relevant tools.
  const mentionContext = useMemo(
    () => buildMentionContext('image', {
      pluginsEnabled: Boolean(readiness?.capabilities?.plugins),
      mcpEnabled: Boolean(readiness?.capabilities?.mcp),
      services: [],
      files: fileMentions,
    }),
    [readiness, fileMentions],
  )

  useEffect(() => {
    if (model && !models.includes(model)) setModel('')
    if (!models.length && model) setModel('')
  }, [models, model])

  useEffect(() => {
    if (!SIZES.length) return
    if (!SIZES.includes(size)) setSize(SIZES.includes('auto') ? 'auto' : SIZES[0])
  }, [SIZES, size])

  useEffect(() => {
    let alive = true
    const load = async () => {
      try { const data = await api.imageJobs(); if (alive) setJobs(data.jobs ?? []) } catch (e) { if (alive) setError(e) }
    }
    load()
    return () => { alive = false }
  }, [])

  // A job is a server record, not a client promise. Poll until every visible job is terminal, then
  // stop: a succeeded image is not re-requested in the background.
  const pending = jobs.some((job) => !TERMINAL.has(job.state))
  useEffect(() => {
    if (!pending) return
    let alive = true
    const id = setInterval(async () => {
      try { const data = await api.imageJobs(); if (alive) setJobs(data.jobs ?? []) } catch { if (alive) setNotice('Job status could not be refreshed. Status reads will retry; generation is never resubmitted automatically.') }
    }, 1000)
    return () => { alive = false; clearInterval(id) }
  }, [pending])

  const buildImageBody = async (promptText, { model: useModel = model, size: useSize = size, useScene: useSceneFlag = useScene, scene: useSceneState = scene, rawScene, industryMode: useIndustry = industryMode } = {}) => {
    // Document-aware generation (section 8): attach referenced, referenceable
    // documents as structured context. The backend ignores unknown fields,
    // and the reference report records exactly what was attached.
    const segments = parsePrompt(promptText)
    const { referencedDocumentIds, buildGenerationRequest } = await import('../document-generation.js')
    const refIds = referencedDocumentIds(segments, docs)
    return buildGenerationRequest({
      prompt: promptText,
      docs,
      referencedIds: refIds,
      base: {
        size: SIZES.length ? useSize : undefined,
        model: useModel,
        provider: connection.id, authorization: { remoteMediaConfirmed: remoteConfirmed, providerRevision: provider?.revision },
        ...(connection.firstParty && (rawScene || useSceneFlag) ? { scene: rawScene ?? sceneToHsgScene(useSceneState) } : {}),
        ...(useIndustry ? { industryMode: 'manufacturing' } : {}),
      },
    })
  }
  const submitImage = async (body) => {
    const report = body._referenceReport
    const job = await api.generateImage(body)
    setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)])
    setPrompt('')
    setNotice((report?.count ? `Attached ${report.count} document(s), ${report.attachedChars} characters. ` : '') + 'Generation queued. The image appears here when the provider returns bytes this build can validate.')
    return job
  }
  const generate = async (event, promptText) => {
    if (event?.preventDefault) event.preventDefault()
    const text = (promptText ?? prompt).trim()
    if (submitting.current || busy || !connection || !models.includes(model) || !text) return
    if (text !== prompt.trim()) { setPrompt(text); setRemoteConfirmed(false); setNotice('Review this changed prompt before generating.'); return }
    if (!connection.firstParty && !remoteConfirmed) { setError(Error('Confirm external provider routing before generating.')); return }
    submitting.current = true
    setBusy(true); setError(null); setNotice('')
    setPrompt(text)
    setPromptHistory((current) => [text, ...current.filter((entry) => entry !== text)].slice(0, 20))
    try {
      const body = await buildImageBody(text, { model, size, useScene, scene, industryMode })
      await submitImage(body)
    } catch (e) { setError(e) } finally { submitting.current = false; setRemoteConfirmed(false); setBusy(false) }
  }

  // Reuse a finished job's prompt in the composer (mirrors Chat "Revise"): the text is
  // loaded for review, nothing is resent, and remote routing consent is cleared.
  const reusePrompt = (job) => {
    const text = (job.params?.prompt ?? '').trim()
    if (!text) return
    setPrompt(text)
    if (connection?.firstParty && job.params?.scene) setUseScene(true)
    setRemoteConfirmed(false)
    setNotice('Loaded this job’s prompt into the composer. Review and generate when ready.')
  }
  // Re-run a job with the same provenance. Native/local routes are free and consent-free,
  // so they re-queue immediately; external routes only fill the composer and require the
  // user to confirm routing and generate, never an automatic remote charge.
  const regenerate = async (job) => {
    const jobPrompt = (job.params?.prompt ?? '').trim()
    if (!jobPrompt || !connection || !models.length || submitting.current || busy) return
    const jobModel = job.params?.model ?? ''
    const jobSize = job.params?.size
    const jobScene = job.params?.scene
    const jobIndustry = job.params?.industryMode === 'manufacturing'
    setPrompt(jobPrompt)
    if (models.includes(jobModel)) setModel(jobModel)
    if (SIZES.includes(jobSize)) setSize(jobSize)
    if (connection.firstParty && jobScene) setUseScene(true)
    setRemoteConfirmed(false)
    if (!connection.firstParty) {
      setNotice('Loaded this job’s settings. Confirm provider routing below, then Generate to re-run.')
      return
    }
    if (!models.includes(jobModel)) {
      setNotice('The original model is no longer available; choose a model and generate to re-run.')
      return
    }
    submitting.current = true
    setBusy(true); setError(null); setNotice('')
    try {
      const body = await buildImageBody(jobPrompt, { model: jobModel, size: SIZES.includes(jobSize) ? jobSize : size, useScene: Boolean(jobScene), scene, rawScene: jobScene, industryMode: jobIndustry })
      await submitImage(body)
    } catch (e) { setError(e) } finally { submitting.current = false; setRemoteConfirmed(false); setBusy(false) }
  }

  const cancel = async (id) => {
    if (jobAction.current) return
    jobAction.current = true; setActingJob(id); setError(null)
    try {
      await api.cancelMediaJob(id)
      const updated = await api.imageJob(id)
      setJobs(current => current.map(job => job.id === id ? updated : job))
      setNotice('Cancellation requested. No partial image is shown. Provider processing or billing may already have occurred; cancellation is not a refund guarantee.')
    } catch (error) { setError(error) }
    finally { jobAction.current = false; setActingJob(null) }
  }

  const remove = async (id) => {
    if (jobAction.current) return
    jobAction.current = true; setActingJob(id)
    setError(null)
    try {
      await api.deleteImageJob(id)
      setJobs((current) => current.filter((job) => job.id !== id))
      setNotice('Image and its job record deleted.')
      await refreshReadiness?.()
    } catch (e) { setError(e) } finally { jobAction.current = false; setActingJob(null) }
  }

  // A filtered, terminal-only view for bulk cleanup and JSON export.
  const filteredJobs = useMemo(() => {
    if (jobFilter === 'succeeded') return jobs.filter((job) => job.state === 'succeeded')
    if (jobFilter === 'failed') return jobs.filter((job) => ['failed', 'cancelled', 'timed_out'].includes(job.state))
    return jobs
  }, [jobs, jobFilter])
  const terminalJobs = useMemo(() => jobs.filter((job) => TERMINAL.has(job.state)), [jobs])
  const clearFinished = async () => {
    if (!confirmClear) { setConfirmClear(true); setNotice(`This will delete ${terminalJobs.length} finished job(s) and their records. Click “Delete finished” again to confirm.`); return }
    let removed = 0
    for (const job of terminalJobs) {
      try { await api.deleteImageJob(job.id); removed += 1 } catch (e) { setError(e) }
    }
    setJobs((current) => current.filter((job) => !TERMINAL.has(job.state)))
    setConfirmClear(false)
    setNotice(`Deleted ${removed} finished job(s) and their records.`)
    await refreshReadiness?.()
  }
  const exportAllMetadata = () => {
    const text = JSON.stringify(filteredJobs.map((job) => ({
      id: job.id, state: job.state, createdAt: job.createdAt,
      params: job.params, result: job.result, artifact: job.artifact,
    })), null, 2)
    try {
      if (globalThis.navigator?.clipboard?.writeText) navigator.clipboard.writeText(text)
    } catch { /* clipboard may be blocked; the JSON is still in the job cards */ }
    setNotice(`Copied metadata for ${filteredJobs.length} visible job(s) as JSON.`)
  }

  const succeeded = jobs.filter((job) => job.state === 'succeeded')
  const failed = jobs.filter((job) => job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out')

  return <div className="studio-workspace"><StudioHeader kind="image" jobs={jobs} /><div className="studio-layout"><div className="studio-main"><StudioStage kind="image" jobs={jobs} /><KlyvaronProfiles kind="image" models={nativeModels} selected={connection?.firstParty ? model : null} onChoose={chooseNativeProfile} busy={busy} /><Panel title="Generation direction" actions={<Button onClick={() => onSettings?.()}>Provider Settings</Button>}>
          <Field label="Generation route" hint="Native HSG runs locally. External providers are used only after you select one here; remote APIs may bill.">
            <select className="select" aria-label="Image generation route" value={selectedConnectionId} onChange={async (event) => {
              const id = event.target.value
              if (submitting.current || busy) return
              submitting.current = true
              setBusy(true); setRemoteConfirmed(false)
              try {
                await api.activateProvider(id, 'image')
                setSelectedConnectionId(id); setModel('')
                await refreshReadiness?.()
                setNotice(id === 'klyvaron-native' ? 'Native Klyvaron HSG selected.' : 'Image provider selection saved for this workspace.')
              } catch (e) { setError(e) } finally { submitting.current = false; setBusy(false) }
            }} disabled={busy}>
              {!connection && selectedConnectionId !== 'klyvaron-native' ? <option value={selectedConnectionId}>Selected route unavailable — choose explicitly</option> : null}
              <option value="klyvaron-native">Klyvaron Native (default)</option>
              {(provider?.connections ?? []).filter((entry) => entry.modality === 'image' && entry.configured).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select>
          </Field>
    {!connection
      ? <Banner tone="warn" title="No image provider is configured">
          <p>Add an image connection in Provider Settings and test it.</p>
          <Note terse="No simulated output, no local fallback." label="Details" detail="Add an image-capable connection in Provider Settings (OpenAI Images, Gemini Images, Stability AI, Recraft, Ideogram, FLUX, fal.ai, Replicate, Adobe Firefly or ComfyUI) and test it. A chat connection is not reused as an image provider: a model name in a chat list does not prove image generation. No simulated output or local fallback is ever shown here." />
        </Banner>
      : null}
    {connection && !models.length
      ? <Banner tone="warn" title="This image connection has no models yet">
          <p className="small"><strong>Test connection</strong> lists the models. No listed model, no generation.</p>
        </Banner>
      : null}
    {connection && !['klyvaron-native', 'comfyui'].includes(connection.id) ? <Banner tone="warn" title="Remote image provider may bill"><Note terse={`Goes to ${connection.label} — may bill.`} label="Details" detail={`Requests go to ${connection.label}; check the provider’s current pricing, retention and terms. Ragam does not guarantee a free tier.`} /></Banner> : null}
    {industryMode && connection ? <Banner tone="warn" title="Manufacturing prompt guidance is on"><Note terse="Illustrative only, not evidence." label="Details" detail="Guidance is appended to image prompts as advisory text. Generated images are illustrative, not evidence of actual equipment, safe operation or approved procedures." /></Banner> : null}

    {connection && models.length
      ? <div className="stack" style={{ gap: 12 }}>
          {SIZES.length
            ? <Field label="Size" hint="Requested dimensions; the stored artifact records what was actually returned.">
                <select className="select" value={size} onChange={(e) => setSize(e.target.value)} disabled={busy} style={{ width: 200 }}>
                  {SIZES.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </Field>
            : null}

          {!connection?.firstParty ? <label className="small"><input type="checkbox" checked={remoteConfirmed} onChange={(event) => setRemoteConfirmed(event.target.checked)} /> I approve this one image request to {connection.label}, exact model {model || 'not selected'}, including prompts and referenced context. Costs are unknown; provider charges and retention may apply.</label> : null}
          {connection.firstParty ? <label className="small"><input type="checkbox" aria-label="Render committed 3D scene" checked={useScene} disabled={busy} onChange={event => setUseScene(event.target.checked)} /> Render committed 3D scene instead of compiling the prompt into a scene. When off, the bounded HSG prompt compiler interprets the direction.</label> : null}
          <PromptComposer
            workspace="image"
            context={mentionContext}
            value={prompt}
            onChange={setPrompt}
            onGenerate={(text) => generate(null, text)}
            models={models}
            model={model}
            onModelChange={setModel}
            history={promptHistory}
            placeholder="Describe the image to generate… use @ to reference a model, tool or file"
            generateLabel="Generate image"
            busy={busy}
            onAttachFiles={() => { inputSection.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); inputSection.current?.querySelector('input[type=file]')?.click() }}
          />
        </div>
      : null}

    {error ? <ErrorNote error={error} /> : null}
    {notice ? <Banner tone="ok" title="Queued"><p>{notice}</p></Banner> : null}

    {jobs.length ? <Stats>
      <Stat label="Images stored" value={succeeded.length} note="Validated containers only" />
      <Stat label="Failed jobs" value={failed.length} note="No substitute output" />
      <Stat label="Jobs shown" value={filteredJobs.length} note="After the current filter" />
    </Stats> : null}

    <div className="studio-jobs-toolbar">
      <SegmentedControl label="Filter" options={JOB_FILTER_OPTIONS} value={jobFilter} onChange={setJobFilter} />
      <SegmentedControl label="Layout" options={[{ value: 'list', label: 'List' }, { value: 'grid', label: 'Gallery' }]} value={jobView} onChange={setJobView} />
      <CopyButton text={filteredJobs.map((job) => JSON.stringify({ id: job.id, state: job.state, params: job.params, result: job.result, artifact: job.artifact, createdAt: job.createdAt })).join('\n')} label="Copy all metadata" className="ghost small" />
      <Button variant={confirmClear ? 'danger' : 'default'} disabled={!terminalJobs.length} onClick={clearFinished}>{confirmClear ? `Confirm delete ${terminalJobs.length}` : 'Delete finished'}</Button>
    </div>

    {jobs.length === 0 ? (
      <EmptyState title="No image jobs yet">Generate an image to create the first job. A job that fails stays visible with its reason and never becomes a picture.</EmptyState>
    ) : filteredJobs.length === 0 ? (
      <EmptyState title="No jobs match this filter">Clear the filter to see all image jobs.</EmptyState>
    ) : jobView === 'grid' ? (
      <div className="image-grid">
        {filteredJobs.map((job) => <article className="image-grid-item panel" key={job.id} data-state={job.state}>
          {job.state === 'succeeded' && job.artifact
            ? <img className="generated-image" loading="lazy" src={api.imageArtifactUrl(job.id)} alt={job.result?.revisedPrompt ?? job.params?.prompt ?? 'Generated image'} />
            : <div className="image-grid-placeholder"><strong>{job.state === 'succeeded' ? 'Generated image' : `Job ${job.state}`}</strong></div>}
          <div className="meta">
            <p className="small"><strong>Prompt:</strong> <CollapsedText value={job.params?.prompt} limit={120} /></p>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <CopyButton text={job.params?.prompt ?? ''} label="Copy prompt" className="ghost small" />
              <Button type="button" className="ghost small" onClick={() => reusePrompt(job)}>Reuse</Button>
              <Button type="button" className="ghost small" onClick={() => regenerate(job)}>Regenerate</Button>
              {job.artifact ? <a className="button ghost small" href={api.imageArtifactUrl(job.id)} download={`image-${job.id.slice(0, 8)}.${job.artifact.format === 'jpeg' ? 'jpg' : job.artifact.format}`}>Download</a> : null}
              <Button variant="danger" className="ghost small" disabled={actingJob !== null} onClick={() => remove(job.id)}>Delete</Button>
            </div>
          </div>
        </article>)}
      </div>
    ) : (
      <div className="image-jobs">
        {filteredJobs.map((job) => <article className="image-job panel" key={job.id} data-state={job.state}>
          <div className="row between">
            <strong>{job.state === 'succeeded' ? 'Generated image' : `Job ${job.state}`}</strong>
            <small>{when(job.createdAt)}</small>
          </div>
          <p className="small"><strong>Prompt:</strong> <CollapsedText value={job.params?.prompt} limit={300} /></p>
          {job.params?.industryMode === 'manufacturing' ? <p className="small">Manufacturing prompt guidance applied · illustrative output only.</p> : null}
          <p className="small">
            {job.params?.provider} · {job.result?.model ?? job.params?.model}
            {job.artifact ? ` · ${job.artifact.format?.toUpperCase()} · ${bytesOf(job.artifact.byteLength)} · sha256 ${job.artifact.sha256?.slice(0, 12)}…` : ''}
          </p>
          {job.state === 'succeeded' && job.artifact
            ? <img className="generated-image" loading="lazy" src={api.imageArtifactUrl(job.id)} alt={job.result?.revisedPrompt ?? job.params?.prompt ?? 'Generated image'} />
            : null}
          {job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out'
            ? <Banner tone="bad" title="No image was produced"><p>{job.error ?? 'The job ended without an artifact.'}</p></Banner>
            : null}
          {!TERMINAL.has(job.state)
            ? <p className="small">Waiting… {job.stage ?? job.state}</p>
            : null}
          <div className="row">
            {job.artifact ? <a className="button" href={api.imageArtifactUrl(job.id)} download={`image-${job.id.slice(0, 8)}.${job.artifact.format === 'jpeg' ? 'jpg' : job.artifact.format}`}>Download</a> : null}
            {job.artifact ? <CopyButton text={JSON.stringify(job, null, 2)} label="Copy JSON" className="ghost small" /> : null}
            <CopyButton text={job.params?.prompt ?? ''} label="Copy prompt" className="ghost small" />
            <Button type="button" className="ghost small" onClick={() => reusePrompt(job)}>Reuse prompt</Button>
            <Button type="button" className="ghost small" onClick={() => regenerate(job)}>Regenerate</Button>
            {!TERMINAL.has(job.state) ? <Button type="button" disabled={actingJob !== null} onClick={() => cancel(job.id)}>Cancel image job</Button> : null}
            <Button variant="danger" disabled={actingJob !== null} onClick={() => remove(job.id)}>Delete image and record</Button>
          </div>
        </article>)}
      </div>
    )}
  </Panel>
  <Panel title="3D Scene" subtitle="Interactive viewport" actions={<>
      <Button onClick={doUndo} disabled={!canUndo(history)} title="Undo last edit">↶ Undo</Button>
      <Button onClick={doRedo} disabled={!canRedo(history)} title="Redo last edit">↷ Redo</Button>
    </>}>
    <Suspense fallback={<div className="viewport3d-loading">Loading 3D viewport…</div>}>
        <Viewport3D scene={scene} onSceneChange={setPreviewScene} onCommit={commitScene} mode={gizmoMode} onModeChange={setGizmoMode} />
      </Suspense>
  </Panel>
  <Panel title="Scene Hierarchy" subtitle="Layers and objects">
    <Suspense fallback={<div className="viewport3d-loading">Loading layers…</div>}>
      <LayersPanel
        scene={scene}
        onSceneChange={(next) => { setPreviewScene(next); commitScene(next) }}
        selectedId={selectedObjectId}
        onSelect={setSelectedObjectId}
      />
    </Suspense>
  </Panel>
  <DocumentsPanel docs={docs} onDocsChange={setDocs} />
</div><aside className="studio-sidebar" ref={inputSection}><StudioInput kind="image" generationBusy={busy} onAnalysisComplete={refreshReadiness} provider={provider} onSettings={onSettings} onApply={text => { setPrompt(text); setUseScene(false); setRemoteConfirmed(false) }} /><StudioProviders kind="image" provider={provider} onSettings={onSettings} /></aside></div></div>
}
