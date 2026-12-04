# 31 — Provider landscape and cost boundary

RAGAM's catalogue contains **46 entries**: **23 ready adapters**, **22 gateway-only Chat adapters**, and **1 pending entry**. The ready set is 8 Chat providers/local runtimes, 10 Image adapters and 5 Video adapters. Contract/fixture status does not mean the vendor was contacted, the user has account access, or an account is free.

The Recommended label in Provider Settings is a curated navigation aid across a curated set of 45 Chat/Image/Video/local entries, not a live verification, quality/reliability ranking, capability guarantee, or price endorsement. All 46 catalogue entries remain available according to the authoritative status and modality; the pending Diffusers entry stays visible but cannot be connected.

**Self-hosted runtimes for Chat:** Ollama, llama.cpp, vLLM, and LocalAI. ComfyUI is a separate explicitly configured local Image adapter.

## Chat

Eight direct/local Chat routes are marked ready: Ollama, llama.cpp, Anthropic Claude, Gemini, Cohere, Azure OpenAI, Vertex AI and Bedrock. Twenty-two additional providers use individually adapted gateway-only Chat API contracts, including OpenAI, OpenRouter, Hugging Face Inference Providers, Baidu Qianfan, Alibaba Cloud Model Studio, Sarvam AI, SiliconFlow and SambaNova. Chat model selection is separate from Image and Video model selection.

## Image

The catalogue retains these generation adapters: OpenAI Images, Gemini Images, Stability AI, Recraft, Ideogram, Black Forest Labs/FLUX, fal.ai, Replicate, Adobe Firefly and local ComfyUI. ComfyUI is an optional operator-configured local endpoint; Ragam does not install ComfyUI or download checkpoints.

## Video

The catalogue retains Google Veo, Runway, Luma AI, fal.ai Video and Replicate Video adapters. These are long-running model-specific task contracts; supported controls are shown only when a particular adapter documents them.

## Native Klyvaron media and route choice

Klyvaron Image and Video use first-party procedural HSG engines in Core as the default route. HSG has six Lite/Pro/Max resource-profile identities, uses bounded prompt-to-scene compilation and procedural rendering, and does not require pretrained generative weights. It is not an unrestricted photorealistic image model or general cinematic text-to-video model.

The user can explicitly select a configured Image or Video provider in that area's route selector. The selected connection ID, wire and model are sent to Core. Local-only mode blocks remote media providers. No Chat connection is reused for Image or Video, and no provider/model is substituted automatically. Media jobs record the exact route and output provenance.

Image editing, image understanding and video understanding are not currently qualified capabilities. The UI and backend must continue to report them as unavailable until real modality-specific adapters, validation and end-to-end tests exist.

## Pending adapters

Diffusers remains a pending catalogue entry because no selectable adapter is implemented in this build. It is not configured, downloaded or used as a fallback.

## Cost and verification

Remote API usage can incur provider charges, rate limits, data retention and account eligibility rules. A consumer subscription does not imply API access or a free API tier. Check each provider's current official pricing, terms, data controls and quotas before connecting it.

Fixture tests prove the repository's request/response contracts only. They do not prove live authentication, provider uptime, quality, pricing, quota, billing or production performance. No live provider call was made. No live vendor call is claimed by this catalogue.
