import { sceneToHsgScene } from '../hsg-scene.js'
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, CopyButton, EmptyState, ErrorNote, Field, Panel, Stat, Stats } from '../components/ui.jsx'
import PromptComposer from '../components/PromptComposer.jsx'
import DocumentsPanel from '../components/DocumentsPanel.jsx'
const LayersPanel = lazy(() => import('../components/LayersPanel.jsx').then((m) => ({ default: m.LayersPanel })))
const Viewport3D = lazy(() => import('../components/Viewport3D.jsx'))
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

export default function ImageArea({ provider, readiness, refreshReadiness, onSettings, industryMode = false, localOnlyMode = false }) {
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
  const [size, setSize] = useState('auto')
  const [remoteConfirmed, setRemoteConfirmed] = useState(false)
  const [model, setModel] = useState('')
  const [selectedConnectionId, setSelectedConnectionId] = useState(readiness?.media?.image?.connectionId ?? 'klyvaron-native')
  useEffect(() => { setSelectedConnectionId(readiness?.media?.image?.connectionId ?? 'klyvaron-native') }, [readiness?.media?.image?.connectionId])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')

  // The server publishes which configured connection an image request will use, and what
  // controls that wire documents. Reading both from the readiness record means this area
  // cannot disagree with the route: an adapter that offers no size control simply gets no
  // size field, rather than sending a value the provider never defined.
  const [analysisByJob, setAnalysisByJob] = useState({})
  const [editPromptByJob, setEditPromptByJob] = useState({})

  const connection = useMemo(() => {
    const mediaImage = readiness?.media?.image
    const candidates = (provider?.connections ?? []).filter((entry) => entry.modality === 'image' && entry.configured)
    const native = mediaImage?.models?.length ? {
      id: 'klyvaron-native', label: 'Klyvaron Native (procedural HSG)', firstParty: true,
      configured: true, models: mediaImage.models, sizes: mediaImage.sizes ?? [],
    } : null
    if (selectedConnectionId === 'klyvaron-native') return native
    if (selectedConnectionId) return candidates.find((entry) => entry.id === selectedConnectionId) ?? native
    if (mediaImage?.connectionId === 'klyvaron-native') return native
    return candidates.find((entry) => entry.id === mediaImage?.connectionId)
      ?? candidates.find((entry) => entry.configured) ?? native
  }, [provider, readiness, selectedConnectionId])
  const models = connection?.models ?? []
  const localOnlyUnsupported = Boolean(localOnlyMode && connection && !['klyvaron-native', 'comfyui'].includes(connection.id))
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
    if (models.length && !models.includes(model)) setModel(models[0])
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
      try { const data = await api.imageJobs(); if (alive) setJobs(data.jobs ?? []) } catch { /* the next tick retries */ }
    }, 1000)
    return () => { alive = false; clearInterval(id) }
  }, [pending])

  const generate = async (event, promptText) => {
    if (event?.preventDefault) event.preventDefault()
    const text = (promptText ?? prompt).trim()
    if (!connection || !model || !text) return
    if (localOnlyUnsupported) { setError(Error('Local-only mode blocked this remote image provider. Choose native Klyvaron or local ComfyUI, or turn Local-only off to use remote APIs that may bill.')); return }
    if (!connection.firstParty && !remoteConfirmed) { setError(Error('Confirm external provider routing before generating.')); return }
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
        base: {
          size: SIZES.length ? size : undefined,
          model,
          provider: connection.id, authorization: { remoteMediaConfirmed: remoteConfirmed },
          localOnly: localOnlyMode,
          ...(connection.firstParty ? { scene: sceneToHsgScene(scene) } : {}),
          ...(industryMode ? { industryMode: 'manufacturing' } : {}),
        },
      })
      const report = body._referenceReport
      const job = await api.generateImage(body)
      if (report.count > 0) {
        setNotice('Generation queued with ' + report.count + ' document reference(s) attached (' + report.attachedChars + ' characters of extracted context).' + (report.truncated.length ? ' Some references were truncated: ' + report.truncated.join(', ') + '.' : ''))
      }
      setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)])
      setPrompt('')
      setNotice('Generation queued. The image appears here when the provider returns bytes this build can validate.')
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

  return <><Panel title="Online image generation" actions={<Button onClick={onSettings}>Provider Settings</Button>}>
    {!connection
      ? <Banner tone="warn" title="No image provider is configured">
          <p>Add an image-capable connection in Provider Settings (OpenAI Images, Gemini Images, Stability AI, Recraft, Ideogram, FLUX, fal.ai, Replicate, Adobe Firefly or ComfyUI) and test it. A chat connection is not reused as an image provider: a model name in a chat list does not prove image generation.</p>
          <p>No simulated output or local fallback is ever shown here.</p>
        </Banner>
      : null}
    {connection && !models.length
      ? <Banner tone="warn" title="This image connection has no models yet">
          <p>Use <strong>Test connection</strong> in Provider Settings to read the image-model list. A generation without a listed model is refused rather than guessed.</p>
        </Banner>
      : null}
    {localOnlyMode && !connection ? <Banner tone="warn" title="No local image model is available"><p>Local-only mode blocks remote image providers. Install or configure a verified Klyvaron image model or a self-hosted ComfyUI endpoint; no remote request will be sent.</p></Banner> : null}
    {localOnlyUnsupported ? <Banner tone="warn" title="Remote image provider blocked"><p>Local-only mode prevents this request from reaching {connection?.label ?? 'the selected provider'}. Choose local Klyvaron/ComfyUI or explicitly turn Local-only off; remote APIs may bill.</p></Banner> : null}
    {!localOnlyMode && connection && !['klyvaron-native', 'comfyui'].includes(connection.id) ? <Banner tone="warn" title="Remote image provider may bill"><p>Local-only is off. Requests go to {connection.label}; check the provider’s current pricing, retention and terms. Ragam does not guarantee a free tier.</p></Banner> : null}
    {industryMode && connection ? <Banner tone="warn" title="Manufacturing prompt guidance is on"><p>Guidance is appended to image prompts as advisory text. Generated images are illustrative, not evidence of actual equipment, safe operation or approved procedures.</p></Banner> : null}

    {connection && models.length
      ? <div className="stack" style={{ gap: 12 }}>
          {SIZES.length
            ? <Field label="Size" hint="Requested dimensions; the stored artifact records what was actually returned.">
                <select className="select" value={size} onChange={(e) => setSize(e.target.value)} disabled={busy} style={{ width: 200 }}>
                  {SIZES.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </Field>
            : null}
          <Field label="Generation route" hint="Native HSG runs locally. External providers are used only after you select one here; remote APIs may bill.">
            <select className="select" value={connection?.id ?? 'klyvaron-native'} onChange={async (event) => {
              const id = event.target.value
              setSelectedConnectionId(id); setModel(''); setRemoteConfirmed(false)
              try {
                const result = await api.activateProvider(id, 'image')
                await refreshReadiness?.()
                setNotice(id === 'klyvaron-native' ? 'Native Klyvaron HSG selected.' : 'Image provider selection saved for this workspace.')
              } catch (e) { setError(e) }
            }} disabled={busy}>
              <option value="klyvaron-native">Klyvaron Native (default)</option>
              {(provider?.connections ?? []).filter((entry) => entry.modality === 'image' && entry.configured && (!localOnlyMode || entry.id === 'comfyui')).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select>
          </Field>
          {!connection?.firstParty ? <label className="small"><input type="checkbox" checked={remoteConfirmed} onChange={(event) => setRemoteConfirmed(event.target.checked)} /> I confirm prompts and attached context may be sent to this external provider and incur charges.</label> : null}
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
            onAttachFiles={() => { onSettings?.() }}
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
            ? <p className="small">Waiting for the provider… {job.stage ?? job.state}. The image is not shown until its bytes pass validation.</p>
            : null}
          {analysisByJob[job.id]
            ? <p className="small"><strong>Vision analysis ({analysisByJob[job.id].modelId}):</strong> {analysisByJob[job.id].description ?? analysisByJob[job.id].summary}{analysisByJob[job.id].scene ? ` · scene: ${analysisByJob[job.id].scene} (${(Number(analysisByJob[job.id].confidence ?? 0) * 100).toFixed(1)}%) · layout: ${analysisByJob[job.id].layout}` : ''}</p>
            : null}
          {job.state === 'succeeded' && job.artifact && readiness?.capabilities?.imageEditing ? (
            <div className="row" style={{ gap: 8, marginTop: 6 }}>
              <input
                className="input"
                value={editPromptByJob[job.id] ?? ''}
                placeholder="Edit prompt (e.g. cobalt ocean waves)…"
                onChange={(e) => setEditPromptByJob((prev) => ({ ...prev, [job.id]: e.target.value }))}
              />
              <Button disabled={busy || !(editPromptByJob[job.id] ?? '').trim()} onClick={async () => {
                setBusy(true); setError(null)
                try {
                  const editedJob = await api.editImage({
                    model: model.startsWith('klyvaron-') ? model : undefined,
                    sourceJobId: job.id,
                    prompt: editPromptByJob[job.id].trim(),
                    localOnly: localOnlyMode,
                    ...(industryMode ? { industryMode: 'manufacturing' } : {}),
                  })
                  setJobs((current) => [editedJob, ...current])
                } catch (e) { setError(e) } finally { setBusy(false) }
              }}>Edit image</Button>
              <Button disabled={busy} onClick={async () => {
                setBusy(true); setError(null)
                try {
                  const res = await api.understandImage({
                    model: model.startsWith('klyvaron-') ? model : undefined,
                    sourceJobId: job.id,
                    localOnly: localOnlyMode,
                    ...(industryMode ? { industryMode: 'manufacturing' } : {}),
                  })
                  setAnalysisByJob((prev) => ({ ...prev, [job.id]: res }))
                } catch (e) { setError(e) } finally { setBusy(false) }
              }}>Understand image</Button>
            </div>
          ) : null}
          <div className="row">
            {job.artifact ? <a className="button" href={api.imageArtifactUrl(job.id)} download={`image-${job.id.slice(0, 8)}.${job.artifact.format === 'jpeg' ? 'jpg' : job.artifact.format}`}>Download</a> : null}
            {job.artifact ? <CopyButton text={JSON.stringify(job, null, 2)} label="Copy JSON" className="ghost small" /> : null}
            <Button variant="danger" onClick={() => remove(job.id)}>Delete image and record</Button>
          </div>
        </article>)}
      </div>
    ) : (
      <EmptyState title="No image jobs yet">Generate an image to create the first job. A job that fails stays visible with its reason and never becomes a picture.</EmptyState>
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
