// Video timeline model tests — tracks, clips, keyframes, playback, zoom.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createTrack,
  createClip,
  createKeyframe,
  clipEnd,
  overlaps,
  insertClip,
  removeClip,
  trimClip,
  moveClip,
  buildTimeline,
  clipsAtFrame,
  advancePlayhead,
  toggleLock,
  toggleHidden,
  sortTracks,
  createDefaultTimeline,
  addShotToTimeline,
  addCaptionClip,
  addAudioClip,
  addCameraClip,
  addKeyframe,
  updateKeyframe,
  removeKeyframe,
  valueAtFrame,
  TRACK_ORDER,
} from '../src/timeline.js'

test('createClip builds a valid clip', () => {
  const clip = createClip({ kind: 'scene', name: 'Opening', startFrame: 0, duration: 30 })
  assert.equal(clip.kind, 'scene')
  assert.equal(clip.startFrame, 0)
  assert.equal(clip.duration, 30)
  assert.equal(clipEnd(clip), 30)
})

test('createClip clamps negative start and zero duration', () => {
  const clip = createClip({ kind: 'caption', startFrame: -5, duration: 0 })
  assert.equal(clip.startFrame, 0)
  assert.equal(clip.duration, 1)
})

test('overlaps detects intersecting and non-intersecting ranges', () => {
  const a = createClip({ kind: 'scene', startFrame: 0, duration: 10 })
  const b = createClip({ kind: 'scene', startFrame: 10, duration: 10 })
  const c = createClip({ kind: 'scene', startFrame: 5, duration: 5 })
  assert.equal(overlaps(a, b), false, 'adjacent clips do not overlap')
  assert.equal(overlaps(a, c), true, 'overlapping clips overlap')
})

test('insertClip adds a non-overlapping clip', () => {
  const track = createTrack({ kind: 'scene', name: 'Scene' })
  const clip = createClip({ kind: 'scene', startFrame: 0, duration: 10 })
  const { track: next, error } = insertClip(track, clip)
  assert.equal(error, null)
  assert.equal(next.clips.length, 1)
})

test('insertClip rejects an overlapping clip with a real reason', () => {
  let track = createTrack({ kind: 'scene' })
  const first = createClip({ kind: 'scene', startFrame: 0, duration: 10 })
  ;({ track } = insertClip(track, first))
  const second = createClip({ kind: 'scene', startFrame: 5, duration: 10 })
  const { track: next, error } = insertClip(track, second)
  assert.ok(error)
  assert.match(error, /already occupies frames/)
  assert.equal(next.clips.length, 1, 'the rejected clip is not added')
})

test('removeClip removes by id', () => {
  const track = createTrack({ kind: 'scene' })
  const clip = createClip({ kind: 'scene', startFrame: 0, duration: 10 })
  const { track: withClip } = insertClip(track, clip)
  const after = removeClip(withClip, clip.id)
  assert.equal(after.clips.length, 0)
})

test('trimClip adjusts start and duration with bounds', () => {
  const clip = createClip({ kind: 'scene', startFrame: 10, duration: 20 })
  const trimmed = trimClip(clip, { startFrame: 5, duration: 5 })
  assert.equal(trimmed.startFrame, 5)
  assert.equal(trimmed.duration, 5)
  const clamped = trimClip(clip, { startFrame: -3, duration: 0 })
  assert.equal(clamped.startFrame, 0)
  assert.equal(clamped.duration, 1)
})

test('moveClip repositions a clip', () => {
  const clip = createClip({ kind: 'scene', startFrame: 0, duration: 10 })
  const { clip: moved, error } = moveClip(clip, 30)
  assert.equal(error, null)
  assert.equal(moved.startFrame, 30)
})

test('buildTimeline computes total frames and duration', () => {
  let track = createTrack({ kind: 'scene' })
  ;({ track } = insertClip(track, createClip({ kind: 'scene', startFrame: 0, duration: 30 })))
  ;({ track } = insertClip(track, createClip({ kind: 'scene', startFrame: 40, duration: 10 })))
  const tl = buildTimeline([track])
  assert.equal(tl.totalFrames, 50)
  assert.ok(Math.abs(tl.durationMs - 50 * 33.333) < 1)
})

test('clipsAtFrame resolves active clips at a frame', () => {
  let track = createTrack({ kind: 'scene' })
  ;({ track } = insertClip(track, createClip({ kind: 'scene', startFrame: 0, duration: 10 })))
  ;({ track } = insertClip(track, createClip({ kind: 'scene', startFrame: 20, duration: 10 })))
  const tl = buildTimeline([track])
  assert.equal(clipsAtFrame(tl.tracks, 5).length, 1)
  assert.equal(clipsAtFrame(tl.tracks, 15).length, 0)
  assert.equal(clipsAtFrame(tl.tracks, 25).length, 1)
})

test('clipsAtFrame skips hidden tracks', () => {
  const track = createTrack({ kind: 'scene' })
  insertClip(track, createClip({ kind: 'scene', startFrame: 0, duration: 10 }))
  track.hidden = true
  const tl = buildTimeline([track])
  assert.equal(clipsAtFrame(tl.tracks, 5).length, 0)
})

test('advancePlayhead clamps to the timeline bounds', () => {
  assert.equal(advancePlayhead(0, 5, 100), 5)
  assert.equal(advancePlayhead(99, 5, 100), 100)
  assert.equal(advancePlayhead(50, -100, 100), 0)
})

test('toggleLock and toggleHidden flip their flags independently', () => {
  const track = createTrack({ kind: 'scene' })
  const locked = toggleLock(track)
  assert.equal(locked.locked, true)
  assert.equal(locked.hidden, false, 'locking does not hide')
  const hidden = toggleHidden(locked)
  assert.equal(hidden.hidden, true)
  assert.equal(hidden.locked, true, 'hiding does not unlock')
})

test('sortTracks orders tracks canonically', () => {
  const tracks = [
    createTrack({ kind: 'caption', name: 'Caption' }),
    createTrack({ kind: 'scene', name: 'Scene' }),
    createTrack({ kind: 'audio', name: 'Audio' }),
  ]
  const sorted = sortTracks(tracks)
  assert.deepEqual(sorted.map((t) => t.kind), ['scene', 'audio', 'caption'])
  assert.equal(TRACK_ORDER.indexOf('scene'), 0)
})

test('createDefaultTimeline produces a single scene track', () => {
  const tl = createDefaultTimeline()
  assert.equal(tl.tracks.length, 1)
  assert.equal(tl.tracks[0].kind, 'scene')
  assert.equal(tl.totalFrames, 0)
})

test('addShotToTimeline appends a storyboard shot as a scene clip', () => {
  const tl = createDefaultTimeline()
  const { timeline, error } = addShotToTimeline(tl, { prompt: 'A wide shot of a coast', durationMs: 3000 })
  assert.equal(error, null)
  assert.equal(timeline.tracks[0].clips.length, 1)
  assert.equal(timeline.tracks[0].clips[0].duration, 90) // 3000ms ≈ 90 frames at 30fps
  assert.equal(timeline.totalFrames, 90)
})

test('addShotToTimeline continues after the last clip', () => {
  let tl = createDefaultTimeline()
  ;({ timeline: tl } = addShotToTimeline(tl, { prompt: 'first', durationMs: 3000 }))
  const { timeline } = addShotToTimeline(tl, { prompt: 'second', durationMs: 3000 })
  assert.equal(timeline.tracks[0].clips.length, 2)
  assert.equal(timeline.tracks[0].clips[1].startFrame, 90)
})

test('addShotToTimeline refuses when the scene track is locked', () => {
  const tl = createDefaultTimeline()
  tl.tracks[0].locked = true
  const { error } = addShotToTimeline(tl, { prompt: 'blocked', durationMs: 3000 })
  assert.match(error, /locked/)
})

test('createKeyframe records frame, value and property', () => {
  const kf = createKeyframe({ frame: 30, value: 0.5, property: 'opacity' })
  assert.equal(kf.frame, 30)
  assert.equal(kf.value, 0.5)
  assert.equal(kf.property, 'opacity')
})

test('addCaptionClip creates a caption track and clip carrying text', () => {
  const { timeline, error } = addCaptionClip(createDefaultTimeline(), { text: 'Hello world' })
  assert.equal(error, null)
  const track = timeline.tracks.find((t) => t.kind === 'caption')
  assert.ok(track, 'a caption track is created on demand')
  assert.equal(track.clips.length, 1)
  assert.equal(track.clips[0].payload.text, 'Hello world')
  assert.equal(track.clips[0].kind, 'caption')
})

test('addAudioClip and addCameraClip create their own tracks', () => {
  let tl = createDefaultTimeline()
  ;({ timeline: tl } = addAudioClip(tl, { label: 'Music', src: 'sfx.mp3' }))
  ;({ timeline: tl } = addCameraClip(tl, { name: 'Push in', payload: { fov: 35 } }))
  assert.equal(tl.tracks.find((t) => t.kind === 'audio').clips[0].payload.src, 'sfx.mp3')
  assert.equal(tl.tracks.find((t) => t.kind === 'camera').clips[0].payload.fov, 35)
})

test('caption/audio/camera clips reject overlaps on their own track', () => {
  let tl = createDefaultTimeline()
  ;({ timeline: tl } = addCaptionClip(tl, { text: 'first', startFrame: 0, duration: 40 }))
  const { error } = addCaptionClip(tl, { text: 'overlap', startFrame: 20, duration: 40 })
  assert.match(error, /already occupies/)
})

test('keyframes can be added, updated, removed and interpolated', () => {
  let track = createTrack({ kind: 'camera' })
  track = addKeyframe(track, createKeyframe({ frame: 0, value: 0, property: 'zoom' }))
  track = addKeyframe(track, createKeyframe({ frame: 100, value: 2, property: 'zoom' }))
  assert.equal(track.keyframes.length, 2)
  // Interpolation halfway should be ~1.
  assert.ok(Math.abs(valueAtFrame(track, 'zoom', 50) - 1) < 1e-9, 'linear midpoint')
  assert.equal(valueAtFrame(track, 'zoom', 0), 0, 'clamps to first')
  assert.equal(valueAtFrame(track, 'zoom', 100), 2, 'clamps to last')
  const id = track.keyframes[0].id
  track = updateKeyframe(track, id, { value: 0.5 })
  assert.equal(track.keyframes[0].value, 0.5)
  track = removeKeyframe(track, id)
  assert.equal(track.keyframes.length, 1)
})
