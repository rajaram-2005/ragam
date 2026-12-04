# 03 — Provider-by-provider live qualification results

**Current result: 0 live calls. 30 retained Chat providers are BLOCKED pending explicitly authorized live vendor qualification.** There are no pending providers and no Image/Video generation providers in the catalogue. Native HSG Image/Video qualification is separate from provider qualification.

The machine-readable register is [provider-register.json](provider-register.json), generated from `services/core/src/providers/catalog.mjs` and `services/core/src/providers/wires/index.mjs`.

## What is verified

| Check | Scope | Result |
|---|---|---|
| Catalogue validation (30 entries: 8 ready, 22 gateway_only, 0 pending) | Code | **PASS** |
| Provider-specific Chat wire contracts | Local fixtures | **PASS** |
| Credential redaction, endpoint validation, intended-provider routing | Local fixtures | **PASS** |
| Native HSG Image/Video generation | Core tests | **PASS** when all six HSG routes and artifact checks pass |
| Live request per Chat provider | Live vendor | **BLOCKED** — no authorized staging credentials |
| External security scanners | Release environment | See current CI/release evidence; never infer a pass from fixture tests |

## Supported provider scope

The catalogue includes Ollama, llama.cpp, Anthropic, Gemini, Cohere, Azure OpenAI, Vertex, Bedrock, OpenAI, Baidu Qianfan, Alibaba Model Studio, OpenRouter, Mistral, DeepSeek, Cerebras, DeepInfra, MiniMax, SiliconFlow, Moonshot, Sarvam, Groq, Together, Fireworks, xAI, Perplexity, Novita, SambaNova, Hugging Face Inference Providers, vLLM and LocalAI.

ComfyUI, Diffusers and hosted Image/Video generation APIs are not selectable providers. Native HSG generation is independent of the provider catalogue.

## Live qualification procedure

1. Obtain an explicitly authorized test/staging credential (never a production key).
2. Obtain owner authorization for one real Chat request to the provider's documented endpoint.
3. Capture success schema, invalid credential, 429, timeout, network failure, malformed response, retry behaviour, credential non-exposure and intended-provider routing.
4. Mark a provider PASS only when the call log is attached to its `liveCredentialEvidence.callLog`.

Until then, provider entries remain BLOCKED. Contract-tested adapters and isolated-service E2E are not live vendor evidence.
