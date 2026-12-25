import StudioInput from '../components/StudioInput.jsx'
import { StudioHeader, StudioStage, KlyvaronProfiles, StudioProviders } from '../components/StudioWorkspace.jsx'
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.js'
import { Banner, Button, CollapsedText, CopyButton, EmptyState, ErrorNote, Field, Panel, SegmentedControl, Stat, Stats, Note } from '../components/ui.jsx'
import PromptComposer from '../components/PromptComposer.jsx'
import { buildMentionContext } from '../mention-context.js'
import { parsePrompt } from '../mentions.js'
import DocumentsPanel from '../components/DocumentsPanel.jsx'
const Timeline = lazy(() => import('../components/Timeline.jsx').then((m) => ({ default: m.Timeline })))
import { createDefaultTimeline } from '../timeline.js'

// The Video area is a job surface, not a placeholder.
//
// A video is a long-running provider operation: the POST returns a record, the area polls it, and
// the bytes are served by the Core after it has checked the container. A failed or cancelled job
// never becomes a <video>; there is no sample clip and no simulated output.

const ASPECT_RATIOS = ['16:9', '9:16']
const RESOLUTIONS = ['720p', '1080p']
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
const seconds = (value) => (Number.isFinite(value) ? `${value.toFixed(1)} s` : 'not measured')
const when = (value) => {
  const time = Number(value)
  return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString() : '—'
}

export default function VideoArea({ provider, readiness, refreshReadiness, onSettings, industryMode = false }) {
  const [jobs, setJobs] = useState([])
  const [prompt, setPrompt] = useState('')
  const [promptHistory, setPromptHistory] = useState([])
  const [aspectRatio, setAspectRatio] = useState(ASPECT_RATIOS[0])
  const [resolution, setResolution] = useState(RESOLUTIONS[0])
  const [remoteApproval, setRemoteApproval] = useState(null)
  const submitting = useRef(false)
  const [model, setModel] = useState('')
  const [selectedConnectionId, setSelectedConnectionId] = useState(readiness?.media?.video?.connectionId ?? 'klyvaron-native')
  const routeInitialized = useRef(Boolean(readiness?.media?.video))
  useEffect(() => {
    if (routeInitialized.current || !readiness?.media?.video) return
    routeInitialized.current = true
    setSelectedConnectionId(readiness.media.video.connectionId ?? 'klyvaron-native')
  }, [readiness?.media?.video])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')
  const [jobFilter, setJobFilter] = useState('all')
  const [confirmClear, setConfirmClear] = useState(false)

  // Storyboard (Phase 5): an ordered list of shots that compose into a
  // timeline before anything is rendered. The plan is validated by the Core
  // when it is submitted; the preview here is a local convenience only.
  const [shots, setShots] = useState([{ prompt: '', durationMs: 3000 }])
  const [storyboardError, setStoryboardError] = useState(null)
  const [docs, setDocs] = useState([])
  const [editTimeline, setEditTimeline] = useState(createDefaultTimeline)

  // Same rule as the Image area: the server names the connection a request will use and the
  // controls that wire documents. An empty list means the adapter has no such input, so the
  // field is not rendered and no guessed value is sent.

  const inputSection = useRef(null)
  const nativeModels = readiness?.klyvaron?.modelIdentities?.video ?? (readiness?.media?.video?.connectionId === 'klyvaron-native' ? readiness.media.video.models ?? [] : [])
  const chooseNativeProfile = async id => {
    if (submitting.current || busy || !nativeModels.includes(id)) return
    submitting.current = true
    setBusy(true); setRemoteConfirmed(false); setError(null)
    try {
      await api.activateProvider('klyvaron-native', 'video')
      setSelectedConnectionId('klyvaron-native'); setModel(id)
      await refreshReadiness?.()
      setNotice(`Selected ${id}. Review the prompt before generating; no render started.`)
    } catch (error) { setError(error) } finally { submitting.current = false; setBusy(false) }
  }

  const connection = useMemo(() => {
    const mediaVideo = readiness?.media?.video
    const candidates = (provider?.connections ?? []).filter((entry) => entry.modality === 'video' && entry.configured)
    const nativeModels = readiness?.klyvaron?.modelIdentities?.video ?? (mediaVideo?.connectionId === 'klyvaron-native' ? mediaVideo.models : [])
    const native = nativeModels?.length ? {
      id: 'klyvaron-native', label: 'Klyvaron Native (procedural HSG MP4)', firstParty: true,
      configured: true, models: nativeModels, aspectRatios: mediaVideo?.connectionId === 'klyvaron-native' ? (mediaVideo.aspectRatios ?? []) : [],
      resolutions: mediaVideo?.connectionId === 'klyvaron-native' ? (mediaVideo.resolutions ?? []) : [],
    } : null
    if (selectedConnectionId === 'klyvaron-native') return native
    if (selectedConnectionId) return candidates.find((entry) => entry.id === selectedConnectionId) ?? null
    if (mediaVideo?.connectionId === 'klyvaron-native') return native
    return candidates.find((entry) => entry.id === mediaVideo?.connectionId)
      ?? null
  }, [provider, readiness, selectedConnectionId])
  const review = useMemo(() => ({}), [selectedConnectionId, provider?.revision, model, prompt, docs, shots, editTimeline, aspectRatio, resolution, industryMode])
  const remoteConfirmed = remoteApproval === review
  const setRemoteConfirmed = value => setRemoteApproval(value ? review : null)
  useEffect(() => { setRemoteApproval(null) }, [review])
  const models = connection?.models ?? []
  const aspectOptions = connection?.aspectRatios ?? []
  const resolutionOptions = connection?.resolutions ?? []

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
    if (model && !models.includes(model)) setModel('')
    if (!models.length && model) setModel('')
  }, [models, model])

  useEffect(() => {
    if (aspectOptions.length && !aspectOptions.includes(aspectRatio)) setAspectRatio(aspectOptions[0])
  }, [aspectOptions, aspectRatio])

  useEffect(() => {
    if (resolutionOptions.length && !resolutionOptions.includes(resolution)) setResolution(resolutionOptions[0])
  }, [resolutionOptions, resolution])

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
      try { const data = await api.videoJobs(); if (alive) setJobs(data.jobs ?? []) } catch { if (alive) setNotice('Job status could not be refreshed. Only status reads retry; no generation is resubmitted.') }
    }, 2000)
    return () => { alive = false; clearInterval(id) }
  }, [pending])

  const buildVideoBody = async (promptText, { model: useModel = model, aspectRatio: useAspect = aspectRatio, resolution: useResolution = resolution, industryMode: useIndustry = industryMode } = {}) => {
    // Document-aware generation (section 8): attach referenced documents.
    const segments = parsePrompt(promptText)
    const { referencedDocumentIds, buildGenerationRequest } = await import('../document-generation.js')
    const refIds = referencedDocumentIds(segments, docs)
    return buildGenerationRequest({
      prompt: promptText,
      docs,
      referencedIds: refIds,
      base: { aspectRatio: useAspect, resolution: useResolution, model: useModel, provider: connection.id, authorization: { remoteMediaConfirmed: remoteConfirmed, providerRevision: provider?.revision }, ...(useIndustry ? { industryMode: 'manufacturing' } : {}) },
    })
  }
  const submitVideo = async (body) => {
    const report = body._referenceReport
    const job = await api.generateVideo(body)
    setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)])
    setPrompt('')
    setNotice((report?.count ? `Attached ${report.count} document(s), ${report.attachedChars} characters. ` : '') + 'Generation queued. A provider renders this for minutes; the clip appears here only when its bytes pass validation.')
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
      const body = await buildVideoBody(text, { model, aspectRatio, resolution, industryMode })
      await submitVideo(body)
    } catch (e) { setError(e) } finally { submitting.current = false; setRemoteConfirmed(false); setBusy(false) }
  }

  // Reuse a finished job's prompt in the composer (mirrors Chat "Revise"): loaded for
  // review, nothing resent, and remote routing consent is cleared.
  const reusePrompt = (job) => {
    const text = (job.params?.prompt ?? '').trim()
    if (!text) return
    setPrompt(text)
    if (models.includes(job.params?.model ?? '')) setModel(job.params.model)
    if (aspectOptions.includes(job.params?.aspectRatio ?? '')) setAspectRatio(job.params.aspectRatio)
    if (resolutionOptions.includes(job.params?.resolution ?? '')) setResolution(job.params.resolution)
    setRemoteConfirmed(false)
    setNotice('Loaded this job’s prompt into the composer. Review and generate when ready.')
  }
  // Re-run a job with the same provenance. Native/local routes re-queue immediately; external
  // routes only fill the composer and require the user to confirm routing and generate.
  const regenerate = async (job) => {
    const jobPrompt = (job.params?.prompt ?? '').trim()
    if (!jobPrompt || !connection || !models.length || submitting.current || busy) return
    const jobModel = job.params?.model ?? ''
    const jobAspect = job.params?.aspectRatio ?? ''
    const jobResolution = job.params?.resolution ?? ''
    const jobIndustry = job.params?.industryMode === 'manufacturing'
    setPrompt(jobPrompt)
    if (models.includes(jobModel)) setModel(jobModel)
    if (aspectOptions.includes(jobAspect)) setAspectRatio(jobAspect)
    if (resolutionOptions.includes(jobResolution)) setResolution(jobResolution)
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
      const body = await buildVideoBody(jobPrompt, { model: jobModel, aspectRatio: aspectOptions.includes(jobAspect) ? jobAspect : aspectRatio, resolution: resolutionOptions.includes(jobResolution) ? jobResolution : resolution, industryMode: jobIndustry })
      await submitVideo(body)
    } catch (e) { setError(e) } finally { submitting.current = false; setRemoteConfirmed(false); setBusy(false) }
  }

  const cancel = async (id) => {
    setError(null)
    try {
      await api.cancelVideoJob(id)
      const job = await api.videoJob(id)
      setJobs((current) => current.map((entry) => (entry.id === id ? job : entry)))
      setNotice('Cancellation requested. No partial clip is shown. Provider processing or billing may already have occurred; cancellation is not a refund guarantee.')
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

  // A filtered view for bulk cleanup and JSON export.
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
      try { await api.deleteVideoJob(job.id); removed += 1 } catch (e) { setError(e) }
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

  const syncTimelineFromShots = (nextShots = shots) => {
    const valid = nextShots.filter((shot) => shot.prompt.trim())
    let next = createDefaultTimeline()
    let error = null
    for (const shot of valid) {
      const result = addShotToTimeline(next, { prompt: shot.prompt.trim(), durationMs: Number(shot.durationMs) })
      if (result.error) { error = result.error; break }
      next = result.timeline
    }
    if (error) { setStoryboardError(Error(error)); return }
    setEditTimeline(next)
    setStoryboardError(null)
  }

  const renderStoryboard = async () => {
    if (submitting.current || busy) return
    setError(null); setNotice(''); setStoryboardError(null)
    const valid = shots.filter((shot) => shot.prompt.trim())
    if (!valid.length) { setStoryboardError(Error('Add at least one shot with a prompt before rendering.')); return }
    if (!connection || !models.includes(model)) { setStoryboardError(Error('A video provider and model are required to render a storyboard.')); return }
    if (!connection.firstParty && !remoteConfirmed) { setStoryboardError(Error('Confirm external provider routing before sending this request.')); return }
    submitting.current = true
    setBusy(true)
    try {
      const { referencedDocumentIds, buildGenerationRequest } = await import('../document-generation.js')
      const segments = valid.flatMap((shot) => parsePrompt(shot.prompt))
      const refIds = referencedDocumentIds(segments, docs)
      const referenceRequest = buildGenerationRequest({
        prompt: valid.map((shot) => shot.prompt.trim()).join(String.fromCharCode(10)),
        docs,
        referencedIds: refIds,
        base: {
          timeline: editTimeline,
          fps: 30,
          provider: connection.id,
          model,
          ...(!connection.firstParty ? { authorization: { remoteMediaConfirmed: remoteConfirmed, providerRevision: provider?.revision }, aspectRatio, resolution } : {}),
          ...(industryMode ? { industryMode: 'manufacturing' } : {}),
        },
      })
      const board = await api.renderStoryboard({
        ...referenceRequest,
        shots: valid.map((shot) => ({ prompt: shot.prompt.trim(), durationMs: Number(shot.durationMs) })),
      })
      setJobs((current) => [board, ...current.filter((entry) => entry.id !== board.id)])
      const report = referenceRequest._referenceReport
      const attached = report.count ? ` Attached ${report.count} referenced document(s) (${report.attachedChars} characters).` : ''
      const skipped = report.skipped?.length ? ` Not attached: ${report.skipped.map((item) => item.filename).join(', ')}.` : ''
      setNotice(`Storyboard render queued with the editable scene timeline submitted.${attached}${skipped}`)
    } catch (e) { setStoryboardError(e) } finally { submitting.current = false; setRemoteConfirmed(false); setBusy(false) }
  }

  return <div className="studio-workspace"><StudioHeader kind="video" jobs={jobs} /><div className="studio-layout"><div className="studio-main"><StudioStage kind="video" jobs={jobs} /><KlyvaronProfiles kind="video" models={nativeModels} selected={connection?.firstParty ? model : null} onChoose={chooseNativeProfile} busy={busy} />
    <Panel title="Generation direction" actions={<Button onClick={() => onSettings?.()}>Provider Settings</Button>}>
          <Field label="Generation route" hint="Native HSG runs locally. External providers are used only after you select one here; remote APIs may bill.">
            <select className="select" aria-label="Video generation route" value={selectedConnectionId} onChange={async (event) => {
              const id = event.target.value
              if (submitting.current || busy) return
              submitting.current = true
              setBusy(true); setRemoteConfirmed(false)
              try {
                await api.activateProvider(id, 'video')
                setSelectedConnectionId(id); setModel('')
                await refreshReadiness?.()
                setNotice(id === 'klyvaron-native' ? 'Native Klyvaron HSG selected.' : 'Video provider selection saved for this workspace.')
              } catch (e) { setError(e) } finally { submitting.current = false; setBusy(false) }
            }} disabled={busy}>
              {!connection && selectedConnectionId !== 'klyvaron-native' ? <option value={selectedConnectionId}>Selected route unavailable — choose explicitly</option> : null}
              <option value="klyvaron-native">Klyvaron Native (default)</option>
              {(provider?.connections ?? []).filter((entry) => entry.modality === 'video' && entry.configured).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select>
          </Field>
    {!connection
      ? <Banner tone="warn" title="No video provider is configured">
          <p>Add a video connection in Provider Settings and test it.</p>
          <Note terse="No simulated output, no local fallback." label="Details" detail="Add a video-capable connection in Provider Settings (Google Veo, Runway, Luma, fal.ai video or Replicate video) and test it. A chat or image connection is not reused for video: a model name in another list does not prove video generation. No simulated output or local fallback is ever shown here." />
        </Banner>
      : null}
    {connection && !models.length
      ? <Banner tone="warn" title="This video connection has no models yet">
          <p className="small"><strong>Test connection</strong> lists the models. No listed model, no generation.</p>
        </Banner>
      : null}
    {connection && connection.id !== 'klyvaron-native' ? <Banner tone="warn" title="Remote video provider may bill"><Note terse={`Goes to ${connection.label} — may bill.`} label="Details" detail={`Requests go to ${connection.label}; check the provider’s current pricing, retention and terms. Ragam does not guarantee a free tier.`} /></Banner> : null}
    {industryMode && connection ? <Banner tone="warn" title="Manufacturing prompt guidance is on"><Note terse="Illustrative only, not evidence." label="Details" detail="Guidance is appended to video prompts as advisory text. Generated clips are illustrative, not evidence of actual equipment, safe operation or approved procedures." /></Banner> : null}

    {connection && models.length
      ? <div className="stack" style={{ gap: 12 }}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {aspectOptions.length
              ? <Field label="Aspect ratio" hint="What the provider is asked for; the artifact records what arrived.">
                  <select className="select" value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value)} disabled={busy} style={{ width: 150 }}>
                    {aspectOptions.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </Field>
              : null}
            {resolutionOptions.length
              ? <Field label="Resolution" hint="The resolutions this adapter documents for the selected provider.">
                  <select className="select" value={resolution} onChange={(e) => setResolution(e.target.value)} disabled={busy} style={{ width: 150 }}>
                    {resolutionOptions.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </Field>
              : null}
          </div>

          {!connection?.firstParty ? <label className="small"><input type="checkbox" checked={remoteConfirmed} onChange={(event) => setRemoteConfirmed(event.target.checked)} /> I approve one video or storyboard request to {connection.label}, exact model {model || 'not selected'}, with the displayed shots, timeline and referenced context. Costs are unknown; provider charges and retention may apply.</label> : null}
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
            onAttachFiles={() => { inputSection.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); inputSection.current?.querySelector('input[type=file]')?.click() }}
          />
        </div>
      : null}

    {error ? <ErrorNote error={error} /> : null}
    {notice ? <Banner tone="ok" title="Queued"><p>{notice}</p></Banner> : null}

    {jobs.length ? <Stats>
      <Stat label="Videos stored" value={succeeded.length} note="Validated containers only" />
      <Stat label="Failed or cancelled" value={failed.length} note="No substitute output" />
      <Stat label="Jobs shown" value={filteredJobs.length} note="After the current filter" />
    </Stats> : null}

    <div className="studio-jobs-toolbar">
      <SegmentedControl label="Filter" options={JOB_FILTER_OPTIONS} value={jobFilter} onChange={setJobFilter} />
      <CopyButton text={filteredJobs.map((job) => JSON.stringify({ id: job.id, state: job.state, params: job.params, result: job.result, artifact: job.artifact, createdAt: job.createdAt })).join('\n')} label="Copy all metadata" className="ghost small" />
      <Button variant={confirmClear ? 'danger' : 'default'} disabled={!terminalJobs.length} onClick={clearFinished}>{confirmClear ? `Confirm delete ${terminalJobs.length}` : 'Delete finished'}</Button>
    </div>

    {jobs.length === 0 ? (
      <EmptyState title="No video jobs yet">Generate a clip to create the first job. A job that fails stays visible with its reason and never becomes a video element.</EmptyState>
    ) : filteredJobs.length === 0 ? (
      <EmptyState title="No jobs match this filter">Clear the filter to see all video jobs.</EmptyState>
    ) : (
      <div className="video-jobs">
        {filteredJobs.map((job) => <article className="video-job panel" key={job.id} data-state={job.state}>
          <div className="row between">
            <strong>{job.state === 'succeeded' ? 'Generated video' : `Job ${job.state}`}</strong>
            <small>{when(job.createdAt)}</small>
          </div>
          <p className="small"><strong>Prompt:</strong> <CollapsedText value={job.params?.prompt} limit={300} /></p>
          {job.params?.industryMode === 'manufacturing' ? <p className="small">Manufacturing prompt guidance applied · illustrative clip only.</p> : null}
          <p className="small">
            {job.params?.provider} · {job.result?.model ?? job.params?.model}
            {job.result?.durationSeconds != null ? ` · ${seconds(job.result.durationSeconds)}` : ''}
            {job.result?.aspectRatio ? ` · ${job.result.aspectRatio}` : ''}
            {job.result?.resolution ? ` · ${job.result.resolution}` : ''}
            {job.artifact ? ` · ${job.artifact.format?.toUpperCase()} · ${bytesOf(job.artifact.byteLength)} · sha256 ${job.artifact.sha256?.slice(0, 12)}…` : ''}
          </p>
          {job.state === 'succeeded' && job.artifact
            ? <div className="video-player-wrapper">
                {job.params?.provider === 'klyvaron-native' ? <p className="small">Select the stored result above to play or scrub.</p> : <video controls playsInline preload="metadata" src={api.videoArtifactUrl(job.id)}>
                  Your browser cannot play this video. <a href={api.videoArtifactUrl(job.id)}>Download it</a>.
                </video>}
              </div>
            : null}
          {job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out'
            ? <Banner tone={job.state === 'cancelled' ? 'warn' : 'bad'} title="No video was produced"><p>{job.error ?? 'The job ended without an artifact.'}</p></Banner>
            : null}
          {!TERMINAL.has(job.state)
            ? <div className="job-progress">
                <div className="job-progress-header">
                  <span className="small">Provider rendering… {job.stage ?? job.state}</span>
                  <span className="small">{job.progress ?? 0}%</span>
                </div>
                <Progress value={(job.progress ?? 0) / 100} />
                <p className="small muted">The clip is not shown until its bytes pass validation.</p>
              </div>
            : null}
          <div className="row">
            {job.artifact ? <a className="button" href={api.videoArtifactUrl(job.id)} download={`video-${job.id.slice(0, 8)}.${job.artifact.format === 'mp4' ? 'mp4' : job.artifact.format}`}>Download</a> : null}
            {job.artifact ? <CopyButton text={JSON.stringify(job, null, 2)} label="Copy JSON" className="ghost small" /> : null}
            <CopyButton text={job.params?.prompt ?? ''} label="Copy prompt" className="ghost small" />
            <Button type="button" className="ghost small" onClick={() => reusePrompt(job)}>Reuse prompt</Button>
            <Button type="button" className="ghost small" onClick={() => regenerate(job)}>Regenerate</Button>
            {!TERMINAL.has(job.state) ? <Button onClick={() => cancel(job.id)}>Cancel</Button> : null}
            <Button variant="danger" onClick={() => remove(job.id)}>Delete video and record</Button>
          </div>
        </article>)}
      </div>
    )}
  </Panel>
  <DocumentsPanel docs={docs} onDocsChange={setDocs} />
    <Panel title="Storyboard" actions={<><Button onClick={addShot}>Add shot</Button><Button onClick={() => syncTimelineFromShots()}>Sync shots to timeline</Button></>}>
      <Note terse="Validated locally. Nothing sent until you render." label="Details" detail="Compose a clip as an ordered list of shots. The Core validates the plan and builds the timeline when you render; nothing is sent until you do. A storyboard that fails validation is refused, never partially rendered." />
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

  </div><aside className="studio-sidebar" ref={inputSection}><StudioInput kind="video" generationBusy={busy} onAnalysisComplete={refreshReadiness} provider={provider} onSettings={onSettings} onApply={text => { setPrompt(text); setRemoteConfirmed(false) }} /><StudioProviders kind="video" provider={provider} onSettings={onSettings} /></aside></div></div>
}
