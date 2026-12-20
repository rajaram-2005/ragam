# 27 — Provider framework and native media boundary

> The catalogue contains **47 entries**: **25 ready adapters** (8 Chat, 11 Image, 6 Video), **22 gateway-only Chat adapters**, and **no pending adapters**. Native Klyvaron HSG is the default Image/Video route. Separately configured modality providers remain available only after explicit selection by the user.
>
> API catalogue summary: **25 ready, 22 individually adapted Chat providers (contract tested; live verification pending), 0 pending**.

## Scope and evidence rules

- `ready`: a provider-specific adapter is implemented and contract-tested against a local fixture. It is not evidence of live vendor authentication, account entitlement, billing status or live inference.
- `gateway_only`: a provider-specific Chat API contract is routed through the supported compatibility transport and tested with fixtures. It is not live verification.
- `pending` remains a defensive validation status for unsupported input; no pending adapter is advertised in the catalogue.
- Chat, Image and Video connections are separate. A model listed for one modality is never assumed to support another.
- Native HSG is the default generation route. A configured Image or Video provider is called only when the user explicitly selects that connection in the corresponding area. There is no automatic cloud fallback or cross-provider substitution.
- Provider tests use synthetic fixtures. **No live provider call was made.** No live vendor account or production API has been used for qualification.
- **FreeLLMAPI remains excluded.** It is not an approved provider or fallback.

## Catalogue inventory

| Modality | Ready | Gateway-only | Pending | Total |
|---|---:|---:|---:|---:|
| Chat and local Chat runtimes | 8 | 22 | 0 | 30 |
| Image generation adapters | 11 | 0 | 0 | 11 |
| Video generation adapters | 5 | 0 | 0 | 5 |
| **All catalogue entries** | **25** | **22** | **0** | **47** |

### Chat and local Chat providers

| Provider | Status |
|---|---|
| `ollama` — Ollama (OpenAI-compatible) | ready |
| `llamacpp` — llama.cpp server | ready |
| `anthropic` — Anthropic Claude | ready |
| `gemini` — Google Gemini | ready |
| `cohere` — Cohere | ready |
| `azure-openai` — Azure OpenAI | ready |
| `vertex` — Google Vertex AI | ready |
| `bedrock` — Amazon Bedrock | ready |
| `openai` — OpenAI | gateway_only |
| `baidu-qianfan` — Baidu Qianfan | gateway_only |
| `alibaba-model-studio` — Alibaba Cloud Model Studio | gateway_only |
| `openrouter` — OpenRouter | gateway_only |
| `mistral` — Mistral AI | gateway_only |
| `deepseek` — DeepSeek | gateway_only |
| `cerebras` — Cerebras Inference | gateway_only |
| `deepinfra` — DeepInfra | gateway_only |
| `minimax` — MiniMax | gateway_only |
| `siliconflow` — SiliconFlow | gateway_only |
| `moonshot` — Moonshot AI (Kimi API) | gateway_only |
| `sarvam` — Sarvam AI | gateway_only |
| `groq` — Groq | gateway_only |
| `together` — Together AI | gateway_only |
| `fireworks` — Fireworks AI | gateway_only |
| `xai` — xAI | gateway_only |
| `perplexity` — Perplexity Router | gateway_only |
| `novita` — Novita AI | gateway_only |
| `sambanova` — SambaNova | gateway_only |
| `huggingface` — Hugging Face Inference Providers | gateway_only |
| `vllm` — vLLM (OpenAI-compatible server) | gateway_only |
| `localai` — LocalAI | gateway_only |

### Image adapters

| Provider ID | Status |
|---|---|
| `openai-images` — OpenAI Images | ready |
| `gemini-images` — Google Gemini Images | ready |
| `stability` — Stability AI | ready |
| `recraft` — Recraft | ready |
| `ideogram` — Ideogram | ready |
| `black-forest-labs` — Black Forest Labs (FLUX) | ready |
| `fal` — fal.ai | ready |
| `replicate` — Replicate | ready |
| `firefly` — Adobe Firefly | ready |
| `comfyui` — ComfyUI (local) | ready |
| `klyvaron-hsg-image` — Klyvaron Native HSG Image | ready |

### Video adapters

| Provider ID | Status |
|---|---|
| `veo` — Google Veo (Gemini API) | ready |
| `runway` — Runway | ready |
| `luma` — Luma AI | ready |
| `fal-video` — fal.ai video | ready |
| `replicate-video` — Replicate video | ready |
| `klyvaron-hsg-video` — Klyvaron Native HSG Video | ready |

### Pending catalogue entry

| Provider ID | Status |
|---|---|

The authoritative descriptors and dispatch live in `services/core/src/providers/catalog.mjs` and `services/core/src/providers/wires/index.mjs`. The authentication manifest is derived from that catalogue; it is not a second provider list.

## Default routing and provider consent

- The authenticated readiness snapshot advertises `klyvaron-native` for Image and Video. The UI selects this route by default.
- The user can choose a separately configured Image or Video connection in that area. The request includes that exact connection ID and a model discovered or declared by that adapter.
- Local-only mode blocks remote media providers. The local ComfyUI adapter is an explicitly configured endpoint; it is never installed or started by Ragam.
- Provider selection is modality-specific. Chat activation does not activate an Image or Video connection.
- Generation jobs record provider, wire, model, route controls and output provenance. The core never retries with a different provider or model.
- Remote media APIs may charge. The user is shown the selected route and must knowingly disable local-only before using remote routes.

## Native Klyvaron Image and Video

The native Image and Video path uses `services/core/src/klyvaron/hsg/`:

- Image: bounded prompt-to-scene compilation, procedural geometry/materials/lighting, software rasterization and PNG output.
- Video: deterministic scene/time sampling, procedural motion and MP4 encoding.
- Six engine identities are exposed: `klyvaron-lite-image`, `klyvaron-pro-image`, `klyvaron-max-image`, `klyvaron-lite-video`, `klyvaron-pro-video`, and `klyvaron-max-video`.
- Lite/Pro/Max are resource profiles over shared HSG algorithms, not separate trained neural networks.
- HSG does not require pretrained image/video weights, a GPU model runtime or a vendor generation service. It is a deterministic procedural renderer, not unrestricted photorealistic image synthesis or general-purpose cinematic text-to-video.
- The committed 3D scene graph (including object transforms and materials) is included in Image generation requests and recorded in job provenance.
- The editable Video timeline is submitted with storyboard requests. HSG currently renders one contiguous visible scene track. Unsupported track types, hidden tracks, gaps, overlaps and excessive clips are rejected instead of silently ignored.
- Image editing, image understanding and video understanding remain unavailable capabilities until a concrete adapter and end-to-end tests qualify them. The UI must not show an enabled action that the backend refuses.

Legacy image/video model cards and training-run records remain historical evidence with `retired_legacy` status. They are not active model manifests and must not be downloaded, loaded or cited as HSG quality evidence.

## Provider fabric Phase 2 and Phase 3–9 orchestration

Provider fabric Phase 2 establishes evidence-backed catalogue, modality-aware routing, health and measurement metadata, explicit egress policy and qualification state. Phase 3–9 orchestration remains a separate capability family for tools, skills, plugins, MCP and approved automation; the phases must not be inferred as model capabilities or used to bypass consent.

The provider fabric adds evidence-aware metadata, modality, locality, health, measurement summaries and explicit live-qualification gates. It does not merge Chat, Image and Video model lists or infer capabilities from a provider name. Plugins, MCP, automation and durable orchestration remain separate from model/provider selection and must preserve per-action approval, provenance and audit trails.

## Security and connection lifecycle

Provider credentials remain encrypted in the self-hosted vault. API keys, Google service-account credentials, AWS structured credentials and Adobe client credentials use their provider-specific authentication contracts. OpenRouter PKCE is a key-authorization flow, not generic OIDC. No website password, browser cookie or consumer subscription is accepted as an API credential. The ComfyUI hardware endpoint returns only sanitised device labels and reported VRAM, not OS details, process arguments or local paths.

## Verification status

- Catalogue integrity: 47 unique descriptors, all with implemented wires.
- Chat adapters: contract/fixture-tested according to the catalogue; no live vendor calls.
- Image and Video adapters: contract/fixture-tested according to the catalogue; live credentials and vendor inference remain unqualified.
- Native HSG Image/Video: Core route and provenance tests; no claim of neural model quality or photorealistic generation.
- Hardware and deployment qualification: separate from adapter contract tests and must be performed on the target installation.

## Universal API rollout

See the [step-by-step rollout](universal-provider-rollout.md) for current evidence.
All 47 universal discovery descriptors expose per-account health and implemented
adapter contracts. All 30 Chat providers have completion/denial/error coverage through both universal
HTTP namespaces and isolated provider peers. The specialized cohort also checks
native SSE termination, usage and cancellation; Bedrock intentionally returns a
buffered final event rather than claiming native token streaming. Explicit native
quota errors are classified separately from rate limits without forwarding raw
vendor messages. All eleven Image and six Video providers now also have dedicated universal HTTP
job/artifact/denial/cancellation/error cohorts. Their delivery hosts receive no API
credentials, redirects/foreign polls are refused, and external approval is bound
to the current connection revision. This completes the 47-provider fixture
matrix, not live vendor or every-model qualification.
No new live vendor qualification, credentials, paid calls or deployments are claimed.
