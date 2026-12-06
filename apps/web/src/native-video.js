// Narrow decoder for Core's own silent HSG Motion-JPEG container, not a
// general MP4 parser or transcoder. Only used with first_party_hsg provenance.
export const NATIVE_VIDEO_MAX_BYTES = 64 * 1024 * 1024
export function nativeVideoFrames(input, durationSeconds) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.length < 24 || bytes.length > NATIVE_VIDEO_MAX_BYTES) throw Error('Native clip preview is limited to 64 MiB. Download the original instead.')
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 600) throw Error('Native clip duration is unavailable or exceeds the bounded preview.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let payload = null, hasBrand = false
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw Error('Truncated native clip container.')
    const size = view.getUint32(offset), type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    if (size < 8 || offset + size > bytes.length) throw Error('Unsupported native clip container layout.')
    if (type === 'ftyp') hasBrand = true
    if (type === 'mdat') { if (payload) throw Error('Multiple media chunks are unsupported in native preview.'); payload = bytes.subarray(offset + 8, offset + size) }
    offset += size
  }
  if (!hasBrand || !payload?.length) throw Error('No native frame payload was found.')
  const frames = []
  for (let offset = 0; offset < payload.length;) {
    if (payload[offset] !== 0xff || payload[offset + 1] !== 0xd8) throw Error('Native media payload is not a JPEG frame sequence.')
    let end = offset + 2
    // Core's JPEG encoder emits no embedded thumbnails and byte-stuffs entropy
    // marker bytes. Each complete sample ends at the next unstuffed EOI marker.
    while (end + 1 < payload.length && !(payload[end] === 0xff && payload[end + 1] === 0xd9)) end++
    if (end + 1 >= payload.length) throw Error('Truncated native JPEG frame.')
    frames.push(payload.subarray(offset, end + 2)); offset = end + 2
    if (frames.length > 1000) throw Error('Native clip preview is limited to 1,000 frames.')
  }
  if (!frames.length) throw Error('No native frames were found.')
  return { frames, durationSeconds, fps: frames.length / durationSeconds }
}

export async function readNativeVideoResponse(response) {
  if (!response.ok) throw Error('Could not read the stored native video. Download or refresh the job explicitly.')
  const declared = Number(response.headers.get('content-length'))
  if (declared > NATIVE_VIDEO_MAX_BYTES) throw Error('Native clip preview is limited to 64 MiB. Download the original instead.')
  const reader = response.body?.getReader()
  if (!reader) throw Error('This browser cannot stream the native preview. Download the original instead.')
  const chunks = []; let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > NATIVE_VIDEO_MAX_BYTES) throw Error('Native clip preview is limited to 64 MiB. Download the original instead.')
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
  const bytes = new Uint8Array(length); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return bytes
}
