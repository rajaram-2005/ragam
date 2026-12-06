// Hybrid Scene Generation — Klyvaron Video engine tests (Phase 6).

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  VIDEO_TIERS,
  VIDEO_TIER_IDS,
  videoTier,
  generateVideo,
  generateVideoFile,
  encodeVideoFrames,
} from '../src/klyvaron/hsg/video-engine.mjs'
import { encodeJpeg } from '../src/klyvaron/hsg/jpeg.mjs'
import { encodeApng } from '../src/klyvaron/hsg/png.mjs'
import { validateMedia, assertGenuineVideo } from '../src/media/validate.mjs'

/** A small, fast video prompt that the compiler recognises. */
const PROMPT = 'a house on a coast, wide shot'

test('VIDEO_TIERS defines three bounded resource profiles, not checkpoints', () => {
  assert.deepEqual(VIDEO_TIER_IDS, ['lite', 'pro', 'max'])
  for (const id of VIDEO_TIER_IDS) {
    const t = VIDEO_TIERS[id]
    assert.equal(t.tier, id)
    assert.equal(t.modelId, `klyvaron-${id}-video`)
    assert.ok(t.resolution.width > 0 && t.resolution.height > 0)
    assert.ok(t.frames >= 1 && t.fps >= 1)
    // No tier claims weights, parameters or training history.
    assert.equal(t.weights, undefined)
    assert.equal(t.parameters, undefined)
    assert.equal(t.training, undefined)
  }
  // Resolution and frame budget grow with the tier.
  assert.ok(VIDEO_TIERS.max.resolution.width > VIDEO_TIERS.lite.resolution.width)
  assert.ok(VIDEO_TIERS.max.frames >= VIDEO_TIERS.lite.frames)
})

test('videoTier is fail-closed for unknown tiers', () => {
  assert.equal(videoTier('pro').tier, 'pro')
  assert.throws(() => videoTier('ultra'), /unknown video tier/)
})

test('generateVideo produces a frame sequence with real rendered pixels', () => {
  const video = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 7 })
  assert.equal(video.tier, 'lite')
  assert.equal(video.modelId, 'klyvaron-lite-video')
  assert.equal(video.width, 256)
  assert.equal(video.height, 256)
  assert.equal(video.frameCount, 12)
  assert.equal(video.fps, 12)
  assert.equal(video.frames.length, 12)
  // Each frame has real RGBA pixels of the right size.
  for (const frame of video.frames) {
    assert.equal(frame.pixels.length, 256 * 256 * 4)
    assert.match(frame.digest, /^[0-9a-f]{64}$/)
  }
  // The video digest is a 64-char hex string.
  assert.match(video.digest, /^[0-9a-f]{64}$/)
  assert.match(video.sceneDigest, /^[0-9a-f]{64}$/)
})

test('generation is deterministic — the same prompt+seed+tier reproduces the video', () => {
  const a = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 3 })
  const b = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 3 })
  assert.equal(a.digest, b.digest)
  // Frame-for-frame: every frame digest matches in order.
  assert.deepEqual(
    a.frames.map((f) => f.digest),
    b.frames.map((f) => f.digest),
  )
})

test('a different seed changes the video (seeded motion is real)', () => {
  const a = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 3 })
  const b = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 4 })
  assert.notEqual(a.digest, b.digest)
})

test('different prompts produce different videos (not a hardcoded clip)', () => {
  const a = generateVideo({ prompt: 'a house on a coast, wide shot', tier: 'lite', seed: 1 })
  const b = generateVideo({ prompt: 'a car on a city street at night', tier: 'lite', seed: 1 })
  assert.notEqual(a.digest, b.digest)
})

test('the video is temporally consistent — frames differ across time (motion runs)', () => {
  const video = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 5 })
  const digests = video.frames.map((f) => f.digest)
  // The motion makes at least some frames differ from each other.
  const unique = new Set(digests)
  assert.ok(unique.size > 1, 'a moving video must have frames that differ over time')
  // Frames are sampled at increasing times across the duration.
  const times = video.frames.map((f) => f.timeMs)
  assert.equal(times[0], 0)
  assert.equal(times[times.length - 1], video.durationMs)
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i] >= times[i - 1], 'frame times must be non-decreasing')
  }
})

test('temporal consistency: frames come from one motion, not per-frame randomness', () => {
  // Sampling the same temporal world twice at the same times yields the same
  // frames — the motion is defined once and sampled consistently.
  const a = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 9 })
  const b = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 9 })
  for (let i = 0; i < a.frameCount; i++) {
    assert.equal(a.frames[i].timeMs, b.frames[i].timeMs)
    assert.equal(a.frames[i].digest, b.frames[i].digest)
  }
})

test('the max tier renders at higher resolution than lite', () => {
  const lite = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 2 })
  const max = generateVideo({ prompt: PROMPT, tier: 'max', seed: 2, frames: 4, fps: 4 })
  assert.ok(max.width > lite.width)
  assert.ok(max.height > lite.height)
})

test('empty prompt is refused', () => {
  assert.throws(() => generateVideo({ prompt: '', tier: 'lite' }), /non-empty prompt/)
  assert.throws(() => generateVideo({ tier: 'lite' }), /non-empty prompt/)
})

test('frame count and fps are bounded', () => {
  const video = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 1, frames: 0, fps: 0 })
  // frames clamps to at least 1; fps clamps to at least 1.
  assert.equal(video.frameCount, 1)
  assert.equal(video.fps, 1)

  const many = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 1, frames: 99999, fps: 99999 })
  assert.ok(many.frameCount <= 1000)
  assert.ok(many.fps <= 1000)
})

test('generateVideoFile produces a single-file genuine MP4 video with the right frame count', () => {
  const file = generateVideoFile({ prompt: PROMPT, tier: 'lite', seed: 4 })
  assert.equal(file.tier, 'lite')
  assert.equal(file.frameCount, 12)
  assert.equal(file.format, 'mp4')
  assert.equal(file.mimeType, 'video/mp4')
  assert.ok(Buffer.isBuffer(file.mp4))
  assert.ok(file.mp4.length > 0)
  // Container signatures alone missed malformed JPEG segments in the old
  // encoder. Check the actual baseline headers and stuffed entropy stream.
  for (const quality of [1, 85, 100]) {
    const pixels = Uint8Array.from({ length: 19 * 13 * 4 }, (_, index) => (index * 47) % 256)
    const jpeg = encodeJpeg(pixels, 19, 13, quality)
    let cursor = 2, scan = false; const huffmanIds = []
    assert.equal(jpeg.readUInt16BE(0), 0xffd8)
    while (!scan) {
      assert.equal(jpeg[cursor], 0xff)
      const marker = jpeg[cursor + 1], size = jpeg.readUInt16BE(cursor + 2)
      assert.ok(size >= 2 && cursor + 2 + size < jpeg.length)
      const payload = jpeg.subarray(cursor + 4, cursor + 2 + size)
      if (marker === 0xc0) {
        assert.equal(size, 17); assert.equal(payload[0], 8)
        assert.equal(payload.readUInt16BE(1), 13); assert.equal(payload.readUInt16BE(3), 19)
      }
      if (marker === 0xc4) {
        huffmanIds.push(payload[0])
        assert.equal([...payload.subarray(1, 17)].reduce((sum, n) => sum + n, 0), payload.length - 17)
      }
      cursor += 2 + size; scan = marker === 0xda
    }
    assert.deepEqual(huffmanIds, [0x00, 0x01, 0x10, 0x11])
    for (; cursor < jpeg.length - 2; cursor++) if (jpeg[cursor] === 0xff) assert.equal(jpeg[++cursor], 0, 'entropy 0xff is byte-stuffed')
    assert.equal(jpeg.readUInt16BE(jpeg.length - 2), 0xffd9)
  }
  // The MP4 signature is an ISO BMFF ftyp box ('ftyp' at bytes 4..8).
  assert.deepEqual([...file.mp4.subarray(4, 8)], [0x66, 0x74, 0x79, 0x70])
  const child = (start, end, type) => {
    for (let offset = start; offset < end;) {
      const size = file.mp4.readUInt32BE(offset)
      assert.ok(size >= 8 && offset + size <= end)
      if (file.mp4.toString('ascii', offset + 4, offset + 8) === type) return { start: offset, data: offset + 8, end: offset + size }
      offset += size
    }
    assert.fail(`missing ISO-BMFF box ${type}`)
  }
  const moov = child(0, file.mp4.length, 'moov'), mdat = child(0, file.mp4.length, 'mdat')
  const mvhd = child(moov.data, moov.end, 'mvhd')
  assert.equal(file.mp4.readUInt32BE(mvhd.data + 16) / file.mp4.readUInt32BE(mvhd.data + 12), 1)
  let parent = moov
  for (const type of ['trak', 'mdia', 'minf', 'stbl']) parent = child(parent.data, parent.end, type)
  const sizes = child(parent.data, parent.end, 'stsz'), offsets = child(parent.data, parent.end, 'stco')
  const description = child(parent.data, parent.end, 'stsd')
  assert.equal(file.mp4.toString('ascii', description.data + 12, description.data + 16), 'jpeg')
  assert.equal(file.mp4.readUInt32BE(offsets.data + 8), mdat.data)
  const count = file.mp4.readUInt32BE(sizes.data + 8)
  assert.equal(count, file.frameCount)
  let frameOffset = mdat.data
  for (let i = 0; i < count; i++) {
    const length = file.mp4.readUInt32BE(sizes.data + 12 + i * 4)
    assert.ok(length > 0)
    assert.equal(file.mp4.readUInt16BE(frameOffset), 0xffd8)
    assert.equal(file.mp4.readUInt16BE(frameOffset + length - 2), 0xffd9)
    frameOffset += length
  }
  assert.equal(frameOffset, mdat.end)
  // It passes the genuine-video validator (real video, not a still image).
  const validation = validateMedia({ bytes: file.mp4, expectedKind: 'video', claimedContentType: 'video/mp4' })
  assert.equal(validation.valid, true)
  assert.equal(validation.format, 'mp4')
  assert.equal(validation.kind, 'video')
  assertGenuineVideo(validation)
  // The digest matches the underlying video.
  const video = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 4 })
  assert.equal(file.digest, video.digest)
})

test('generateVideoFile is deterministic', () => {
  const a = generateVideoFile({ prompt: PROMPT, tier: 'lite', seed: 6 })
  const b = generateVideoFile({ prompt: PROMPT, tier: 'lite', seed: 6 })
  assert.equal(a.digest, b.digest)
  // The MP4 bytes are byte-identical.
  assert.ok(a.mp4.equals(b.mp4))
})

test('encodeVideoFrames returns one PNG per frame', () => {
  const video = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 8 })
  const pngs = encodeVideoFrames(video)
  assert.equal(pngs.length, video.frameCount)
  for (const png of pngs) {
    assert.ok(Buffer.isBuffer(png))
    assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47])
  }
  assert.throws(() => encodeVideoFrames({}), /frames array/)
})

test('encodeApng rejects empty or malformed frame sequences', () => {
  assert.throws(() => encodeApng([], 2, 2), /at least one frame/)
  // A frame of the wrong size is refused.
  const bad = [new Uint8ClampedArray(4)]
  assert.throws(() => encodeApng(bad, 2, 2), /frame 0 must be an RGBA buffer/)
})

test('the APNG file decodes back to the same frame count via its chunks', () => {
  const video = generateVideo({ prompt: PROMPT, tier: 'lite', seed: 10 })
  const apng = encodeApng(
    video.frames.map((f) => f.pixels),
    video.width,
    video.height,
    { fps: video.fps },
  )
  // Count fcTL chunks (frame control) — one per frame.
  const text = apng.toString('latin1')
  const fctlCount = (text.match(/fcTL/g) || []).length
  assert.equal(fctlCount, video.frameCount)
  // acTL announces the frame count.
  assert.ok(text.includes('acTL'))
})

test('storyboard timeline renders the active shot scene at exact clip boundaries', () => {
  const timeline = {
    fps: 30,
    totalFrames: 30,
    durationMs: 1000,
    tracks: [{ kind: 'scene', clips: [
      { startFrame: 0, duration: 15, prompt: 'a white lighthouse beside a blue ocean in daylight' },
      { startFrame: 15, duration: 15, prompt: 'a red sports car on a neon city street at night' },
    ] }],
  }
  const first = generateVideo({ prompt: 'a two-shot storyboard', tier: 'lite', seed: 17, frames: 30, fps: 30, timeline })
  const second = generateVideo({ prompt: 'a two-shot storyboard', tier: 'lite', seed: 17, frames: 30, fps: 30, timeline })
  const withReference = generateVideo({
    prompt: 'a two-shot storyboard', tier: 'lite', seed: 17, frames: 30, fps: 30, timeline,
    context: '\n\n[User-selected document reference: design-brief.txt]\nA red car on a city street at night.',
  })
  assert.equal(first.frameCount, 30)
  assert.equal(first.durationMs, 1000)
  assert.notEqual(first.frames[14].digest, first.frames[15].digest, 'the frame at the clip boundary must render the second shot scene')
  assert.deepEqual(first.frames.map((frame) => frame.digest), second.frames.map((frame) => frame.digest), 'timeline rendering must be deterministic')
  assert.notEqual(first.digest, withReference.digest, 'referenced document context must alter the shot scenes actually rendered')
})
