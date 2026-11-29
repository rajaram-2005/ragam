// Hybrid Scene Generation — shared PNG encoding (Directive §3, Phase 4/6).
//
// Pure-Node PNG encoding utilities shared by the Klyvaron Image engine
// (Phase 4) and the Klyvaron Video engine (Phase 6). Uses Node's built-in
// zlib only — no external image library. Everything is deterministic: the same
// pixels produce the same PNG bytes, on every run.
//
// This module provides:
//   - crc32: the PNG chunk CRC32 checksum
//   - chunk: build a PNG chunk (length + type + data + CRC)
//   - buildRawImage: build the filtered raw scanline buffer (filter byte 0 per
//     scanline + RGBA pixels) used by both still PNGs and APNG frames
//   - encodePng: encode a single RGBA buffer to a PNG file buffer
//   - encodeApng: encode a sequence of RGBA frames to an Animated PNG (APNG)
//     file buffer — a single-file, deterministic, dependency-free video output

import zlib from 'node:zlib'

/** PNG signature bytes. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** CRC32 (PNG chunk checksum), table-free. */
export function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Build a PNG chunk: length + type + data + CRC32. */
export function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([length, typeBuf, data, crc])
}

/**
 * Build the filtered raw scanline buffer for an RGBA image: a filter-type
 * byte (0 = none) per scanline, followed by that scanline's RGBA pixels.
 * This is the input to zlib for both still PNGs and APNG frames.
 *
 * @param {Uint8ClampedArray|Uint8Array} pixels RGBA buffer, length w*h*4
 * @param {number} width
 * @param {number} height
 * @returns {Buffer} the raw filtered image data
 */
export function buildRawImage(pixels, width, height) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter type: none
    for (let x = 0; x < stride; x++) {
      raw[y * (stride + 1) + 1 + x] = pixels[y * stride + x]
    }
  }
  return raw
}

/** Build the IHDR chunk data for an RGBA image. */
function buildIhdr(width, height) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // colour type RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace
  return ihdr
}

/**
 * Encode a single RGBA pixel buffer to a PNG file buffer.
 *
 * @param {Uint8ClampedArray|Uint8Array} pixels RGBA buffer, length w*h*4
 * @param {number} width
 * @param {number} height
 * @returns {Buffer} a PNG file
 */
export function encodePng(pixels, width, height) {
  if (!pixels || pixels.length !== width * height * 4) {
    throw new Error('pixels must be an RGBA buffer of width*height*4 bytes')
  }
  const compressed = zlib.deflateSync(buildRawImage(pixels, width, height))
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', buildIhdr(width, height)),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * Encode a sequence of RGBA frames to an Animated PNG (APNG) file buffer.
 * APNG is a PNG extension (single file, no external encoder) that stores a
 * default image plus a sequence of frame control (fcTL) and frame data
 * (fdAT) chunks. This is the deterministic, dependency-free single-file video
 * output the Klyvaron Video engine produces.
 *
 * @param {Array<Uint8ClampedArray|Uint8Array>} frames RGBA frame buffers
 * @param {number} width
 * @param {number} height
 * @param {object} [options]
 * @param {number} [options.fps] frames per second (default 30)
 * @param {number} [options.numPlays] play count, 0 = loop forever (default 0)
 * @returns {Buffer} an APNG file
 */
export function encodeApng(frames, width, height, options = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error('at least one frame is required')
  }
  const fps = Math.max(1, Math.floor(Number(options.fps) || 30))
  const numPlays = Math.max(0, Math.floor(Number(options.numPlays ?? 0)))

  // Animation control chunk: number of frames and play count.
  const actl = Buffer.alloc(8)
  actl.writeUInt32BE(frames.length, 0)
  actl.writeUInt32BE(numPlays, 4)

  const parts = [PNG_SIGNATURE, chunk('IHDR', buildIhdr(width, height)), chunk('acTL', actl)]
  let sequence = 0

  for (let i = 0; i < frames.length; i++) {
    const pixels = frames[i]
    if (!pixels || pixels.length !== width * height * 4) {
      throw new Error(`frame ${i} must be an RGBA buffer of width*height*4 bytes`)
    }

    // Frame control chunk: full-frame, no offset, replace disposal, source
    // over blend. Delay is 1/fps seconds (delay_num/delay_den).
    const fctl = Buffer.alloc(30)
    fctl.writeUInt32BE(sequence++, 0) // sequence number
    fctl.writeUInt32BE(width, 4)
    fctl.writeUInt32BE(height, 8)
    fctl.writeUInt32BE(0, 12) // x offset
    fctl.writeUInt32BE(0, 16) // y offset
    fctl.writeUInt32BE(1, 20) // delay numerator (1)
    fctl.writeUInt32BE(fps, 24) // delay denominator (fps) → 1/fps seconds
    fctl[28] = 0 // dispose op: 0 (none)
    fctl[29] = 0 // blend op: 0 (source over)
    parts.push(chunk('fcTL', fctl))

    // Frame data: the first frame uses IDAT; later frames use fdAT. The fdAT
    // data is the sequence number (4 bytes) followed by the zlib-compressed
    // filtered frame image.
    const compressed = zlib.deflateSync(buildRawImage(pixels, width, height))
    if (i === 0) {
      parts.push(chunk('IDAT', compressed))
    } else {
      const fdat = Buffer.alloc(4 + compressed.length)
      fdat.writeUInt32BE(sequence++, 0)
      compressed.copy(fdat, 4)
      parts.push(chunk('fdAT', fdat))
    }
  }

  parts.push(chunk('IEND', Buffer.alloc(0)))
  return Buffer.concat(parts)
}
