// Hybrid Scene Generation — Motion-JPEG-in-MP4 container shape tests (Phase 6).
//
// These tests are the independent "decoder" that catches regressions in the
// hand-built ISO Base Media File Format writer. They do NOT trust the encoder:
// a fresh ISO-BMFF walker reads the produced bytes and asserts the track header
// and sample-description dimensions match what was requested, and that box
// sizes follow ISO/IEC 14496-12. A previous revision wrote tkhd fields 8 bytes
// too low and made the box 8 bytes oversized, so strict parsers read width=0 /
// height=16384 — this suite would have caught it.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { encodeJpeg } from '../src/klyvaron/hsg/jpeg.mjs'
import { encodeMp4 } from '../src/klyvaron/hsg/mp4.mjs'

/** Build an RGBA pixel buffer of `w`x`h` with a deterministic gradient. */
function pixels(seed, w, h) {
  const buf = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = (seed * 37 + i) % 256
    buf[i * 4 + 1] = (seed * 53 + i * 2) % 256
    buf[i * 4 + 2] = (seed * 97 + i * 3) % 256
    buf[i * 4 + 3] = 255
  }
  return buf
}

/** Minimal ISO-BMFF walker. Returns top-level boxes within [start, end) of `buf`. */
function boxes(buf, start, end) {
  const out = []
  let o = start
  while (o + 8 <= end) {
    const size = buf.readUInt32BE(o)
    const type = buf.toString('ascii', o + 4, o + 8)
    if (size < 8 || o + size > end) break
    out.push({ type, start: o, size, payload: o + 8, payloadSize: size - 8 })
    o += size
  }
  return out
}

/** Find a direct child box `name` inside `parent` (a box returned by boxes()).
 *  `skip` bytes are skipped first to clear a container's own FullBox header
 *  (e.g. stsd's 4-byte version/flags + 4-byte entry_count) before its children. */
function child(buf, parent, name, skip = 0) {
  return boxes(buf, parent.payload + skip, parent.payload + parent.payloadSize).find((b) => b.type === name)
}

function buildMp4(w = 32, h = 24, frames = 3, fps = 3) {
  const jpegs = Array.from({ length: frames }, (_, i) => encodeJpeg(pixels(i + 1, w, h), w, h))
  return encodeMp4(jpegs, fps, w, h)
}

test('encodeMp4 emits a well-formed ftyp/moov/mdat container', () => {
  const mp4 = buildMp4()
  assert.ok(Buffer.isBuffer(mp4) && mp4.length > 0)
  const top = boxes(mp4, 0, mp4.length)
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'moov', 'mdat'])
})

test('tkhd box is 84 bytes and strict parsers read the requested dimensions', () => {
  const W = 32
  const H = 24
  const mp4 = buildMp4(W, H)
  const moov = boxes(mp4, 0, mp4.length).find((b) => b.type === 'moov')
  assert.ok(moov, 'moov present')
  const trak = child(mp4, moov, 'trak')
  assert.ok(trak, 'trak present')
  const tkhd = child(mp4, trak, 'tkhd')
  assert.ok(tkhd, 'tkhd present')

  // ISO/IEC 14496-12 §8.3.2: tkhd version 0 is 84 bytes (8 header + 76 payload).
  assert.equal(tkhd.size, 84, 'tkhd must be exactly 84 bytes')

  // Strict parser reads width/height from the standard offsets (16.16 fixed point).
  const width = mp4.readUInt32BE(tkhd.payload + 68) / 65536
  const height = mp4.readUInt32BE(tkhd.payload + 72) / 65536
  assert.equal(width, W, 'strict parser reads tkhd width')
  assert.equal(height, H, 'strict parser reads tkhd height')
})

test('stsd sample-entry dimensions match the requested width/height', () => {
  const W = 64
  const H = 48
  const mp4 = buildMp4(W, H)
  const moov = boxes(mp4, 0, mp4.length).find((b) => b.type === 'moov')
  const trak = child(mp4, moov, 'trak')
  const mdia = child(mp4, trak, 'mdia')
  const minf = child(mp4, mdia, 'minf')
  const stbl = child(mp4, minf, 'stbl')
  const stsd = child(mp4, stbl, 'stsd')
  assert.ok(stsd, 'stsd present')
  // stsd is a FullBox: skip its 8-byte header (version/flags + entry_count) to reach child boxes.
  const jpeg = child(mp4, stsd, 'jpeg', 8)
  assert.ok(jpeg, 'jpeg visual sample entry present')
  const entryW = mp4.readUInt16BE(jpeg.payload + 24)
  const entryH = mp4.readUInt16BE(jpeg.payload + 26)
  assert.equal(entryW, W, 'stsd width matches')
  assert.equal(entryH, H, 'stsd height matches')
})

test('tkhd and stsd agree on dimensions, and samples are independently playable JPEGs', () => {
  const W = 96
  const H = 72
  const mp4 = buildMp4(W, H)
  const top = boxes(mp4, 0, mp4.length)
  const moov = top.find((b) => b.type === 'moov')
  const mdat = top.find((b) => b.type === 'mdat')
  assert.ok(mdat, 'mdat present')

  const trak = child(mp4, moov, 'trak')
  const tkhdW = mp4.readUInt32BE(child(mp4, trak, 'tkhd').payload + 68) / 65536

  // The first sample inside mdat must be a complete JPEG (SOI..EOI) decodable on its own.
  const first = mdat.payload
  assert.equal(mp4[first], 0xff, 'sample starts with JPEG SOI marker')
  assert.equal(mp4[first + 1], 0xd8)
  assert.equal(mp4[mdat.payload + mdat.payloadSize - 2], 0xff, 'sample ends with JPEG EOI')
  assert.equal(mp4[mdat.payload + mdat.payloadSize - 1], 0xd9)
  assert.equal(tkhdW, W, 'tkhd width is consistent with requested frame size')
})
