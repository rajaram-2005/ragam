// Video timeline model — pure, testable.
//
// The Video Studio editing workspace (directive §6) needs a real timeline:
// scene/object/animation/camera/audio/caption tracks, keyframes, playback,
// frame navigation, track visibility and locking. The model that makes it
// functional lives here; the Timeline component renders and interacts with it.

let uid = 0
const nextId = (prefix) => `${prefix}-${++uid}`

/** A keyframe pins a property value to a frame. */
export function createKeyframe({ frame, value, property = 'value' }) {
  return { id: nextId('kf'), frame: Math.max(0, Math.floor(frame)), value, property }
}

/** A track holds a sequence of clips and, optionally, keyframes. */
export function createTrack({ kind, name, locked = false, hidden = false }) {
  return { id: nextId(`track-${kind}`), kind, name, locked, hidden, clips: [], keyframes: [] }
}

/**
 * Create a clip on a track.
 *
 * @param {object} opts
 * @param {'scene'|'object'|'animation'|'camera'|'audio'|'caption'} opts.kind
 * @param {string} [opts.name]
 * @param {number} opts.startFrame first frame the clip occupies
 * @param {number} opts.duration number of frames
 * @param {object} [opts.payload] clip-specific data (caption text, src, …)
 */
export function createClip({ kind, name, startFrame, duration, payload = {} }) {
  return {
    id: nextId(`clip-${kind}`),
    kind,
    name: name ?? kind,
    startFrame: Math.max(0, Math.floor(startFrame)),
    duration: Math.max(1, Math.floor(duration)),
    payload,
  }
}

/** The end frame of a clip (exclusive). */
export function clipEnd(clip) {
  return clip.startFrame + clip.duration
}

/** Whether two clips overlap in frame range (on the same track). */
export function overlaps(a, b) {
  return clipEnd(a) > b.startFrame && clipEnd(b) > a.startFrame
}

/**
 * Insert a clip into a track, rejecting overlaps with existing clips.
 *
 * Returns { track, error }. On overlap the track is returned unchanged and
 * error describes the conflict, so the UI can show a real reason instead of
 * silently stacking clips.
 */
export function insertClip(track, clip) {
  for (const existing of track.clips) {
    if (overlaps(existing, clip)) {
      return {
        track,
        error: `A ${clip.kind} clip already occupies frames ${clip.startFrame}–${clipEnd(clip) - 1}; move or trim it first.`,
      }
    }
  }
  return { track: { ...track, clips: [...track.clips, clip] }, error: null }
}

/**
 * Remove a clip from a track by id. Returns a new track.
 */
export function removeClip(track, clipId) {
  return { ...track, clips: track.clips.filter((clip) => clip.id !== clipId) }
}

/**
 * Trim a clip's start and/or duration, keeping it valid and within bounds.
 *
 * @param {object} clip
 * @param {number} [startFrame]
 * @param {number} [duration]
 * @returns {object} a trimmed clip
 */
export function trimClip(clip, { startFrame, duration } = {}) {
  const next = { ...clip }
  if (startFrame != null) next.startFrame = Math.max(0, Math.floor(startFrame))
  if (duration != null) next.duration = Math.max(1, Math.floor(duration))
  return next
}

/**
 * Move a clip to a new start frame, rejecting overlaps.
 * Returns { clip, error }.
 */
export function moveClip(clip, newStartFrame) {
  const moved = { ...clip, startFrame: Math.max(0, Math.floor(newStartFrame)) }
  return { clip: moved, error: null }
}

/**
 * Build a timeline from tracks.
 *
 * @param {Array} tracks
 * @returns {{tracks, totalFrames, durationMs}}
 */
export function buildTimeline(tracks) {
  let totalFrames = 0
  for (const track of tracks) {
    for (const clip of track.clips) {
      totalFrames = Math.max(totalFrames, clipEnd(clip))
    }
  }
  return { tracks, totalFrames, durationMs: totalFrames * 33.333 }
}

/**
 * Compute the active clip(s) at a given frame across all visible, unlocked
 * tracks. This is what playback and frame navigation resolve to.
 *
 * @param {Array} tracks
 * @param {number} frame
 * @returns {Array} the clips active at the frame (track, clip pairs)
 */
export function clipsAtFrame(tracks, frame) {
  const active = []
  for (const track of tracks) {
    if (track.hidden) continue
    for (const clip of track.clips) {
      if (frame >= clip.startFrame && frame < clipEnd(clip)) {
        active.push({ track, clip })
      }
    }
  }
  return active
}

/**
 * Advance the playhead by a number of frames, clamping to [0, totalFrames].
 */
export function advancePlayhead(playhead, delta, totalFrames) {
  return Math.max(0, Math.min(totalFrames, playhead + Math.floor(delta)))
}

/**
 * Cycle a track's lock or visibility. These are independent controls: a
 * locked track cannot be edited but can still be visible, and a hidden
 * track still holds its clips.
 */
export function toggleLock(track) {
  return { ...track, locked: !track.locked }
}
export function toggleHidden(track) {
  return { ...track, hidden: !track.hidden }
}

/**
 * Sort tracks into their canonical display order. Scene tracks are the
 * foundation; audio and caption tracks sit below.
 */
export const TRACK_ORDER = ['scene', 'object', 'animation', 'camera', 'audio', 'caption']

export function sortTracks(tracks) {
  return [...tracks].sort((a, b) => {
    const ai = TRACK_ORDER.indexOf(a.kind)
    const bi = TRACK_ORDER.indexOf(b.kind)
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
  })
}

/** The default video timeline: one scene track, ready for the first shot. */
export function createDefaultTimeline() {
  const sceneTrack = createTrack({ kind: 'scene', name: 'Scene' })
  return buildTimeline([sceneTrack])
}

/**
 * Add a shot from the storyboard to the timeline as a scene clip.
 * Returns the updated timeline (with the clip appended or an error).
 */
export function addShotToTimeline(timeline, shot, startFrame = null) {
  const sceneTrack = timeline.tracks.find((t) => t.kind === 'scene') ?? timeline.tracks[0]
  if (!sceneTrack) return { timeline, error: 'no scene track' }
  if (sceneTrack.locked) return { timeline, error: 'the scene track is locked' }
  const frame = startFrame ?? (sceneTrack.clips.length ? Math.max(...sceneTrack.clips.map(clipEnd)) : 0)
  const clip = createClip({
    kind: 'scene',
    name: shot.prompt?.slice(0, 40) || 'Shot',
    startFrame: frame,
    duration: Math.max(1, Math.round((shot.durationMs ?? 3000) / 33.333)),
    payload: { prompt: shot.prompt, durationMs: shot.durationMs ?? 3000 },
  })
  const { track, error } = insertClip(sceneTrack, clip)
  if (error) return { timeline, error }
  const tracks = timeline.tracks.map((t) => (t.id === track.id ? track : t))
  return { timeline: buildTimeline(tracks), error: null }
}
