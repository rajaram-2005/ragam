// Hybrid Scene Generation — baseline JPEG encoding (Directive §6, Phase 6).
//
// A pure-Node baseline JPEG encoder (4:4:4, no chroma subsampling) used by
// the Klyvaron Video engine to encode each rendered frame as a JPEG. This is
// the per-frame codec for the Motion-JPEG-in-MP4 video output: each frame is
// a complete, standalone JPEG, which is what makes the MP4 a genuine video
// (a sequence of real frames with motion) rather than a still image.
//
// No external image library. Everything is deterministic: the same RGBA
// pixels produce the same JPEG bytes on every run. Uses only Node built-ins.
//
// Implementation: RGB→YCbCr, level shift, forward DCT (separable), standard
// Annex-K quantization, ZigZag scan, and Annex-K Huffman entropy coding.

// --- standard quantization tables (Annex K) -------------------------------

const STANDARD_LUMINANCE_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
]

const STANDARD_CHROMINANCE_QUANT = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
]

// --- standard Huffman tables (Annex K) -----------------------------------

const DC_LUMINANCE_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]
const DC_LUMINANCE_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]

const DC_CHROMINANCE_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]
const DC_CHROMINANCE_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]

const AC_LUMINANCE_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d]
const AC_LUMINANCE_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
]

const AC_CHROMINANCE_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77]
const AC_CHROMINANCE_VALUES = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
]

// --- Huffman code tables -------------------------------------------------

function buildHuffmanTable(bits, values) {
  // Build a map from symbol value → { code, length } using the canonical
  // Huffman code construction (Annex C.2.2).
  const huffSize = []
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < bits[i]; j++) huffSize.push(i + 1)
  }
  const table = new Map()
  let code = 0
  let k = 0
  for (let length = 1; length <= 16; length++) {
    for (let i = 0; i < huffSize.length; i++) {
      if (huffSize[i] === length) {
        table.set(values[k], { code, length })
        code++
        k++
      }
    }
    code <<= 1
  }
  return table
}

const DC_LUMINANCE_TABLE = buildHuffmanTable(DC_LUMINANCE_BITS, DC_LUMINANCE_VALUES)
const DC_CHROMINANCE_TABLE = buildHuffmanTable(DC_CHROMINANCE_BITS, DC_CHROMINANCE_VALUES)
const AC_LUMINANCE_TABLE = buildHuffmanTable(AC_LUMINANCE_BITS, AC_LUMINANCE_VALUES)
const AC_CHROMINANCE_TABLE = buildHuffmanTable(AC_CHROMINANCE_BITS, AC_CHROMINANCE_VALUES)

// --- DCT basis coefficients ---------------------------------------------

const SQRT_1_2 = Math.sqrt(1 / 2)
const COS = []
for (let u = 0; u < 8; u++) {
  for (let x = 0; x < 8; x++) {
    COS[u * 8 + x] = Math.cos((2 * x + 1) * u * Math.PI / 16)
  }
}
const C = []
for (let u = 0; u < 8; u++) C[u] = (u === 0) ? SQRT_1_2 : 1

// --- ZigZag scan order ---------------------------------------------------

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]

// --- bit writer (MSB-first, byte-aligned) --------------------------------

class BitWriter {
  constructor() { this.bytes = []; this.accumulator = 0; this.bitCount = 0 }
  /** Write a Huffman code (MSB-first). */
  writeHuff(code, length) {
    this.accumulator = (this.accumulator << length) | (code & ((1 << length) - 1))
    this.bitCount += length
    while (this.bitCount >= 8) {
      this.bytes.push((this.accumulator >>> (this.bitCount - 8)) & 0xff)
      this.bitCount -= 8
    }
    this.accumulator &= (1 << this.bitCount) - 1
  }
  /** Write a value of `length` bits (MSB-first), no padding. */
  writeBits(value, length) {
    this.writeHuff(value >>> 0, length)
  }
  /** Flush: pad with 1-bits to a byte boundary (JPEG requirement). */
  flush() {
    if (this.bitCount > 0) {
      this.accumulator |= (1 << (8 - this.bitCount)) - 1
      this.bytes.push(this.accumulator & 0xff)
      this.accumulator = 0
      this.bitCount = 0
    }
  }
  toBuffer() { return Buffer.from(this.bytes) }
}

// --- core encoder --------------------------------------------------------

function rgbToYcbcr(pixels, width, height) {
  // 4:4:4 — Y, Cb, Cr each at full resolution.
  const y = new Int16Array(width * height)
  const cb = new Int16Array(width * height)
  const cr = new Int16Array(width * height)
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const r = pixels[p]
    const g = pixels[p + 1]
    const b = pixels[p + 2]
    y[i] = (0.299 * r + 0.587 * g + 0.114 * b) - 128
    cb[i] = (-0.168736 * r - 0.331264 * g + 0.5 * b) - 128
    cr[i] = (0.5 * r - 0.418688 * g - 0.081312 * b) - 128
  }
  return { y, cb, cr }
}

/** Forward DCT of an 8x8 block, returning quantized coefficients in normal order. */
function dctQuantize(block, quantTable) {
  // Separable DCT: row transform then column transform, then quantize.
  const temp = new Float64Array(64)
  const out = new Int16Array(64)
  for (let y = 0; y < 8; y++) {
    const row = y * 8
    for (let u = 0; u < 8; u++) {
      let sum = 0
      for (let x = 0; x < 8; x++) sum += block[row + x] * COS[u * 8 + x]
      temp[row + u] = sum * C[u] * 0.25
    }
  }
  for (let x = 0; x < 8; x++) {
    for (let v = 0; v < 8; v++) {
      let sum = 0
      for (let y = 0; y < 8; y++) sum += temp[y * 8 + x] * COS[v * 8 + y]
      const idx = v * 8 + x
      out[idx] = Math.round(sum * C[v] * 0.25 / quantTable[idx])
    }
  }
  return out
}

function encodeBlock(block, quantTable, dcTable, acTable, prevDc, writer) {
  const coeffs = dctQuantize(block, quantTable)
  // DC coefficient: differential + Huffman.
  const dc = coeffs[0]
  const diff = dc - prevDc
  let absDiff = diff < 0 ? -diff : diff
  let size = 0
  while (absDiff) { size++; absDiff >>= 1 }
  writer.writeHuff(dcTable.get(size).code, dcTable.get(size).length)
  if (size > 0) writer.writeBits(diff < 0 ? (diff - 1) >>> (32 - size) : diff >>> (32 - size), size)

  // AC coefficients: ZigZag scan, run-length + Huffman.
  let run = 0
  for (let k = 1; k < 64; k++) {
    const zigIdx = ZIGZAG[k]
    const value = coeffs[zigIdx]
    if (value === 0) { run++; continue }
    while (run > 15) {
      const rle = acTable.get(0xf0)
      writer.writeHuff(rle.code, rle.length)
      run -= 16
    }
    let absValue = value < 0 ? -value : value
    let acSize = 0
    while (absValue) { acSize++; absValue >>= 1 }
    const symbol = (run << 4) | acSize
    const huff = acTable.get(symbol)
    writer.writeHuff(huff.code, huff.length)
    if (acSize > 0) writer.writeBits(value < 0 ? (value - 1) >>> (32 - acSize) : value >>> (32 - acSize), acSize)
    run = 0
  }
  if (run > 0) {
    const eob = acTable.get(0x00)
    writer.writeHuff(eob.code, eob.length)
  }
  return dc
}

// --- marker segments -----------------------------------------------------

function writeDqt(writer, table, id) {
  const data = Buffer.alloc(64 + 1)
  data[0] = id
  for (let i = 0; i < 64; i++) data[1 + i] = table[ZIGZAG[i]]
  writeMarkerSegment(writer, 0xdb, data)
}

function writeDht(writer, table, bits, values, classId, tableId) {
  const data = Buffer.alloc(2 + 16 + values.length)
  data[0] = (classId << 4) | tableId
  for (let i = 0; i < 16; i++) data[1 + i] = bits[i]
  for (let i = 0; i < values.length; i++) data[17 + i] = values[i]
  writeMarkerSegment(writer, 0xc4, data)
}

function writeMarkerSegment(writer, marker, data) {
  const length = Buffer.alloc(2)
  length.writeUInt16BE(data.length + 2, 0)
  writer.bytes.push(0xff, marker)
  writer.bytes.push(...data)
}

/**
 * Encode an RGBA pixel buffer to a baseline JPEG file buffer (4:4:4).
 *
 * @param {Uint8ClampedArray|Uint8Array} pixels RGBA buffer, length w*h*4
 * @param {number} width
 * @param {number} height
 * @param {number} [quality] 1–100 (default 85); scales the quantization tables
 * @returns {Buffer} a baseline JPEG file
 */
export function encodeJpeg(pixels, width, height, quality = 85) {
  if (!pixels || pixels.length !== width * height * 4) {
    throw new Error('pixels must be an RGBA buffer of width*height*4 bytes')
  }
  const q = Math.max(1, Math.min(100, Math.floor(quality)))
  const scale = q < 50 ? (5000 / q) : (200 - 2 * q)
  const qtableLum = STANDARD_LUMINANCE_QUANT.map((v) => Math.max(1, Math.round((v * scale) / 100)))
  const qtableChrom = STANDARD_CHROMINANCE_QUANT.map((v) => Math.max(1, Math.round((v * scale) / 100)))

  const { y, cb, cr } = rgbToYcbcr(pixels, width, height)

  const writer = new BitWriter()
  writer.bytes.push(0xff, 0xd8) // SOI

  // APP0 / JFIF
  const jfif = Buffer.alloc(15)
  jfif.writeUInt16BE(16, 0)
  jfif.write('JFIF\0', 2, 'ascii')
  jfif[7] = 1; jfif[8] = 1 // version 1.1
  jfif[9] = 0 // no density units
  jfif.writeUInt16BE(1, 10) // x density
  jfif.writeUInt16BE(1, 12) // y density
  writeMarkerSegment(writer, 0xe0, jfif)

  writeDqt(writer, qtableLum, 0)
  writeDqt(writer, qtableChrom, 1)

  // SOF0: baseline, 3 components (Y, Cb, Cr), 4:4:4.
  const sof = Buffer.alloc(8 + 3 * 3)
  sof.writeUInt16BE(8 + 3 * 3 + 2, 0)
  sof[2] = 8 // precision 8 bits
  sof.writeUInt16BE(height, 3)
  sof.writeUInt16BE(width, 5)
  sof[7] = 3 // 3 components
  sof[8] = 1; sof[9] = 0x11; sof[10] = 0 // Y, sampling 1x1, quant table 0
  sof[11] = 2; sof[12] = 0x11; sof[13] = 1 // Cb, sampling 1x1, quant table 1
  sof[14] = 3; sof[15] = 0x11; sof[16] = 1 // Cr, sampling 1x1, quant table 1
  writeMarkerSegment(writer, 0xc0, sof)

  writeDht(writer, DC_LUMINANCE_TABLE, DC_LUMINANCE_BITS, DC_LUMINANCE_VALUES, 0, 0)
  writeDht(writer, DC_CHROMINANCE_TABLE, DC_CHROMINANCE_BITS, DC_CHROMINANCE_VALUES, 1, 0)
  writeDht(writer, AC_LUMINANCE_TABLE, AC_LUMINANCE_BITS, AC_LUMINANCE_VALUES, 1, 0)
  writeDht(writer, AC_CHROMINANCE_TABLE, AC_CHROMINANCE_BITS, AC_CHROMINANCE_VALUES, 1, 1)

  // SOS
  const sos = Buffer.alloc(6 + 2 * 3)
  sos.writeUInt16BE(6 + 2 * 3 + 2, 0)
  sos[2] = 3
  sos[3] = 1; sos[4] = 0x00 // Y, DC table 0, AC table 0
  sos[5] = 2; sos[6] = 0x11 // Cb, DC table 0, AC table 1
  sos[7] = 3; sos[8] = 0x11 // Cr, DC table 0, AC table 1
  sos[9] = 0; sos[10] = 63; sos[11] = 0 // spectral selection 0..63, successive 0
  writeMarkerSegment(writer, 0xda, sos)

  // Entropy-coded data: scan each 8x8 block of each component in raster order.
  let prevDcY = 0, prevDcCb = 0, prevDcCr = 0
  const blocksX = Math.ceil(width / 8)
  const blocksY = Math.ceil(height / 8)
  const block = new Float64Array(64)

  const encodeComponent = (component, quantTable, dcTable, acTable, prev) => {
    let dc = prev
    for (let by = 0; by < blocksY; by++) {
      for (let bx = 0; bx < blocksX; bx++) {
        let idx = 0
        for (let y = 0; y < 8; y++) {
          const py = by * 8 + y
          if (py >= height) { block.fill(0); } else {
            for (let x = 0; x < 8; x++) {
              const px = bx * 8 + x
              block[idx++] = px < width ? component[py * width + px] : 0
            }
          }
        }
        dc = encodeBlock(block, quantTable, dcTable, acTable, dc, writer)
      }
    }
    return dc
  }

  prevDcY = encodeComponent(y, qtableLum, DC_LUMINANCE_TABLE, AC_LUMINANCE_TABLE, prevDcY)
  prevDcCb = encodeComponent(cb, qtableChrom, DC_CHROMINANCE_TABLE, AC_CHROMINANCE_TABLE, prevDcCb)
  prevDcCr = encodeComponent(cr, qtableChrom, DC_CHROMINANCE_TABLE, AC_CHROMINANCE_TABLE, prevDcCr)

  writer.flush()
  writer.bytes.push(0xff, 0xd9) // EOI
  return Buffer.from(writer.bytes)
}
