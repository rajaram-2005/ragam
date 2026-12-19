// First-party native HSG video generation. This is not a vendor transport: the Klyvaron HSG
// engine samples a deterministic scene over time and encodes it to a single-file Motion-JPEG-in-MP4
// with no pretrained weights, GPU runtime or external generation API. It is the default Video
// route; an external Video connection is used only when the user explicitly selects it.
import { failure } from '../../online/failure.mjs'

export const wire = 'klyvaron_hsg_video'
export const credential = 'none'
export const modality = 'video'

// The HSG engine is invoked directly by the Video studio/route. `generate` is provided so the
// capability metadata is honest and the transport contract stays uniform; it delegates to the
// engine, which is contract-tested by the HSG engine and native-video suites.
export async function generate(transport, config, { tier = 'lite', prompt, seed = 0, storyboard, signal } = {}) {
  if (signal?.aborted) throw failure('cancelled', 'Video generation was cancelled.', 499)
  const { generateVideoFile } = await import('../../klyvaron/hsg/video-engine.mjs')
  const result = generateVideoFile({ tier, prompt, seed, storyboard })
  return {
    bytes: result.mp4,
    contentType: result.mimeType || 'video/mp4',
    model: result.modelId,
    revisedPrompt: null,
    usage: null,
    operation: null,
  }
}

// Local job cancellation aborts the shared transport; native work is CPU-bound and bounded.
export const cancellation = true
