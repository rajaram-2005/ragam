// Interactive video timeline (directive §6).
//
// A real editing surface: scene/object/animation/camera/audio/caption
// tracks, clips, a draggable playhead, play/pause, frame navigation, track
// visibility and locking, and zoom. The model lives in ../timeline.js so it
// stays testable; this component owns the interaction.

import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  buildTimeline,
  clipsAtFrame,
  advancePlayhead,
  insertClip,
  toggleLock,
  toggleHidden,
  sortTracks,
  createTrack,
  createClip,
  createKeyframe,
  addCaptionClip,
  addAudioClip,
  addCameraClip,
  addKeyframe as modelAddKeyframe,
  updateKeyframe,
  removeKeyframe,
  valueAtFrame,
  clipEnd,
  TRACK_ORDER,
} from '../timeline.js'

const TRACK_LABELS = {
  scene: 'Scene',
  object: 'Object',
  animation: 'Animation',
  camera: 'Camera',
  audio: 'Audio',
  caption: 'Caption',
}

// Pixels per frame at the default zoom.
const DEFAULT_PX_PER_FRAME = 8
const MIN_PX_PER_FRAME = 2
const MAX_PX_PER_FRAME = 40
const ZOOM_STORAGE_KEY = 'ragam.timeline.zoomPxPerFrame'

// Restore a persisted zoom or fall back to the default; never trust the
// stored value if it is out of the supported range.
function loadZoom() {
  try {
    const raw = typeof localStorage !== 'undefined' && localStorage.getItem(ZOOM_STORAGE_KEY)
    if (raw == null) return DEFAULT_PX_PER_FRAME
    const n = Number(raw)
    if (!Number.isFinite(n)) return DEFAULT_PX_PER_FRAME
    return Math.max(MIN_PX_PER_FRAME, Math.min(MAX_PX_PER_FRAME, n))
  } catch {
    return DEFAULT_PX_PER_FRAME
  }
}

export function Timeline({ timeline, onTimelineChange, shots, onError }) {
  const [playhead, setPlayhead] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [pxPerFrame, setPxPerFrame] = useState(loadZoom)
  const [selectedClipId, setSelectedClipId] = useState(null)
  const [drag, setDrag] = useState(null) // { type, trackId, clipId, startFrame, originStart }
  const rafRef = useRef(0)
  const lastTickRef = useRef(0)

  // Persist the zoom so the timeline keeps the same scale across sessions.
  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(ZOOM_STORAGE_KEY, String(pxPerFrame))
    } catch {
      // Ignore storage failures (private mode, quota) — zoom just won't persist.
    }
  }, [pxPerFrame])

  const totalFrames = timeline.totalFrames
  const tracks = sortTracks(timeline.tracks)

  const commit = useCallback((nextTracks) => {
    onTimelineChange?.(buildTimeline(nextTracks))
  }, [onTimelineChange])

  // Playback loop — advances the playhead at ~30fps while playing.
  useEffect(() => {
    if (!playing) return undefined
    lastTickRef.current = performance.now()
    const tick = (now) => {
      const elapsed = now - lastTickRef.current
      lastTickRef.current = now
      const deltaFrames = elapsed / 33.333
      setPlayhead((prev) => {
        const next = advancePlayhead(prev, deltaFrames, totalFrames)
        if (next >= totalFrames) setPlaying(false)
        return next
      })
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [playing, totalFrames])

  const togglePlay = useCallback(() => {
    if (totalFrames === 0) return
    setPlaying((prev) => !prev)
  }, [totalFrames])

  const stepFrame = useCallback((delta) => {
    setPlayhead((prev) => advancePlayhead(prev, delta, totalFrames))
  }, [totalFrames])

  const zoom = useCallback((factor) => {
    setPxPerFrame((prev) => Math.max(MIN_PX_PER_FRAME, Math.min(MAX_PX_PER_FRAME, Math.round(prev * factor))))
  }, [])

  const trackWidth = Math.max(totalFrames * pxPerFrame + 80, 400)

  // Frame → x pixel.
  const frameToX = useCallback((frame) => frame * pxPerFrame + 40, [pxPerFrame])
  const xToFrame = useCallback((x) => Math.max(0, Math.floor((x - 40) / pxPerFrame)), [pxPerFrame])

  // Clicking the ruler moves the playhead and starts a clip drag.
  const onRulerPointerDown = useCallback((event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const frame = xToFrame(x)
    setPlayhead(Math.min(frame, totalFrames))
    setDrag({ type: 'ruler', startX: x, lastX: x })
  }, [xToFrame, totalFrames])

  const onRulerPointerMove = useCallback((event) => {
    if (drag?.type !== 'ruler') return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const frame = xToFrame(x)
    setPlayhead(Math.min(frame, totalFrames))
  }, [drag, xToFrame, totalFrames])

  // Adding a track.
  const addTrack = useCallback((kind) => {
    commit([...timeline.tracks, createTrack({ kind, name: TRACK_LABELS[kind] ?? kind })])
  }, [commit, timeline.tracks])

  // Adding a shot from the storyboard as a scene clip.
  const addShot = useCallback((shot) => {
    const sceneTrack = timeline.tracks.find((t) => t.kind === 'scene')
    if (!sceneTrack) { onError?.('No scene track to add the shot to.'); return }
    if (sceneTrack.locked) { onError?.('The scene track is locked.'); return }
    const frame = sceneTrack.clips.length ? Math.max(...sceneTrack.clips.map(clipEnd)) : 0
    const clip = createClip({
      kind: 'scene',
      name: (shot.prompt || 'Shot').slice(0, 40),
      startFrame: frame,
      duration: Math.max(1, Math.round((shot.durationMs ?? 3000) / 33.333)),
      payload: { prompt: shot.prompt, durationMs: shot.durationMs ?? 3000 },
    })
    const { track, error } = insertClip(sceneTrack, clip)
    if (error) { onError?.(error); return }
    commit(timeline.tracks.map((t) => (t.id === track.id ? track : t)))
  }, [commit, onError, timeline.tracks])

  // Clip palette: each button drops a typed clip onto its own track.
  const addCaption = useCallback((text) => {
    const { timeline: next, error } = addCaptionClip(timeline, { text })
    if (error) { onError?.(error); return }
    onTimelineChange?.(next)
  }, [onError, onTimelineChange, timeline])

  const addAudio = useCallback((label) => {
    const { timeline: next, error } = addAudioClip(timeline, { label })
    if (error) { onError?.(error); return }
    onTimelineChange?.(next)
  }, [onError, onTimelineChange, timeline])

  const addCamera = useCallback((name) => {
    const { timeline: next, error } = addCameraClip(timeline, { name })
    if (error) { onError?.(error); return }
    onTimelineChange?.(next)
  }, [onError, onTimelineChange, timeline])

  // Keyframe editing for the track that owns the selected clip.
  const selectedTrack = tracks.find((t) => t.clips.some((c) => c.id === selectedClipId)) ?? null

  const addKeyframe = useCallback((frame, value, property = 'value') => {
    if (!selectedTrack) return
    const kf = createKeyframe({ frame, value, property })
    const next = modelAddKeyframe(selectedTrack, kf)
    commit(timeline.tracks.map((t) => (t.id === next.id ? next : t)))
  }, [commit, selectedTrack, timeline.tracks])

  const changeKeyframe = useCallback((kfId, patch) => {
    if (!selectedTrack) return
    const next = updateKeyframe(selectedTrack, kfId, patch)
    commit(timeline.tracks.map((t) => (t.id === next.id ? next : t)))
  }, [commit, selectedTrack, timeline.tracks])

  const deleteKeyframe = useCallback((kfId) => {
    if (!selectedTrack) return
    const next = removeKeyframe(selectedTrack, kfId)
    commit(timeline.tracks.map((t) => (t.id === next.id ? next : t)))
  }, [commit, selectedTrack, timeline.tracks])

  // Dragging a clip to move it.
  const onClipPointerDown = useCallback((event, track, clip) => {
    event.stopPropagation()
    if (track.locked) return
    setSelectedClipId(clip.id)
    const rect = event.currentTarget.getBoundingClientRect()
    setDrag({ type: 'clip', trackId: track.id, clipId: clip.id, originStart: clip.startFrame, offsetX: event.clientX - rect.left })
  }, [])

  const onClipPointerMove = useCallback((event) => {
    if (!drag || drag.type !== 'clip') return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const deltaFrames = Math.round((x - drag.offsetX) / pxPerFrame)
    const newStart = Math.max(0, drag.originStart + deltaFrames)
    const track = timeline.tracks.find((t) => t.id === drag.trackId)
    const clip = track?.clips.find((c) => c.id === drag.clipId)
    if (!track || !clip) return
    const { clip: moved, error } = (() => {
      const moved = { ...clip, startFrame: newStart }
      const conflict = track.clips.find((c) => c.id !== clip.id && { startFrame: moved.startFrame, duration: moved.duration } && (c.startFrame < moved.startFrame + moved.duration && moved.startFrame < clipEnd(c)))
      return { clip: moved, error: conflict ? 'would overlap another clip' : null }
    })()
    if (error) { onError?.(error); return }
    commit(timeline.tracks.map((t) => (t.id === track.id ? { ...t, clips: t.clips.map((c) => (c.id === clip.id ? moved : c)) } : t)))
  }, [drag, pxPerFrame, commit, onError, timeline.tracks])

  const endDrag = useCallback(() => setDrag(null), [])

  // The active clips at the playhead, for the preview readout.
  const active = clipsAtFrame(tracks, Math.min(playhead, totalFrames))

  return (
    <div className="timeline">
      <div className="timeline-controls">
        <button type="button" className="btn primary" onClick={togglePlay} disabled={totalFrames === 0}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" className="btn" onClick={() => stepFrame(-1)} disabled={playhead <= 0}>⏮</button>
        <button type="button" className="btn" onClick={() => stepFrame(1)} disabled={playhead >= totalFrames}>⏭</button>
        <button type="button" className="btn" onClick={() => setPlayhead(0)} disabled={totalFrames === 0}>Start</button>
        <div className="timeline-zoom" role="group" aria-label="Timeline zoom">
          <button type="button" className="btn" onClick={() => zoom(0.7)}>–</button>
          <span className="timeline-zoom-value">{pxPerFrame} px/frame</span>
          <button type="button" className="btn" onClick={() => zoom(1.4)}>+</button>
        </div>
        <div className="timeline-add" role="group" aria-label="Add track">
          {TRACK_ORDER.map((kind) => (
            <button key={kind} type="button" className="btn small" onClick={() => addTrack(kind)} title={`Add ${TRACK_LABELS[kind]} track`}>
              + {TRACK_LABELS[kind]}
            </button>
          ))}
        </div>
        <div className="timeline-palette" role="group" aria-label="Add clip">
          <button type="button" className="btn small" onClick={() => addCaption('New caption')} title="Add a caption clip">+ Caption</button>
          <button type="button" className="btn small" onClick={() => addAudio('Audio')} title="Add an audio clip">+ Audio</button>
          <button type="button" className="btn small" onClick={() => addCamera('Camera move')} title="Add a camera clip">+ Camera</button>
        </div>
        <span className="timeline-playhead-readout">frame {Math.min(playhead, totalFrames)} / {totalFrames}</span>
      </div>

      <div className="timeline-body">
        <div className="timeline-ruler"
          onPointerDown={onRulerPointerDown}
          onPointerMove={onRulerPointerMove}
          onPointerUp={endDrag}
          onPointerLeave={endDrag}
        >
          <div className="timeline-ruler-inner" style={{ width: trackWidth }}>
            {Array.from({ length: Math.ceil((totalFrames + 1) / 10) }, (_, i) => {
              const frame = i * 10
              return <div key={frame} className="timeline-tick" style={{ left: frameToX(frame) }}><span>{frame}</span></div>
            })}
          </div>
        </div>

        <div className="timeline-tracks">
          {tracks.map((track) => (
            <div className="timeline-track-row" key={track.id}>
              <div className="timeline-track-header">
                <button type="button" className="timeline-track-toggle" aria-pressed={track.hidden} title={track.hidden ? 'Show track' : 'Hide track'} onClick={() => commit(timeline.tracks.map((t) => (t.id === track.id ? toggleHidden(t) : t)))}>
                  {track.hidden ? '○' : '◉'}
                </button>
                <button type="button" className="timeline-track-toggle" aria-pressed={track.locked} title={track.locked ? 'Unlock track' : 'Lock track'} onClick={() => commit(timeline.tracks.map((t) => (t.id === track.id ? toggleLock(t) : t)))}>
                  {track.locked ? '🔒' : '🔓'}
                </button>
                <span className="timeline-track-name">{track.name}</span>
              </div>
              <div className="timeline-track-lane" style={{ width: trackWidth }} onPointerUp={endDrag}>
                {track.clips.map((clip) => (
                  <div
                    key={clip.id}
                    className={`timeline-clip timeline-clip-${clip.kind} ${selectedClipId === clip.id ? 'is-selected' : ''}`}
                    style={{ left: frameToX(clip.startFrame), width: clip.duration * pxPerFrame }}
                    onPointerDown={(event) => onClipPointerDown(event, track, clip)}
                    title={`${clip.name} · ${clip.duration} frames`}
                  >
                    {clip.name}
                  </div>
                ))}
                <div className="timeline-playhead" style={{ left: frameToX(Math.min(playhead, totalFrames)) }} />
              </div>
            </div>
          ))}
          {totalFrames === 0 ? <div className="timeline-empty">Add a shot or a track to build the timeline.</div> : null}
        </div>
      </div>

      <div className="timeline-active">
        {active.length === 0
          ? <span className="timeline-active-empty">Nothing at the playhead.</span>
          : active.map(({ track, clip }) => (
            <span key={clip.id} className="timeline-active-chip">{track.name}: {clip.name}</span>
          ))}
        {shots?.map((shot, index) => (
          <button key={index} type="button" className="btn small" onClick={() => addShot(shot)} disabled={!shot.prompt?.trim()}>
            + Add shot {index + 1}
          </button>
        ))}
      </div>

      {selectedTrack ? (
        <div className="timeline-keyframes" aria-label="Keyframes">
          <div className="timeline-keyframes-head">
            <span>Keyframes · {selectedTrack.name}</span>
            <button type="button" className="btn small" onClick={() => addKeyframe(Math.min(playhead, totalFrames), 1, 'value')}>+ Add keyframe</button>
          </div>
          {selectedTrack.keyframes.length === 0
            ? <span className="timeline-keyframes-empty">No keyframes yet.</span>
            : (
              <ul className="timeline-keyframes-list" role="list">
                {selectedTrack.keyframes.map((kf) => (
                  <li key={kf.id} className="timeline-keyframe">
                    <label>frame <input type="number" className="timeline-keyframe-frame" value={kf.frame} onChange={(e) => changeKeyframe(kf.id, { frame: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></label>
                    <label>value <input type="number" className="timeline-keyframe-value" value={kf.value} step="0.1" onChange={(e) => changeKeyframe(kf.id, { value: Number(e.target.value) })} /></label>
                    <button type="button" className="btn small ghost" onClick={() => deleteKeyframe(kf.id)}>Remove</button>
                  </li>
                ))}
              </ul>
            )}
          <span className="timeline-keyframe-interp">interpolated at playhead: {valueAtFrame(selectedTrack, 'value', Math.min(playhead, totalFrames)) ?? '—'}</span>
        </div>
      ) : null}
    </div>
  )
}
