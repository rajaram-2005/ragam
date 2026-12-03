import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, CopyButton, EmptyState, ErrorNote, Panel, Progress, Stat, Stats } from '../components/ui.jsx'
import PromptComposer from '../components/PromptComposer.jsx'
import { buildMentionContext } from '../mention-context.js'
import { parsePrompt } from '../mentions.js'
import DocumentsPanel from '../components/DocumentsPanel.jsx'
const Timeline = lazy(() => import('../components/Timeline.jsx').then((m) => ({ default: m.Timeline })))
import { createDefaultTimeline } from '../timeline.js'

// The Video area is a job surface, not a placeholder.
//
// A video is a local HSG render job: the POST returns a record, the area polls it, and
// the bytes are served by the Core after it has checked the container. A failed or cancelled job
// never becomes a <video>; there is no sample clip or Klyvaron renderer fallback.

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'timed_out'])

const bytesOf = (value) => {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}
const seconds = (value) => (Number.isFinite(value) ? `${value.toFixed(1)} s` : 'not measured')
const when = (value) => {
  const time = Number(value)
  return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString() : '—'
}

export default function VideoArea({ readiness, refreshReadiness, industryMode = false }) {
  const [jobs, setJobs] = useState([])
  const [prompt, setPrompt] = useState('')
  const [promptHistory, setPromptHistory] = useState([])
  const [model, setModel] = useState('klyvaron-pro-video')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')

  // Storyboard (Phase 5): an ordered list of shots that compose into a
  // timeline before anything is rendered. The plan is validated by the Core
  // when it is submitted; the preview here is a local convenience only.
  const [shots, setShots] = useState([{ prompt: '', durationMs: 3000 }])
  const [storyboardError, setStoryboardError] = useState(null)
  const [docs, setDocs] = useState([])
  const [editTimeline, setEditTimeline] = useState(createDefaultTimeline)

  // Native HSG is the only Video generation runtime. The readiness record publishes
  // each procedural tier profile; provider connections are not consulted.
  const mediaVideo = readiness?.media?.video
  const connection = mediaVideo?.native
    ? { id: 'klyvaron-native', label: 'Klyvaron HSG', models: mediaVideo.models ?? [] }
    : null
  const models = connection?.models ?? []
  const tier = model.includes('-lite-') ? 'lite' : model.includes('-max-') ? 'max' : 'pro'
  const tierProfile = mediaVideo?.tierProfiles?.[tier] ?? null

  // The @ mention context for this workspace: video models + timeline tools.
  // Referenceable documents become @ mention resources.
  const fileMentions = useMemo(
    () => docs.filter((doc) => doc.text != null && doc.text.trim()).map((doc) => ({ id: doc.id, label: doc.filename, description: doc.label })),
    [docs],
  )
  const mentionContext = useMemo(
    () => buildMentionContext('video', {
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
      try { const data = await api.videoJobs(); if (alive) setJobs(data.jobs ?? []) } catch (e) { if (alive) setError(e) }
    }
    load()
    return () => { alive = false }
  }, [])

  // A video renders for minutes. Poll while any visible job is live, then stop: a finished clip
  // is not re-requested in the background.
  const pending = jobs.some((job) => !TERMINAL.has(job.state))
  useEffect(() => {
    if (!pending) return
    let alive = true
    const id = setInterval(async () => {
      try { const data = await api.videoJobs(); if (alive) setJobs(data.jobs ?? []) } catch { /* the next tick retries */ }
    }, 2000)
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
      // Document-aware generation (section 8): attach referenced documents.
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
      const job = await api.generateVideo(body)
      if (report.count > 0) {
        setNotice('Generation queued with ' + report.count + ' document reference(s) attached (' + report.attachedChars + ' characters of extracted context).' + (report.truncated.length ? ' Some references were truncated: ' + report.truncated.join(', ') + '.' : ''))
      }
      setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)])
      setPrompt('')
      setNotice('Klyvaron is constructing and animating the world. The clip appears after its MP4 artifact passes validation.')
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  const cancel = async (id) => {
    setError(null)
    try {
      await api.cancelVideoJob(id)
      const job = await api.videoJob(id)
      setJobs((current) => current.map((entry) => (entry.id === id ? job : entry)))
      setNotice('Cancellation requested. A running render is cancelled; no partial clip is shown.')
    } catch (e) { setError(e) }
  }

  const remove = async (id) => {
    setError(null)
    try {
      await api.deleteVideoJob(id)
      setJobs((current) => current.filter((job) => job.id !== id))
      setNotice('Video and its job record deleted.')
      await refreshReadiness?.()
    } catch (e) { setError(e) }
  }

  const succeeded = jobs.filter((job) => job.state === 'succeeded')
  const failed = jobs.filter((job) => ['failed', 'cancelled', 'timed_out'].includes(job.state))

  // Local preview of the timeline: the same deterministic composition the
  // Core validates on submit. It never renders anything by itself.
  const timeline = useMemo(() => {
    const valid = shots.filter((shot) => shot.prompt.trim())
    if (!valid.length) return null
    let total = 0
    return valid.map((shot, index) => {
      const offsetMs = total
      total += Number(shot.durationMs) || 0
      return { index, prompt: shot.prompt.trim(), durationMs: Number(shot.durationMs) || 0, offsetMs, endMs: total }
    })
  }, [shots])

  const addShot = () => setShots((current) => [...current, { prompt: '', durationMs: 3000 }])
  const updateShot = (index, key, value) => setShots((current) => current.map((shot, i) => (i === index ? { ...shot, [key]: value } : shot)))
  const removeShot = (index) => setShots((current) => current.filter((_, i) => i !== index))

  const renderStoryboard = async () => {
    setError(null); setNotice(''); setStoryboardError(null)
    const valid = shots.filter((shot) => shot.prompt.trim())
    if (!valid.length) { setStoryboardError(Error('Add at least one shot with a prompt before rendering.')); return }
    if (!connection || !models.includes(model)) { setStoryboardError(Error('A native Klyvaron Video tier is required to render a storyboard.')); return }
    setBusy(true)
    try {
      const board = await api.renderStoryboard({
        shots: valid.map((shot) => ({ prompt: shot.prompt.trim(), durationMs: Number(shot.durationMs) })),
        aspectRatio,
        model,
        localOnly: localOnlyMode,
        ...(industryMode ? { industryMode: 'manufacturing' } : {}),
      })
      setJobs((current) => [board, ...current.filter((entry) => entry.id !== board.id)])
      setNotice('Storyboard render queued. Klyvaron is rendering the timeline into a validated MP4 artifact.')
    } catch (e) { setStoryboardError(e) } finally { setBusy(false) }
  }

  return <div className="stack">
    <Panel title="Storyboard" actions={<Button onClick={addShot}>Add shot</Button>}>
      <p>Compose a clip as an ordered list of shots. The Core validates the plan and builds the timeline when you render; nothing is sent until you do. A storyboard that fails validation is refused, never partially rendered.</p>
      {shots.map((shot, index) => <div className="row" key={index} style={{ gap: 8, marginBottom: 8, alignItems: 'flex-start' }}>
        <Field label={`Shot ${index + 1}`}>
          <input className="input" value={shot.prompt} placeholder="Describe this shot…" onChange={(e) => updateShot(index, 'prompt', e.target.value)} />
        </Field>
        <Field label="Duration (ms)" hint="500–60000">
          <input className="input" type="number" min={500} max={60000} value={shot.durationMs} onChange={(e) => updateShot(index, 'durationMs', Number(e.target.value))} />
        </Field>
        <Button variant="danger" onClick={() => removeShot(index)} disabled={shots.length === 1}>Remove</Button>
      </div>)}
      {timeline ? <div style={{ marginTop: 8 }}>
        <Stats>
          <Stat label="Shots" value={timeline.length} note="in the timeline" />
          <Stat label="Total" value={`${(timeline[timeline.length - 1].endMs / 1000).toFixed(1)} s`} note="composed duration" />
        </Stats>
        <div style={{ marginTop: 8 }}>
          {timeline.map((shot) => <div key={shot.index} className="row between small" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 4 }}>
            <span>{shot.prompt}</span>
            <span className="muted">{(shot.offsetMs / 1000).toFixed(1)}s – {(shot.endMs / 1000).toFixed(1)}s · {shot.durationMs}ms</span>
          </div>)}
        </div>
      </div> : <EmptyState title="No shots yet"><span className="small">Add a shot to build a timeline.</span></EmptyState>}
      {storyboardError ? <ErrorNote error={storyboardError} /> : null}
      {connection && models.length ? <Button variant="primary" busy={busy} onClick={renderStoryboard} disabled={busy || !timeline}>Render storyboard</Button> : null}
    </Panel>

    <Panel title="Timeline" subtitle="Drag the ruler to scrub · drag clips to move them">
      <Suspense fallback={<div className="viewport3d-loading">Loading timeline…</div>}>
        <Timeline timeline={editTimeline} onTimelineChange={setEditTimeline} shots={shots} onError={(message) => setStoryboardError(Error(message))} />
      </Suspense>
    </Panel>

    <Panel title="Klyvaron Video">
    {!connection
      ? <Banner tone="warn" title="Native video engine unavailable">
          <p>The native Klyvaron Video engine is not available in this build. Provider credentials are not required.</p>
          <p>No simulated output or local fallback is ever shown here.</p>
        </Banner>
      : null}
    {industryMode && connection ? <Banner tone="warn" title="Manufacturing prompt guidance is on"><p>Guidance is appended to video prompts as advisory text. Generated clips are illustrative, not evidence of actual equipment, safe operation or approved procedures.</p></Banner> : null}

    {connection && models.length
      ? <div className="stack" style={{ gap: 12 }}>
          {tierProfile ? <p className="small muted">Native {tier} profile: {tierProfile.width}×{tierProfile.height}, {tierProfile.frames} frames at {tierProfile.fps} fps. Output geometry is fixed by the selected engine tier.</p> : null}
          <PromptComposer
            workspace="video"
            context={mentionContext}
            value={prompt}
            onChange={setPrompt}
            onGenerate={(text) => generate(null, text)}
            models={models}
            model={model}
            onModelChange={setModel}
            history={promptHistory}
            placeholder="Describe the shot, motion and camera… use @ to reference a model, timeline or file"
            generateLabel="Generate video"
            busy={busy}
          />
        </div>
      : null}

    {error ? <ErrorNote error={error} /> : null}
    {notice ? <Banner tone="ok" title="Queued"><p>{notice}</p></Banner> : null}

    {jobs.length ? <Stats>
      <Stat label="Videos stored" value={succeeded.length} note="Validated containers only" />
      <Stat label="Failed or cancelled" value={failed.length} note="No substitute output" />
      <Stat label="Jobs shown" value={jobs.length} note="Newest first" />
    </Stats> : null}

    {jobs.length ? (
      <div className="video-jobs">
        {jobs.map((job) => <article className="video-job panel" key={job.id} data-state={job.state}>
          <div className="row between">
            <strong>{job.state === 'succeeded' ? 'Generated video' : `Job ${job.state}`}</strong>
            <small>{when(job.createdAt)}</small>
          </div>
          <p className="small"><strong>Prompt:</strong> {job.params?.prompt}</p>
          {job.params?.industryMode === 'manufacturing' ? <p className="small">Manufacturing prompt guidance applied · illustrative clip only.</p> : null}
          <p className="small">
            {job.params?.provider} · {job.result?.model ?? job.params?.model}
            {job.result?.durationSeconds != null ? ` · ${seconds(job.result.durationSeconds)}` : ''}
            {job.result?.width && job.result?.height ? ` · ${job.result.width}×${job.result.height}` : ''}
            {job.result?.frameCount ? ` · ${job.result.frameCount} frames @ ${job.result.fps} fps` : ''}
            {job.artifact ? ` · ${job.artifact.format?.toUpperCase()} · ${bytesOf(job.artifact.byteLength)} · sha256 ${job.artifact.sha256?.slice(0, 12)}…` : ''}
          </p>
          {job.state === 'succeeded' && job.artifact
            ? <div className="video-player-wrapper">
                <video controls playsInline preload="metadata" src={api.videoArtifactUrl(job.id)}>
                  Your browser cannot play this video. <a href={api.videoArtifactUrl(job.id)}>Download it</a>.
                </video>
              </div>
            : null}
          {job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out'
            ? <Banner tone={job.state === 'cancelled' ? 'warn' : 'bad'} title="No video was produced"><p>{job.error ?? 'The job ended without an artifact.'}</p></Banner>
            : null}
          {!TERMINAL.has(job.state)
            ? <div className="job-progress">
                <div className="job-progress-header">
                  <span className="small">Rendering frames… {job.stage ?? job.state}</span>
                  <span className="small">{job.progress ?? 0}%</span>
                </div>
                <Progress value={(job.progress ?? 0) / 100} />
                <p className="small muted">The clip is not shown until its bytes pass validation.</p>
              </div>
            : null}
          <div className="row">
            {job.artifact ? <a className="button" href={api.videoArtifactUrl(job.id)} download={`video-${job.id.slice(0, 8)}.${job.artifact.format === 'mp4' ? 'mp4' : job.artifact.format}`}>Download</a> : null}
            {job.artifact ? <CopyButton text={JSON.stringify(job, null, 2)} label="Copy JSON" className="ghost small" /> : null}
            {!TERMINAL.has(job.state) ? <Button onClick={() => cancel(job.id)}>Cancel</Button> : null}
            <Button variant="danger" onClick={() => remove(job.id)}>Delete video and record</Button>
          </div>
        </article>)}
      </div>
    ) : (
      <EmptyState title="No video jobs yet">Describe a scene and its motion to create your first clip. Failed jobs remain visible with their reason.</EmptyState>
    )}
  </Panel>
  <DocumentsPanel docs={docs} onDocsChange={setDocs} />
  </div>
}
