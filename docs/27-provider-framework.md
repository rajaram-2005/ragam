# 27 — Provider framework and native media boundary

> Current architecture: the provider catalogue is for Chat and local Chat runtimes only. Image and Video generation are first-party Klyvaron HSG engines. No external image/video provider, ComfyUI service, Diffusers pipeline, checkpoint downloader or hosted generation API is part of the native generation path.

The current catalogue contains **30 entries**: **8 ready**, **22 gateway_only**, and **0 pending**. 8 ready, 22 individually adapted Chat providers (contract tested; live verification pending), 0 pending.

## Scope and evidence rules

- `ready`: a provider-specific Chat adapter is implemented and contract-tested. It is not evidence of live vendor authentication or live inference.
- `gateway_only`: a provider-specific Chat API contract is routed through the supported compatibility gateway and tested with fixtures. It is not a live verification.
- `pending`: no selectable implementation exists. The current catalogue has zero pending entries.
- **No live provider call was made** for this migration. Fixture tests do not prove account entitlement, service availability, billing or vendor reliability.
- **FreeLLMAPI remains excluded.** It is not an approved provider or fallback.
- Provider selection never substitutes another vendor or model silently.

## Chat and local provider matrix

| Provider | Status | Scope |
|---|---|---|
| `ollama` — Ollama (OpenAI-compatible) | ready | Chat only |
| `llamacpp` — llama.cpp server | ready | Chat only |
| `anthropic` — Anthropic Claude | ready | Chat only |
| `gemini` — Google Gemini | ready | Chat only |
| `cohere` — Cohere | ready | Chat only |
| `azure-openai` — Azure OpenAI | ready | Chat only |
| `vertex` — Google Vertex AI | ready | Chat only |
| `bedrock` — Amazon Bedrock | ready | Chat only |
| `openai` — OpenAI | gateway_only | Chat only |
| `baidu-qianfan` — Baidu Qianfan | gateway_only | Chat only |
| `alibaba-model-studio` — Alibaba Cloud Model Studio | gateway_only | Chat only |
| `openrouter` — OpenRouter | gateway_only | Chat only |
| `mistral` — Mistral AI | gateway_only | Chat only |
| `deepseek` — DeepSeek | gateway_only | Chat only |
| `cerebras` — Cerebras Inference | gateway_only | Chat only |
| `deepinfra` — DeepInfra | gateway_only | Chat only |
| `minimax` — MiniMax | gateway_only | Chat only |
| `siliconflow` — SiliconFlow | gateway_only | Chat only |
| `moonshot` — Moonshot AI (Kimi API) | gateway_only | Chat only |
| `sarvam` — Sarvam AI | gateway_only | Chat only |
| `groq` — Groq | gateway_only | Chat only |
| `together` — Together AI | gateway_only | Chat only |
| `fireworks` — Fireworks AI | gateway_only | Chat only |
| `xai` — xAI | gateway_only | Chat only |
| `perplexity` — Perplexity Router | gateway_only | Chat only |
| `novita` — Novita AI | gateway_only | Chat only |
| `sambanova` — SambaNova | gateway_only | Chat only |
| `huggingface` — Hugging Face Inference Providers | gateway_only | Chat only |
| `vllm` — vLLM (OpenAI-compatible server) | gateway_only | Chat only |
| `localai` — LocalAI | gateway_only | Chat only |

The authoritative descriptors and wire dispatch live in `services/core/src/providers/catalog.mjs` and `services/core/src/providers/wires/index.mjs`. The authentication manifest is derived from that catalogue; it is not a second provider list.

## Native Klyvaron Image and Video

The native Image and Video path uses `services/core/src/klyvaron/hsg/`:

- Image: bounded prompt-to-scene compilation, procedural geometry/materials/lighting, software rasterization and PNG output.
- Video: persistent scene/time sampling, deterministic procedural motion and MP4 encoding.
- Six engine identities are exposed: `klyvaron-lite-image`, `klyvaron-pro-image`, `klyvaron-max-image`, `klyvaron-lite-video`, `klyvaron-pro-video`, and `klyvaron-max-video`.
- Lite/Pro/Max are resource profiles over shared HSG algorithms, not separate trained neural networks.
- No pretrained image/video weights, OSS model runtime, ComfyUI endpoint, Diffusers package, vendor generation API or model downloader is required.
- The semantic compiler is bounded. It is not unrestricted photorealistic image synthesis or general-purpose cinematic text-to-video. Editing, image understanding and video understanding are not currently qualified capabilities.

Legacy image/video model cards and training-run records are retained as historical evidence with `retired_legacy` status. They are not active model manifests and must not be downloaded, loaded or cited as HSG quality evidence.

## Provider fabric Phase 2

The provider fabric adds evidence-aware metadata, capability-aware selection, locality, health, measurement summaries and explicit live-qualification gates to the retained Chat provider set. It does not route Image or Video generation through provider wires.

## Phase 3–9 orchestration

Plugins, MCP, automation and durable orchestration remain separate from model/provider selection. They must preserve the same no-silent-substitution rule, permission boundaries, per-action approval and audit trail.

## Security and connection lifecycle

Provider credentials remain encrypted in the self-hosted vault. Chat API keys, Google service-account credentials and AWS structured credentials use their provider-specific authentication contracts. OpenRouter PKCE is a key-authorization flow, not generic OIDC. No website password, browser cookie or consumer subscription is accepted as an API credential.

## Verification status

- Chat provider adapters: contract/fixture-tested according to the catalogue.
- Live vendor authentication: **0 verified**.
- Live vendor inference: **0 verified**.
- Native HSG Image/Video route integration: tested by the native HSG Core tests; performance qualification is tracked separately in the HSG benchmark evidence.
- Docker/CI and release qualification are recorded by the current PR checks, not inferred from this document.
