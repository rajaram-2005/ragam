// First-party native HSG image generation. This is not a vendor transport: the Klyvaron HSG
// engine compiles a prompt to a deterministic scene and rasterises it to PNG with no pretrained
// weights, GPU runtime or external generation API. It is the default Image route; an external
// Image connection is used only when the user explicitly selects it.
import { failure } from '../../online/failure.mjs'

export const wire = 'klyvaron_hsg_image'
export const credential = 'none'
export const modality = 'image'

// The HSG engine is invoked directly by the Image studio/route. `generate` is provided so the
// capability metadata is honest and the transport contract stays uniform; it delegates to the
// engine, which is contract-tested by the HSG engine and native-image suites.
export async function generate(transport, config, { tier = 'lite', prompt, seed = 0, scene, signal } = {}) {
  if (signal?.aborted) throw failure('cancelled', 'Image generation was cancelled.', 499)
  const { generateImagePng } = await import('../../klyvaron/hsg/image-engine.mjs')
  const result = generateImagePng({ tier, prompt, seed, scene })
  return {
    bytes: result.png,
    contentType: 'image/png',
    model: result.modelId,
    revisedPrompt: null,
    usage: null,
    operation: null,
  }
}

// Local job cancellation aborts the shared transport; native work is CPU-bound and bounded.
export const cancellation = true
