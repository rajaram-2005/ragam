import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, CopyButton, EmptyState, ErrorNote, Panel, Stat, Stats } from '../components/ui.jsx'
import PromptComposer from '../components/PromptComposer.jsx'
import DocumentsPanel from '../components/DocumentsPanel.jsx'
const LayersPanel = lazy(() => import('../components/LayersPanel.jsx').then((m) => ({ default: m.LayersPanel })))
const Viewport3D = lazy(() => import('../components/Viewport3D.jsx'))
import { boxGeometry } from '../geometry.js'
import { createHistory, commit, undo, redo, canUndo, canRedo, current } from '../history.js'
import { buildMentionContext } from '../mention-context.js'
import { parsePrompt } from '../mentions.js'

// The Image area is a native HSG surface, not a provider proxy.
//
// It can only render an `<img>` for a job whose artifact the Core validated and stored; a queued,
// failed or deleted job has no image element at all. The prompt that produced each image, the
// provider and model that answered, and the measured dimensions/digest are shown beside it, because
// an image with no provenance is indistinguishable from a stock picture.

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'timed_out'])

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

export default function ImageArea({ readiness, refreshReadiness, industryMode = false }) {
  const [jobs, setJobs] = useState([])
  const [prompt, setPrompt] = useState('')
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
  const [model, setModel] = useState('klyvaron-pro-image')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')

  // Native HSG is the only Image generation runtime. Provider connections are not consulted.
  const mediaImage = readiness?.media?.image
  const connection = mediaImage?.native
    ? { id: 'klyvaron-native', label: 'Klyvaron HSG', models: mediaImage.models ?? [] }
    : null
  const models = connection?.models ?? []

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
    if (models.length && !models.includes(model)) setModel(models[0])
    if (!models.length && model) setModel('')
  }, [models, model])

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
      try { const data = await api.imageJobs(); if (alive) setJobs(data.jobs ?? []) } catch { /* the next tick retries */ }
    }, 1000)
    return () => { alive = false; clearInterval(id) }
  }, [pending])

  const generate = async (event, promptText) => {
    if (event?.preventDefault) event.preventDefault()
    const text = (promptText ?? prompt).trim()
    if (!connection || !models.includes(model) || !text) return
    setBusy(true); setError(null); setNotice('')
    setPrompt(text)
    setPromptHistory((current) => [text, ...current.filter((entry) => entry !== text)].slice(0, 20))
    try {
      // Document-aware generation (section 8): attach referenced, referenceable
      // documents as structured context. The backend ignores unknown fields,
      // and the reference report records exactly what was attached.
      const segments = parsePrompt(text)
      const { referencedDocumentIds, buildGenerationRequest } = await import('../document-generation.js')
      const refIds = referencedDocumentIds(segments, docs)
      const body = buildGenerationRequest({
        prompt: text,
        docs,
        referencedIds: refIds,
        base: { model, ...(industryMode ? { industryMode: 'manufacturing' } : {}) },
      })
      const report = body._referenceReport
      const job = await api.generateImage(body)
      if (report.count > 0) {
        setNotice('Generation queued with ' + report.count + ' document reference(s) attached (' + report.attachedChars + ' characters of extracted context).' + (report.truncated.length ? ' Some references were truncated: ' + report.truncated.join(', ') + '.' : ''))
      }
      setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)])
      setPrompt('')
      setNotice('Klyvaron is constructing the scene. The image appears after its PNG artifact passes validation.')
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  const remove = async (id) => {
    setError(null)
    try {
      await api.deleteImageJob(id)
      setJobs((current) => current.filter((job) => job.id !== id))
      setNotice('Image and its job record deleted.')
      await refreshReadiness?.()
    } catch (e) { setError(e) }
  }

  const succeeded = jobs.filter((job) => job.state === 'succeeded')
  const failed = jobs.filter((job) => job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out')

  return <><Panel title="Klyvaron Image">
    {!connection
      ? <Banner tone="warn" title="Native image engine unavailable">
          <p>The native Klyvaron Image engine is not available in this build. Image generation does not require provider credentials.</p>
          <p>No simulated output or local fallback is ever shown here.</p>
        </Banner>
      : null}
    {industryMode && connection ? <Banner tone="warn" title="Manufacturing prompt guidance is on"><p>Guidance is appended to image prompts as advisory text. Generated images are illustrative, not evidence of actual equipment, safe operation or approved procedures.</p></Banner> : null}

    {connection && models.length
      ? <div className="stack" style={{ gap: 12 }}>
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
            placeholder="Describe a scene to construct… use @ to reference a model, tool or file"
            generateLabel="Generate image"
            busy={busy}
          />
        </div>
      : null}

    {error ? <ErrorNote error={error} /> : null}
    {notice ? <Banner tone="ok" title="Queued"><p>{notice}</p></Banner> : null}

    {jobs.length ? <Stats>
      <Stat label="Images stored" value={succeeded.length} note="Validated containers only" />
      <Stat label="Failed jobs" value={failed.length} note="No substitute output" />
      <Stat label="Jobs shown" value={jobs.length} note="Newest first" />
    </Stats> : null}

    {jobs.length ? (
      <div className="image-jobs">
        {jobs.map((job) => <article className="image-job panel" key={job.id} data-state={job.state}>
          <div className="row between">
            <strong>{job.state === 'succeeded' ? 'Generated image' : `Job ${job.state}`}</strong>
            <small>{when(job.createdAt)}</small>
          </div>
          <p className="small"><strong>Prompt:</strong> {job.params?.prompt}</p>
          {job.params?.industryMode === 'manufacturing' ? <p className="small">Manufacturing prompt guidance applied · illustrative output only.</p> : null}
          <p className="small">
            {job.result?.model ?? job.params?.model}
            {job.result?.width && job.result?.height ? ` · ${job.result.width}×${job.result.height}` : ''}
            {job.artifact ? ` · ${job.artifact.format?.toUpperCase()} · ${bytesOf(job.artifact.byteLength)} · sha256 ${job.artifact.sha256?.slice(0, 12)}…` : ''}
          </p>
          {job.state === 'succeeded' && job.artifact
            ? <img className="generated-image" loading="lazy" src={api.imageArtifactUrl(job.id)} alt={job.result?.revisedPrompt ?? job.params?.prompt ?? 'Generated image'} />
            : null}
          {job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out'
            ? <Banner tone="bad" title="No image was produced"><p>{job.error ?? 'The job ended without an artifact.'}</p></Banner>
            : null}
          {!TERMINAL.has(job.state)
            ? <p className="small">Rendering… {job.stage ?? job.state}. The image is shown after its bytes pass validation.</p>
            : null}
          <div className="row">
            {job.artifact ? <a className="button" href={api.imageArtifactUrl(job.id)} download={`image-${job.id.slice(0, 8)}.${job.artifact.format === 'jpeg' ? 'jpg' : job.artifact.format}`}>Download</a> : null}
            {job.artifact ? <CopyButton text={JSON.stringify(job, null, 2)} label="Copy JSON" className="ghost small" /> : null}
            <Button variant="danger" onClick={() => remove(job.id)}>Delete image and record</Button>
          </div>
        </article>)}
      </div>
    ) : (
      <EmptyState title="No image jobs yet">Describe a scene to create your first image. Failed jobs remain visible with their reason and never become a picture.</EmptyState>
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
</>
}
