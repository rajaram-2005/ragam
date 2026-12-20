// Hybrid Scene Generation — Motion-JPEG-in-MP4 container encoder (§6, Phase 6).
//
// Wraps a sequence of JPEG frames into a genuine ISO Base Media File Format
// (MP4) container using the `jpeg` visual sample entry for Motion-JPEG. The result is a real, playable video file with distinct
// frames and motion, not a still image: each MP4 sample is a complete JPEG
// picture, decoded as standalone baseline JPEG samples.
//
// Only Node built-ins (Buffer). The byte layout is hand-built so it stays
// deterministic and testable:
//   ftyp (brand isom) → moov (mvhd/trak/tkhd/mdia/mdhd/hdlr/minf/stbl)
//   → mdat (the concatenated JPEG samples).

const BOX_TYPES = {
  ftyp: 0x66747970,
  moov: 0x6d6f6f76,
  mvhd: 0x6d766864,
  trak: 0x7472616b,
  tkhd: 0x746b6864,
  mdia: 0x6d646961,
  mdhd: 0x6d646864,
  hdlr: 0x68646c72,
  minf: 0x6d696e66,
  vmhd: 0x766d6864,
  dinf: 0x64696e66,
  dref: 0x64726566,
  stbl: 0x7374626c,
  stsd: 0x73747364,
  mdat: 0x6d646174,
}

const AVC1_VIDEO_HANDLER = Buffer.from('vide', 'ascii')

function u32(value) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(value >>> 0, 0)
  return b
}

function u16(value) {
  const b = Buffer.alloc(2)
  b.writeUInt16BE(value & 0xffff, 0)
  return b
}

function u64(value) {
  // 64-bit big-endian; value is a JS number (safe for our timescales/durations).
  const b = Buffer.alloc(8)
  b.writeUInt32BE(Math.floor(value / 0x100000000), 0)
  b.writeUInt32BE(value >>> 0, 4)
  return b
}

/** A generic box: [size:4][type:4][payload]. */
function box(type, payload) {
  return Buffer.concat([u32(payload.length + 8), Buffer.from(type, 'ascii'), payload])
}

/** An mdat box carrying the media data. */
function mdatBox(samples) {
  const data = Buffer.concat(samples)
  return Buffer.concat([u32(data.length + 8), Buffer.from('mdat', 'ascii'), data])
}

// --- individual boxes -----------------------------------------------------

function ftypBox() {
  const payload = Buffer.concat([
    Buffer.from('isom', 'ascii'),
    u32(0x200),
    Buffer.from('isom', 'ascii'),
    Buffer.from('mp41', 'ascii'),
  ])
  return box('ftyp', payload)
}

function mvhdBox(timescale, duration) {
  const payload = Buffer.alloc(100)
  payload.writeUInt32BE(timescale, 12); payload.writeUInt32BE(duration, 16)
  payload.writeUInt32BE(0x00010000, 20); payload.writeUInt16BE(0x0100, 24)
  const matrix = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000]
  matrix.forEach((value, i) => payload.writeUInt32BE(value, 36 + i * 4))
  payload.writeUInt32BE(2, 96)
  return box('mvhd', payload)
}

function tkhdBox(trackId, duration, width, height) {
  // FullBox version/flags(4) + creation(4) + modification(4) + track_ID(4)
  // + reserved(4) + duration(4) + reserved(8) + matrix(36) + width(4) + height(4) = 76 bytes.
  // Field offsets follow ISO/IEC 14496-12 §8.3.2 (version 0). A previous revision
  // allocated 84 bytes and wrote the matrix at +40 / width at +76 / height at +80,
  // which shifted every field by 8 bytes and made the box 8 bytes oversized; strict
  // ISO-BMFF parsers read width=0 and height=16384 from the misplaced matrix entries.
  const payload = Buffer.alloc(76)
  payload.writeUInt32BE(3, 0) // version 0, flags = track enabled + in movie
  payload.writeUInt32BE(trackId, 12); payload.writeUInt32BE(duration, 20)
  const matrix = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000]
  matrix.forEach((value, i) => payload.writeUInt32BE(value, 32 + i * 4))
  payload.writeUInt32BE(width * 65536, 68); payload.writeUInt32BE(height * 65536, 72)
  return box('tkhd', payload)
}

function mdhdBox(timescale, duration) {
  const payload = Buffer.alloc(24)
  payload.writeUInt32BE(0, 0) // version 0, flags 0
  payload.writeUInt32BE(0, 4) // creation time
  payload.writeUInt32BE(0, 8) // modification time
  payload.writeUInt32BE(timescale, 12)
  payload.writeUInt32BE(duration, 16)
  payload.writeUInt16BE(0x55c4, 20) // language: 'und'
  payload.writeUInt16BE(0, 22) // pre-defined
  return box('mdhd', payload)
}

// Video handler box: version/flags + pre-defined + handler type + reserved +
// null-terminated handler name.
function hdlrBoxFixed() {
  const name = Buffer.from('VideoHandler\0', 'ascii')
  const payload = Buffer.concat([
    Buffer.alloc(8), // version/flags + pre-defined
    AVC1_VIDEO_HANDLER,
    Buffer.alloc(12), // 3 reserved
    name,
  ])
  payload.writeUInt32BE(0, 0)
  payload.writeUInt32BE(0, 4)
  return box('hdlr', payload)
}

function vmhdBox(graphicsMode, opColor) {
  // video media header: flags set, graphics mode + op color.
  const payload = Buffer.alloc(12)
  payload.writeUInt32BE(1, 0) // version 0, flags 1 (video)
  payload.writeUInt16BE(graphicsMode, 4)
  payload.writeUInt16BE(opColor[0], 6)
  payload.writeUInt16BE(opColor[1], 8)
  payload.writeUInt16BE(opColor[2], 10)
  return box('vmhd', payload)
}

function dinfBox() {
  const drefPayload = Buffer.alloc(8)
  drefPayload.writeUInt32BE(0, 0) // version/flags
  drefPayload.writeUInt32BE(1, 4) // entry count = 1
  const urlBox = box('url ', Buffer.from([0x00, 0x00, 0x00, 0x01])) // self-contained
  const dref = box('dref', Buffer.concat([drefPayload, urlBox]))
  return box('dinf', dref)
}

function stsdBox(width, height) {
  // QuickTime JPEG visual sample entry, not MPEG-4 Visual bitstream data.
  const entry = Buffer.alloc(78)
  entry.writeUInt16BE(1, 6) // data reference index
  entry.writeUInt16BE(width, 24); entry.writeUInt16BE(height, 26)
  entry.writeUInt32BE(0x00480000, 28); entry.writeUInt32BE(0x00480000, 32)
  entry.writeUInt16BE(1, 40) // frames per sample
  entry[42] = 11; entry.write('HSG JPEG v1', 43, 'ascii')
  entry.writeUInt16BE(24, 74); entry.writeInt16BE(-1, 76)
  return box('stsd', Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box('jpeg', entry)]))
}

function sttsBox(entries) {
  const chunk = Buffer.alloc(8 + entries.length * 8)
  chunk.writeUInt32BE(0, 0) // version/flags
  chunk.writeUInt32BE(entries.length, 4)
  let o = 8
  for (const [sampleCount, sampleDelta] of entries) {
    chunk.writeUInt32BE(sampleCount, o); o += 4
    chunk.writeUInt32BE(sampleDelta, o); o += 4
  }
  return box('stts', chunk)
}

function stscBox(entries) {
  const chunk = Buffer.alloc(8 + entries.length * 12)
  chunk.writeUInt32BE(0, 0)
  chunk.writeUInt32BE(entries.length, 4)
  let o = 8
  for (const [firstChunk, samplesPerChunk, sampleDescIndex] of entries) {
    chunk.writeUInt32BE(firstChunk, o); o += 4
    chunk.writeUInt32BE(samplesPerChunk, o); o += 4
    chunk.writeUInt32BE(sampleDescIndex, o); o += 4
  }
  return box('stsc', chunk)
}

function stszBox(sampleSize, sampleCount, sizes) {
  const chunk = Buffer.alloc(12 + sampleCount * 4)
  chunk.writeUInt32BE(0, 0)
  chunk.writeUInt32BE(sampleSize, 4)
  chunk.writeUInt32BE(sampleCount, 8)
  sizes.forEach((size, index) => chunk.writeUInt32BE(size, 12 + index * 4))
  return box('stsz', chunk)
}

function stcoBox(chunkOffsets) {
  const chunk = Buffer.alloc(8 + chunkOffsets.length * 4)
  chunk.writeUInt32BE(0, 0)
  chunk.writeUInt32BE(chunkOffsets.length, 4)
  let o = 8
  for (const offset of chunkOffsets) { chunk.writeUInt32BE(offset, o); o += 4 }
  return box('stco', chunk)
}

function stblBox(width, height, sttsEntries, stscEntries, sampleSize, sampleCount, chunkOffsets, sizes) {
  return box('stbl', Buffer.concat([
    stsdBox(width, height),
    sttsBox(sttsEntries),
    stscBox(stscEntries),
    stszBox(sampleSize, sampleCount, sizes),
    stcoBox(chunkOffsets),
  ]))
}

/**
 * Encode an array of JPEG frame buffers into a Motion-JPEG-in-MP4 file.
 *
 * Each JPEG sample is stored as one sample in a single chunk. The sample
 * size varies per frame (JPEG lengths differ), so stsz carries per-sample
 * sizes and stco records the (single) chunk offset.
 *
 * @param {Buffer[]} frames JPEG file buffers, one per frame, in order
 * @param {number} fps frames per second
 * @param {number} width frame width (pixels)
 * @param {number} height frame height (pixels)
 * @param {number} [timescale] sample timescale (defaults to fps)
 * @returns {Buffer} a complete MP4 file (Motion-JPEG in MP4V)
 */
export function encodeMp4(frames, fps, width, height, timescale) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error('encodeMp4 requires at least one JPEG frame')
  }
  const ts = timescale || fps
  const duration = Math.round((frames.length / fps) * ts)
  const samples = frames
  const sampleCount = samples.length

  // One chunk holding all samples; compute its offset (everything after the
  // moov box will be appended after we build the header prefix). We build the
  // file as: [ftyp][moov][mdat], so the chunk offset = size(ftyp) + size(moov) + the mdat header (8 bytes).
  // We need moov's size first, which depends on stco's offset — a fixed point.
  // Solution: build moov with a placeholder chunk offset, measure, then rebuild.

  const buildMoov = (chunkOffset) => {
    const stts = [[sampleCount, Math.round(ts / fps)]]
    const stsc = [[1, sampleCount, 1]]
    const stbl = stblBox(width, height, stts, stsc, 0, sampleCount, [chunkOffset], samples.map(sample => sample.length))
    const minf = box('minf', Buffer.concat([vmhdBox(0, [0, 0, 0]), dinfBox(), stbl]))
    const mdia = box('mdia', Buffer.concat([mdhdBox(ts, duration), hdlrBoxFixed(), minf]))
    const trak = box('trak', Buffer.concat([tkhdBox(1, duration, width, height), mdia]))
    return box('moov', Buffer.concat([
      mvhdBox(ts, duration),
      trak,
    ]))
  }

  const ftyp = ftypBox()
  // First pass: measure moov with a dummy offset of the same byte width.
  const dummyMoov = buildMoov(0)
  const chunkOffset = ftyp.length + dummyMoov.length + 8
  const moov = buildMoov(chunkOffset)

  const mdat = mdatBox(samples)
  return Buffer.concat([ftyp, moov, mdat])
}

export const MP4_CONSTANTS = { BOX_TYPES, AVC1_VIDEO_HANDLER }
