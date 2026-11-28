# 27 — Universal provider framework: audit, catalogue, and what is actually reachable

> **Model archive notice:** model-training, weight, evaluation and release statements below describe historical experiments or plans only. Matching payloads are absent from this checkout; these records do not establish any current model release. Active Klyvaron uses deterministic model-independent processing, with Lite/Pro/Max as resource/workflow profiles.

The master directive of 2026-10-17 asks for a universal provider architecture, a real Image and
Video pipeline, first-party Klyvaron integrations, memory and skills, adaptation, emotional
intelligence and Plugins/MCP — twelve phases, each independently testable. This page records the
audit that preceded the work, the provider framework built in this increment, and the honest status
of every other part.

> **Architecture override (2026-10-17): online-first.** RAGAM requires connectivity for its primary
> AI functionality. Offline operation, strict-offline mode and OS-level network isolation are **not**
> product requirements or completion criteria, and no longer appear in the remaining-work list.
> Local runtimes stay as optional self-hosted integrations. The security controls that remain —
> egress filtering, redirect refusal, exact-origin allowlists, timeouts and credential encryption —
> exist to make online requests safe, not to make the product offline.

**Status vocabulary.** Every claim below is exactly one of: *implemented and tested*, *implemented,
awaiting live credentials*, *hardware-dependent*, *partially implemented*, *planned*, *unsupported*.
A catalogue entry is never evidence of support; the provider matrix in §4 says which providers have
a tested code path and which merely speak a wire format this build implements.

---

## 1. Repository audit (phase 0)

Baseline before this increment: branch `arena/68ef18d8-ragam` at `ec3f42b` (release 0.2.0), core
**809** tests, web **92**, fabric **814**, all green in CI; docs 46. The working tree was clean.

What exists, read rather than assumed:

| Area | Where | What it is |
|---|---|---|
| Product surface | `apps/web/src/areas.js` | Exactly five areas — Chat, Image, Video, Plugins, MCP — asserted by `structure.test.mjs` |
| HTTP surface | `services/core/src/online/app.mjs` | One server, session-gated after `/api/auth`; `/api/providers` is the installation's *single* connection |
| Transport | `services/core/src/online/gateway.mjs` | One OpenAI-compatible client: no redirects, DNS/IP filtering, deadlines, size bounds, SSE parsing, cancellation |
| Credentials | `services/core/src/online/store.mjs` | AES-256-GCM at `0600`, master key beside it; `public()` returns no secret |
| Adaptive core | `services/core/src/adaptive/*` | Provider *fabric* (capability tags, probing, eligibility), router, loop, verification — a library, not wired to routes |
| Media | `services/core/src/media/*` | Byte validation, job queue, and the Phase 8 workflow that measures an artifact before describing it — no provider |
| Safety | `mcp/authority.mjs`, `policy/*` | Provenance, authority minted only from a user turn, egress policy, offline guard |
| Packs | `services/core/src/packs/*` | Industry restrictions that can only narrow |

**Findings that shaped this increment.**

1. **The product has one provider slot, not a provider system.** `PROVIDER_ROUTES` has three
   entries, all speaking the same wire. That is honest and well tested, and it is not a universal
   architecture. Adding twenty adapters behind it without a capability model would produce twenty
   ways to overclaim.
2. **There are already two provider vocabularies** — `router/registry.mjs` (model metadata) and
   `adaptive/providers.mjs` (runtime fabric). A third would be a duplicate. The new catalogue is
   therefore *descriptive metadata about vendors*, and it composes with both: it does not open
   sockets, and the fabric remains the only thing that probes.
3. **No image or video adapter exists in any form.** The Image and Video areas refuse with their own
   limitation codes. Nothing in this increment changes that, and §5 says so per provider.
4. **Nothing has ever been called live.** The sandbox reaches `github.com`, `codeload.github.com`,
   `api.github.com`, `registry.npmjs.org`, `pypi.org` and `files.pythonhosted.org`; vendor APIs are
   not reachable from it, and no credentials exist for them.
5. **FreeLLMAPI remains excluded**, and the exclusion is tested rather than remembered
   (`test/provider-framework.test.mjs`).

---

## 2. Traceability

| Master-prompt requirement | Status | Where |
|---|---|---|
| Five areas, no sixth | implemented and tested | `areas.js`, `structure.test.mjs` |
| Provider registry with capability metadata | **implemented and tested** | `providers/catalog.mjs`, `test/provider-framework.test.mjs` |
| Capability-based routing with explainable refusals | **implemented and tested** | `providers/select.mjs` |
| Error normalisation, retry classification, redaction | **implemented and tested** | `providers/errors.mjs` |
| Provider setup UI (credentials, test, model list) | implemented for the two built-in local runtimes, every `ready` catalogue wire, and custom endpoints; each wire publishes its own endpoint hint and controls | `ProviderSettings.jsx`, `test/online.test.mjs`, `test/online-wires.test.mjs`, `test/online-media-wires.test.mjs` |
| Capability matrix in the UI | **implemented and tested (read-only)** | `ProviderCatalogue.jsx`, `test/render.test.mjs` |
| Catalog API | **implemented and tested** | `GET /api/providers/catalog` |
| Direct per-vendor adapters | **implemented and contract-tested for twenty-two individually adapted Chat providers, six other native chat wires, nine cloud image wires, ComfyUI and five video wires**; no vendor called live | `providers/wires/*.mjs`, `test/provider-adapters.test.mjs`, `test/online-wires.test.mjs`, `test/online-media-wires.test.mjs`; ComfyUI now has a direct, fixture-tested local image adapter; Diffusers remains `pending` until a concrete local service is selected |
| Universal Chat adapters | implemented and contract-tested; awaiting authorized live qualification | §4 — each audited provider has a distinct wire adapter and live status remains pending |
| Image generation | **implemented and tested for OpenAI Images, Gemini Images, Stability AI, Recraft, Ideogram, FLUX, fal.ai, Replicate, Adobe Firefly and ComfyUI**; editing planned | `providers/wires/*-images.mjs`, `/api/image/*`, `test/online-image.test.mjs`, `test/online-media-wires.test.mjs`; no vendor called live |
| Video generation, async jobs, cancellation | **implemented and tested for Google Veo, Runway, Luma, fal.ai video and Replicate video** | `providers/wires/*-video.mjs`, `/api/video/*`, `test/online-video.test.mjs`, `test/online-media-wires.test.mjs`; no vendor called live |
| Klyvaron Lite/Pro/Max runtime adapters | partially implemented | docs/24: two Lite artifacts released, Pro/Max unbuilt |
| Klyvaron Image / Video registries | planned | docs/22 records the modality roles; no weights exist |
| Persistent memory, provenance, deletion | implemented and tested (product routes; the layered fabric remains a library) | `/api/memory` in `context-routes.mjs`; `memory/store.mjs` |
| Versioned skills, permissions, rollback | **implemented and tested (reviewed procedures and measured comparison)**; execution of declared permissions remains a library | `/api/skills` and `/measure` in `context-routes.mjs`, `skills/product.mjs`, `skills/measure.mjs` |
| Experience-driven adaptation, regression gates | implemented and tested (library) | `adaptive/loop.mjs`, `adaptive/episodes.mjs` |
| Response styles (user-chosen) | **implemented and tested (product surface)** | `/api/styles` in `context-routes.mjs`, `online/styles.mjs`, `test/online-styles.test.mjs`; the state *estimator* remains a library in `adaptive/wording.mjs` |
| Plugins and MCP least privilege | **implemented and tested, with product routes and the Plugins/MCP areas** | `plugins/*`, `mcp/*`, `/api/plugins`, `/api/mcp`, `test/online-mcp.test.mjs` |
| Safe egress (SSRF, private addresses, redirects, origins) | **implemented and tested** | `online/gateway.mjs`, `policy/egress.mjs`; security controls, **not** an offline product mode |
| Live-provider verification | not possible here | no credentials, vendor hosts unreachable |

The library rows are not a dismissal: those modules have acceptance tests and records in
[docs/25](25-adaptive-intelligence.md). What they do not have is a product route, and the release
note says so.

---

## 3. The provider framework

One provider catalogue and an adapter registry with a distinct module for each vendor contract; no vendor socket in the adapters (the guarded transport lives in `online/gateway.mjs`).

**`providers/catalog.mjs` — what exists, and what this build can prove.** Each descriptor carries an
id, label, category, wire format, auth kind, a documentation URL, a free-text note, an egress policy,
and a status:

| Status | Meaning | What it may claim |
|---|---|---|
| `ready` | a tested code path reaches it (the two built-in local runtimes against a local server; every native chat, image and video wire against a contract fixture) | capabilities whose evidence is a test in this repository |
| `gateway_only` | legacy status for these twenty-two provider-specific Chat adapters; see `integrationType`, `adapterStatus`, and `liveVerification` | no provider-level capability claim; model-level metadata is retained separately and is unknown when absent |
| `pending` | it needs a wire adapter this build does not have | nothing; it is refused by selection |

Validation is the enforcement: a `ready` entry whose capability is backed by a vendor document
rather than a test fails the build; a capability with no evidence source fails; an unknown field
fails, which is also how a credential is kept out of a descriptor (there is no field for one).

**`providers/select.mjs` — a decision, with reasons.** Requirements (capabilities, minimum context,
whether the request leaves the machine) are checked against the catalogue. Every candidate that does
not qualify is returned with a code and a sentence; there is no "best available". A caller-supplied
offline policy still refuses a remote request before any candidate is considered — that is a library
guarantee for embedders, not a product mode. An unrecorded context limit does not satisfy a stated
minimum.

**`providers/errors.mjs` — one failure shape that cannot leak.** Status codes map to stable codes,
retryability is decided by code rather than by optimism, `Retry-After` is honoured and bounded, and
the message is redacted against six credential shapes before it is returned. A 429 whose body says
the account is out of credit is a quota failure, not a rate limit, because the advice differs.

**What is wired into the product.** `GET /api/providers/catalog` (session-gated, no credentials, no
model list) answers with the report and the descriptors; Provider Settings renders it as a
read-only matrix with three sentences and no controls.

---

## 4. Provider matrix

**23 ready, 22 individually adapted Chat providers (contract tested; live verification pending), 1 pending**

`gateway_only` in the legacy status field means the provider is selectable through a tested adapter,
but not live-qualified. The separate `integrationType` column distinguishes native vendor API,
OpenAI-compatible API, and gateway-routed API. Fixture tests are not vendor calls. Per-model
capabilities come only from provider model metadata; unknown stays unknown. Streaming/vision/tools
are not inferred from a text-completion success. For Sarvam, the Chat endpoint marks
`api-subscription-key` required and the same page's authentication section offers API-key-header
**or** Bearer auth. Ragam uses only the documented API-key-header option; its adapter does not
send Bearer. Its model list is deployment-specific and live verification has not been performed. Baidu Qianfan's API reference documents [`GET /v2/models`](https://cloud.baidu.com/doc/qianfan-api/s/Dmba8k71y) and `POST /v2/chat/completions`; its adapter uses the returned `type` and `status` fields to exclude non-Chat and explicitly offline entries.

| Provider | Status | Integration type | Wire | Auth | Adapter status | Live verification | Capabilities evidenced | Documentation |
|---|---|---|---|---|---|---|---|---|
| `ollama` — Ollama (OpenAI-compatible) | ready | — | openai_chat | bearer | contract_tested | not_performed | streaming:test<br>cancellation:test | [docs](https://github.com/ollama/ollama/blob/main/docs/openai.md) |
| `llamacpp` — llama.cpp server | ready | — | openai_chat | bearer | contract_tested | not_performed | streaming:test<br>cancellation:test | [docs](https://github.com/ggml-org/llama.cpp/blob/master/examples/server/README.md) |
| `anthropic` — Anthropic Claude | ready | — | anthropic_messages | x_api_key | contract_tested | not_performed | streaming:test | [docs](https://docs.anthropic.com/en/api/messages) |
| `gemini` — Google Gemini | ready | — | gemini_generate | x_api_key | contract_tested | not_performed | streaming:test | [docs](https://ai.google.dev/api/generate-content) |
| `cohere` — Cohere | ready | — | cohere_chat | bearer | contract_tested | not_performed | streaming:test | [docs](https://docs.cohere.com/reference/chat) |
| `azure-openai` — Azure OpenAI | ready | — | azure_openai | x_api_key | contract_tested | not_performed | streaming:test | [docs](https://learn.microsoft.com/en-us/azure/foundry/openai/api-version-lifecycle) |
| `vertex` — Google Vertex AI | ready | — | gcp_vertex | gcp_adc | contract_tested | not_performed | streaming:test | [docs](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/locations) |
| `bedrock` — Amazon Bedrock | ready | — | aws_bedrock | aws_sigv4 | contract_tested | not_performed | cancellation:test | [docs](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html) |
| `openai` — OpenAI | gateway_only | native-vendor | openai_chat | bearer | contract_tested | pending | — | [docs](https://developers.openai.com/api/reference/chat-completions/overview) |
| `baidu-qianfan` — Baidu Qianfan | gateway_only | openai-compatible | baidu_qianfan_chat | bearer | contract_tested | pending | — | [docs](https://cloud.baidu.com/doc/qianfan-api/s/3m7of64lb) |
| `alibaba-model-studio` — Alibaba Cloud Model Studio | gateway_only | openai-compatible | alibaba_model_studio_chat | bearer | contract_tested | pending | — | [docs](https://help.aliyun.com/en/model-studio/compatibility-of-openai-with-dashscope) |
| `openrouter` — OpenRouter | gateway_only | gateway-routed | openrouter_chat | bearer | contract_tested | pending | — | [docs](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request) |
| `mistral` — Mistral AI | gateway_only | openai-compatible | mistral_chat | bearer | contract_tested | pending | — | [docs](https://docs.mistral.ai/api/endpoint/chat/) |
| `deepseek` — DeepSeek | gateway_only | openai-compatible | deepseek_chat | bearer | contract_tested | pending | — | [docs](https://api-docs.deepseek.com/api/create-chat-completion/) |
| `cerebras` — Cerebras Inference | gateway_only | openai-compatible | cerebras_chat | bearer | contract_tested | pending | — | [docs](https://inference-docs.cerebras.ai/api-reference/chat-completions) |
| `deepinfra` — DeepInfra | gateway_only | openai-compatible | deepinfra_chat | bearer | contract_tested | pending | — | [docs](https://docs.deepinfra.com/api-reference/introduction) |
| `minimax` — MiniMax | gateway_only | openai-compatible | minimax_chat | bearer | contract_tested | pending | — | [docs](https://platform.minimax.io/docs/api-reference/text-openai-api) |
| `siliconflow` — SiliconFlow | gateway_only | openai-compatible | siliconflow_chat | bearer | contract_tested | pending | — | [docs](https://docs.siliconflow.com/en/api-reference/models/get-model-list) |
| `moonshot` — Moonshot AI (Kimi API) | gateway_only | openai-compatible | moonshot_chat | bearer | contract_tested | pending | — | [docs](https://platform.kimi.ai/docs/api/chat) |
| `sarvam` — Sarvam AI Open-Source Models | gateway_only | openai-compatible | sarvam_chat | api_subscription_key | contract_tested | pending | — | [docs](https://docs.sarvam.ai/api-reference/chat/chat-completions-v2) |
| `groq` — Groq | gateway_only | openai-compatible | groq_chat | bearer | contract_tested | pending | — | [docs](https://console.groq.com/docs/api-reference) |
| `together` — Together AI | gateway_only | openai-compatible | together_chat | bearer | contract_tested | pending | — | [docs](https://docs.together.ai/reference/chat-completions) |
| `fireworks` — Fireworks AI | gateway_only | openai-compatible | fireworks_chat | bearer | contract_tested | pending | — | [docs](https://docs.fireworks.ai/api-reference/post-chatcompletions) |
| `xai` — xAI | gateway_only | native-vendor | xai_responses | bearer | contract_tested | pending | — | [docs](https://docs.x.ai/developers/rest-api-reference/inference/responses) |
| `perplexity` — Perplexity Router | gateway_only | gateway-routed | perplexity_router | bearer | contract_tested | pending | — | [docs](https://docs.perplexity.ai/api-reference/gateway-chat-completions-post) |
| `novita` — Novita AI | gateway_only | openai-compatible | novita_chat | bearer | contract_tested | pending | — | [docs](https://docs.novita.ai/api-reference/model-apis-llm-create-chat-completion) |
| `sambanova` — SambaNova | gateway_only | openai-compatible | sambanova_chat | bearer | contract_tested | pending | — | [docs](https://docs.sambanova.ai/docs/api-reference/chat-completions/create-chat-based-completion) |
| `huggingface` — Hugging Face Inference Providers | gateway_only | gateway-routed | huggingface_chat | bearer | contract_tested | pending | — | [docs](https://huggingface.co/docs/inference-providers/tasks/chat-completion) |
| `vllm` — vLLM (OpenAI-compatible server) | gateway_only | openai-compatible | vllm_chat | bearer | contract_tested | pending | — | [docs](https://docs.vllm.ai/en/latest/serving/online_serving/) |
| `localai` — LocalAI | gateway_only | openai-compatible | localai_chat | bearer | contract_tested | pending | — | [docs](https://localai.io/docs/features/openai-functions/) |
| `openai-images` — OpenAI Images | ready | — | openai_images | bearer | contract_tested | not_performed | image_generation:test | [docs](https://developers.openai.com/api/reference/resources/images/methods/generate) |
| `gemini-images` — Google Gemini Images | ready | — | gemini_images | x_api_key | contract_tested | not_performed | image_generation:test | [docs](https://ai.google.dev/gemini-api/docs/image-generation) |
| `stability` — Stability AI | ready | — | stability_images | bearer | contract_tested | not_performed | image_generation:test | [docs](https://platform.stability.ai/docs/api-reference) |
| `recraft` — Recraft | ready | — | recraft_images | bearer | contract_tested | not_performed | image_generation:test | [docs](https://www.recraft.ai/docs/api-reference/endpoints) |
| `ideogram` — Ideogram | ready | — | ideogram_images | x_api_key | contract_tested | not_performed | image_generation:test | [docs](https://developer.ideogram.ai/ideogram-api/api-overview) |
| `black-forest-labs` — Black Forest Labs (FLUX) | ready | — | bfl_images | x_api_key | contract_tested | not_performed | image_generation:test | [docs](https://docs.bfl.ai/quick_start/generating_images) |
| `fal` — fal.ai | ready | — | fal_images | bearer | contract_tested | not_performed | image_generation:test | [docs](https://docs.fal.ai/model-apis/model-endpoints/queue) |
| `replicate` — Replicate | ready | — | replicate_images | bearer | contract_tested | not_performed | image_generation:test | [docs](https://replicate.com/docs/reference/http) |
| `firefly` — Adobe Firefly | ready | — | firefly_images | oauth2 | contract_tested | not_performed | image_generation:test | [docs](https://developer.adobe.com/firefly-services/docs/firefly-api/) |
| `comfyui` — ComfyUI (local) | ready | — | comfyui_images | none | contract_tested | not_performed | image_generation:test | [docs](https://docs.comfy.org/development/comfyui-server/comms_routes) |
| `veo` — Google Veo (Gemini API) | ready | — | gemini_veo | x_api_key | contract_tested | not_performed | video_generation:test | [docs](https://ai.google.dev/gemini-api/docs/veo) |
| `runway` — Runway | ready | — | runway_video | bearer | contract_tested | not_performed | video_generation:test | [docs](https://docs.dev.runwayml.com/) |
| `luma` — Luma AI | ready | — | luma_video | bearer | contract_tested | not_performed | video_generation:test | [docs](https://docs.lumalabs.ai/docs/video-generation) |
| `fal-video` — fal.ai video | ready | — | fal_video | bearer | contract_tested | not_performed | video_generation:test | [docs](https://docs.fal.ai/model-apis/model-endpoints/queue) |
| `replicate-video` — Replicate video | ready | — | replicate_video | bearer | contract_tested | not_performed | video_generation:test | [docs](https://replicate.com/docs/reference/http) |
| `diffusers` — Diffusers (local) | pending | — | — | bearer | not_implemented | not_performed | — | [docs](https://huggingface.co/docs/diffusers/index) |
`gateway_only` is retained for catalogue compatibility: each of the twenty-two rows has a dedicated provider adapter and contract fixtures. The status does not imply a successful vendor call or live qualification. This catalogue is not an exhaustive inventory of every provider worldwide: it includes integrations only where this build has a documented request and model-discovery contract. Consumer apps and products without an official documented API are not represented as supported APIs. New rows are added in audited batches; absence from this table is not a claim that a provider has no API.

### 4.1 Universal Chat adapters (Step 2)

The audited provider-specific Chat set is `openai`, `alibaba-model-studio`, `openrouter`, `mistral`,
`deepseek`, `cerebras`, `deepinfra`, `minimax`, `siliconflow`, `moonshot`, `sarvam`, `groq`,
`together`, `fireworks`, `xai`, `perplexity`, `novita`, `sambanova`, `huggingface`, `vllm`, and `localai`.
FreeLLMAPI is excluded. Each module implements its own model-list parser, request endpoint and
error normalization, while all requests still pass through the shared DNS/SSRF, redirect, timeout,
size-limit, and cancellation transport.

| Integration class | Providers | Contract distinction |
|---|---|---|
| Native vendor API | OpenAI, xAI | OpenAI Chat Completions; xAI Responses API with `response.output_text.delta` streaming and completed-response validation |
| OpenAI-compatible API | Alibaba Model Studio, Mistral, DeepSeek, Cerebras, DeepInfra, MiniMax, SiliconFlow, Moonshot AI (Kimi), Sarvam AI, Groq, Together, Fireworks, Novita, SambaNova, vLLM, LocalAI | Provider-specific paths, model-list response shapes and metadata; local servers remain optional and require explicit trusted origins |
| Gateway-routed API | OpenRouter, Perplexity Router, Hugging Face Inference Providers | Routed model ids and endpoints are retained verbatim; routing/provider behavior is model-dependent |

Alibaba Model Studio, OpenRouter, Mistral, DeepSeek, Cerebras, DeepInfra, MiniMax, SiliconFlow,
Moonshot AI, Sarvam AI, Groq, Together, Fireworks, xAI, Perplexity, Novita, SambaNova,
Hugging Face, vLLM and LocalAI have separate wire modules under
`services/core/src/providers/wires/`; OpenAI's existing wire gained model metadata and normalized
error support. Fireworks model discovery uses its account-scoped control-plane path and therefore
requires a separate non-secret Account ID setting; changing it counts as a destination change and
requires re-entering the API key. xAI is not sent an invented Chat Completions request. Perplexity
uses `/v1/models` and `/router/v1/chat/completions` as separately documented paths.

Model-list metadata is stored separately from the public string-id model list. Documented model
modalities and context windows are retained when present; unsupported/unreported properties remain
`unknown`. The Chat route currently exposes text completion only, so tools and structured output are
shown as `not_exposed_by_ragam`. A model-list success does not set its inference marker, and one
successful inference does not prove streaming or any other capability. No model is substituted on
an endpoint error, unavailable id or failed stream.

`test/provider-adapters.test.mjs` exercises request construction, model parsing, text and SSE paths,
capability unknowns, Fireworks configuration and negative error mapping across the individually adapted providers.
`test/provider-adapters-integration.test.mjs` drives owner-protected model refresh and Chat through
the shared gateway using a deterministic local HTTP fixture. These are **contract/regression tests,
not live tests**. No live vendor call was made; the sandbox has no authorized vendor credentials and
provider hosts are outside its network allowlist.

`ready` for the native adapters (six chat shapes, ten image shapes and five video shapes) means the
same thing it means for the two built-in local runtimes: a code path this repository exercises against a fixture.
It does **not** mean the vendor was called. The nine cloud image adapters, the local ComfyUI adapter and five video adapters are contract-tested
in `test/online-media-wires.test.mjs`, which also drives the Image and Video routes through a local
vendor fixture; no vendor host has been contacted. Their request shapes are not interchangeable — auth
header, submit/poll contract and result shape all differ — so each has its own adapter. The different chat shapes compared here illustrate the same rule; the existing native chat adapters are detailed in §4.2:

| Difference | Anthropic Messages | Gemini generateContent |
|---|---|---|
| Auth | `x-api-key` | `x-goog-api-key` |
| Version header | `anthropic-version: 2023-06-01` (required) | none |
| Model location | body | path (`models/{model}:generateContent`) |
| System prompt | top-level `system` string | `systemInstruction.parts` |
| Assistant role | `assistant` | `model` |
| Stream completion | `message_stop` event | end of body (no sentinel) |
| Token fields | `input_tokens` / `output_tokens` | `promptTokenCount` / `candidatesTokenCount` |

`pending` adapters are refused by name — `adapter_pending` — even if a vendor documents the
capability.

### 4.2 Other native chat adapters

Each is a wire of its own — request shape, credential chain and completion signal — rather than
another compatibility shim. All four are contract-tested against local fixtures that return the
published response shapes, and **no vendor has been called live**.

| Wire | Request | Credential | Streaming | What is genuinely different |
|---|---|---|---|---|
| `cohere_chat` | `POST {base}/v2/chat`, `GET {base}/v1/models` | `Authorization: Bearer` | typed SSE, `content-delta` through `message-end` | model discovery is paginated (`next_page_token`, 100 per page); the system prompt is a `system` message, not a separate field |
| `azure_openai` | `POST {base}/openai/v1/chat/completions`, `GET {base}/openai/v1/models` | `api-key` header | OpenAI SSE with `[DONE]` | no `api-version` (the v1 API); the selected id is the **deployment name**, sent in `model`, not a model name in a path |
| `gcp_vertex` | `POST {base}/v1/projects/{p}/locations/{l}/publishers/google/models/{m}:generateContent` | service-account JSON → RS256 JWT assertion → OAuth access token | `:streamGenerateContent?alt=sse` | the token is exchanged once per credential and cached by audience; discovery uses the v1beta1 publisher-model list because v1 has no list method |
| `aws_bedrock` | `POST {base}/model/{id}/converse`, `GET {control}/foundation-models` | IAM access key JSON, SigV4 | **not implemented** — `ConverseStream` is a binary event stream, not SSE | model metadata lives on a different host (`bedrock.` rather than `bedrock-runtime.`); inference profiles are listed separately and a permission gap there does not hide the foundation models |

**Credentials are still one encrypted string per connection.** The store does not gain a schema-3
with a second secret field. A structured credential is a JSON document — the service-account file,
or `{accessKeyId, secretAccessKey, sessionToken?, region?}` — validated by its wire and **compacted
before sealing**, so an unusable document fails at save time in front of the person who pasted it,
and what is encrypted is one line. `public()` returns the credential *kind*
(`api_key`, `service_account`, `aws_credentials`), never a value; Provider Settings renders a
password field for a key and a text area for a document.

**Signing is checked, not asserted.** `wires/sigv4.mjs` implements the canonical request, the
credential scope and the date → region → service → `aws4_request` key chain, and a contract test
reproduces AWS's published worked example byte for byte (signature
`5d672d79…f2b5d7`). Reversing that chain still produces a plausible signature, which is exactly why
the vector, not a self-consistency check, is the test.

**What remains unproven.** A key that works, a deployment that exists, a model that is enabled for
the project and a quota that allows the request. The catalogue's `ready` means "a tested code path",
and the notes on every native entry say that no live call has been made.

---

## 5. Image and video

Ten image wires (nine cloud providers plus ComfyUI) and five video wires are **implemented and tested** against documented response
shapes. No vendor has been called live: vendor hosts are unreachable from the build sandbox and no
credentials exist for them.

| Area | Capability | Status | What happens today |
|---|---|---|---|
| Image | text-to-image through OpenAI Images, Gemini Images, Stability AI, Recraft, Ideogram, FLUX, fal.ai, Replicate, Adobe Firefly and ComfyUI | **implemented and tested** | Cloud wires return validated bytes under their documented contracts. ComfyUI uses the stock checkpoint/text-encode/sampler/decode/save graph, polls history with a bounded wait and retrieves only an `output` file through its configured origin. `POST /api/image/generate` persists the job and artifact; no server or checkpoint is installed by Ragam. Provider-specific cancellation is not attempted because ComfyUI's interrupt endpoint is global and could cancel another user's work. OpenAI Images remains preferred when configured; otherwise the first configured image connection is used |
| Video | text-to-video through Google Veo, Runway, Luma, fal.ai video and Replicate video | **implemented and tested** | `POST /api/video/generate` queues a job (202); each wire implements its provider's own submit/poll contract (operation name, task id, generation id, fal queue request or Replicate prediction), polls with a bounded cancellable loop, downloads the clip without the key when the host differs from the API origin, and the Core validates the MP4 container before storing it. `POST /api/video/jobs/<id>/cancel` aborts the live request and, where the provider documents it, issues a best-effort provider-side cancel |
| Image | edit, variations, mask, history beyond the job list | planned | Those routes do not exist; the Image area cannot send them and the adapters cannot fake them |
| Video | image-to-video, extension, storyboard or edit | planned | Every video adapter sends a text prompt only |
| Image | Diffusers (local) | pending | No standard HTTP inference API exists for the Diffusers Python library itself; Ragam refuses the placeholder rather than inventing an endpoint or installing/downloading weights |
| Media | provider-published geometry controls | implemented per wire | The wire publishes `SIZES`, `ASPECT_RATIOS` and `RESOLUTIONS`; an empty list means the adapter deliberately offers no such control. Replicate image and video, for example, publish no common size or geometry input, so the UI hides the field and the adapter sends only the documented `prompt` |

The `media/workflow.mjs` measurement layer is used by both paths for container checks and digests,
and its tests remain the check on what "validated" means. The media wires share a prompt cap of 4,000
characters (some providers allow more; this product caps what it will send), a 24 MB image
ceiling, a 96 MB video ceiling, strict base64 decoding and container sniffing. A response with
only a URL, a non-image payload, a truncated base64 value or a container whose bytes do not
re-encode is `invalid_completion` — never a broken image in the browser.

The video wire adds the asynchronous half: an operation name is the only thing the start call
returns, the poll is bounded and cancellable, and the finished file is downloaded as bytes. The
credential is sent only to the API origin; a file URI on another public HTTPS host is fetched
without it, and a redirect is refused. Duration is measured from the MP4's own `moov/mvhd` box, not
copied from a provider claim. A still image, a stub or a truncated container fails
`assertGenuineVideo` and never becomes a `<video>`.

**Provenance is part of the artifact.** Every job stores the prompt, the provider and model, the
size or aspect ratio/resolution that was requested, the measured duration (video), the byte length
and SHA-256 digest, and the revised prompt when the vendor returns one. The area renders a result
only for a job whose state is `succeeded` and whose artifact the Core validated. A failed or
cancelled job stays visible with its reason and has no media element.

## 6. Klyvaron

- **Lite** has two released artifacts, both trained here and recorded with digests
  ([docs/08](08-aetheris-lite.md), [docs/24](24-own-models.md)).
- **Pro and Max** have no weights. Their `backend`, `train`, `evaluate` and `release` steps are open
  in `klyvaron/plan.mjs`; the plan reports them as open rather than as pending.
- **Klyvaron Image and Video** have modality *roles* in `klyvaron/architecture.mjs` and no
  artifacts. No model card claims one. There is no registry for them yet, because a registry of
  models that do not exist would be a fiction with good formatting.

### 6.1 Product tiers in the online build

The online entry sells **Lite, Pro and Max as product tiers**, and says so in the payload rather
than only in the documentation. `GET /api/klyvaron` returns:

```
{ product: 'klyvaron', independentWeights: false, revision,
  note: 'Klyvaron Lite, Pro and Max are product tiers, not first-party model weights. …',
  tiers: [{ id, label, intent,
            presets: { chat|image|video: { configured, connectionId, provider, wire, model,
                                           provenance } } }] }
```

- A preset is a **pointer** to a saved connection and a model that connection already listed. It
  holds no credential; the connection names the secret.
- `provenance` is `{ kind: 'third_party_api', providerId, provider, wire, model,
  firstPartyWeights: false, training: 'none_by_this_project', statement }`. The fields are
  machine-readable so a later view cannot drop the disclosure while keeping the tier name.
- `PUT /api/klyvaron/{lite|pro|max}` is owner-only and validates the tier, the modality, that the
  connection is saved and configured, that the wire serves that modality, and that the model is on
  the connection's tested list (`model_unlisted`, 409). Changing a preset bumps the store revision,
  so the next chat re-asks for consent to the destination it will actually use.
- `DELETE /api/klyvaron/{tier}/{modality}` clears one preset and leaves the connection and its key
  untouched.
- A request carrying `tier` resolves **before** model selection: an unconfigured tier is
  `klyvaron_tier_unconfigured` (409) and is never silently replaced by the active connection's
  model. A chat request may also carry `authorization.providerId`; a mismatch is
  `consent_provider_mismatch` (409) rather than a redirect.
- Image and video jobs record `params.tier` and `params.provenance` beside the prompt, provider
  and model. Chat responses carry `klyvaron: { tier, provenance }`, or `null` when no tier was used.
- Provider Settings renders the panel: each row names the provider and model that will serve the
  tier, shows the provenance sentence, and offers only the connections and models the server
  already validated. Before the read resolves it says so instead of showing a tier it cannot name.

What this is **not:** it is not a family of pretrained models, not fine-tuning, and not a claim that
a tier's name describes a capability the underlying vendor model lacks. The local artifacts in
documents 08 and 24 remain the only Klyvaron weights that exist, and the online build does not load
them.

---

## 7. Security posture for an online-first product

Online-first does not mean unrestricted network access. What is proven by tests: the gateway's
DNS/IP filtering and redirect refusal, the exact-origin allowlist for private or plain-HTTP
destinations, per-request deadlines and size bounds, CSRF and origin checks on mutations, credential
encryption at rest, and that no catalogue descriptor can carry a secret. These controls exist to make
an outbound request to a chosen provider safe; they are not an offline mode.

The legacy egress guard and its `strict_offline` policy remain in the repository for the retained
local service and for embedders that request them, and its tests still pass. They are no longer a
product requirement, a completion criterion, or a gate on any phase (the 2026-10-17 override above).
No OS-level network isolation is claimed, and none is needed: the product is expected to be online.

---

## 8. Saved connections and identity lifecycle (store schema 4)

The store keeps **multiple isolated provider accounts**, not one credential slot per vendor:

\`\`\`
{ schema: 4, revision, active, connections: {
    [connectionId]: {
      id, providerId, account, baseUrl, key, oauth,
      models, modelDetails, selectedModel, verified, checkedAt
    }
} }
\`\`\`

- **Provider id and connection id are distinct.** A provider can have many named accounts, for example
  \`azure-openai-personal\` and \`azure-openai-work\`. Each account has its own endpoint, encrypted
  credential, refresh state, model selection and audit trail. Activating one account does not replace
  another. Earlier schema versions are migrated on open.
- **Secret material is encrypted at rest.** API keys, OAuth access tokens, refresh tokens, OAuth
  client secrets and structured cloud credentials are sealed with AES-256-GCM. The public settings
  response contains account metadata and boolean credential state only; it never returns tokens or
  ciphertext.
- **OIDC is a server-owned authorization-code flow.** The Core performs discovery against an
  operator-allow-listed issuer and endpoint hosts, requires S256 PKCE, and uses a one-time state,
  nonce and HttpOnly browser-binding cookie. ID tokens are signature-checked against JWKS and their
  issuer, audience, expiry and nonce are validated before a connection is stored. Discovery and
  token calls reject redirects and untrusted hosts.
- **Refresh is per connection and single-flight.** Expiring access tokens are refreshed before a
  provider request. New access and rotated refresh tokens are encrypted and persisted before the
  waiting requests continue. Returned scope sets cannot exceed the originally accepted grant.
  Refresh failure is returned to the request; it is never silently replaced with an API key.
- **Host CLI acquisition is supported for three cloud paths.** Vertex AI uses Google Application
  Default Credentials (\`gcloud\`), Bedrock uses temporary credentials exported by an AWS SSO profile
  (\`aws\`), and Azure OpenAI can acquire a resource token through Microsoft Azure CLI (\`az\`).
  The corresponding CLI must already be installed and signed in on the machine running Core. Core
  stores only the short-lived acquired credential encrypted and renews it through that CLI. It does
  not collect browser passwords, cookies or static IAM keys.
- **Credential sharing is an identity-and-scope decision.** The share-check requires the same
  provider account, verified issuer, subject and audience, with requested scopes as a subset of the
  saved grant. A \`true\` result is an eligibility check, not a token-copy or token-downscoping API:
  bearer tokens are not duplicated into a broader or differently addressed connection.
- **Authentication probes are non-generative.** They use GET-only identity/resource or model-catalogue
  endpoints. They report which independent endpoint authenticated and never make an inference call.
  Live inference qualification is a separate owner action: it first refreshes the model catalogue,
  then sends one short fixed prompt only when both \`runInference: true\` and
  \`confirmProviderCharges: true\` are supplied. A per-account cooldown limits chargeable checks.
- **Disconnect distinguishes local removal from vendor revocation.** If the OIDC issuer publishes an
  RFC 7009 revocation endpoint, Core attempts revocation before deleting local credentials and
  returns the exact result. If no endpoint exists or the attempt fails, local credentials are still
  removed and the UI directs the owner to the provider portal. Google/AWS/Entra CLI sign-out is not
  automatic: those sessions may be shared by unrelated workloads on the Core host. Removing an API
  key also cannot revoke it at the vendor; the owner must delete it in that provider's console.

The OIDC implementation is generic and configuration-driven, but **only catalogue providers that
explicitly declare \`oauthFlow: oidc_authorization_code\` can start it**. Azure OpenAI is the currently
enabled built-in OIDC integration; API-key providers remain API-key providers unless their official
API supports an appropriate user-consent flow and its metadata is audited. Adobe Firefly's service
credential is not silently treated as an interactive OIDC sign-in.

OIDC settings are supplied only to the Core process. For Azure OpenAI, set
\`AETHERIS_PUBLIC_URL\` and
\`AETHERIS_OAUTH_AZURE_OPENAI_{ISSUER,CLIENT_ID,CLIENT_SECRET,AUDIENCE,SCOPES,API_BASE_URL}\`
as shown in \`.env.example\`. Register the exact callback URL
\`https://<public-host>/api/provider-auth/callback\` with the identity provider. Keep
\`TRUSTED_ISSUER_HOSTS\`, \`TRUSTED_ENDPOINT_HOSTS\` and resource-probe hosts exact and minimal. The
client secret is optional only for an identity provider which explicitly advertises public-client
authentication; otherwise a supported confidential-client method is required. Never set these as
frontend \`VITE_*\` values.

Routes (session-gated; connection mutations and qualification are installation-owner-only):

| Route | Meaning |
|---|---|
| \`GET /api/providers\` | List saved accounts and active connection, never credential material |
| \`POST /api/providers/:providerId/oauth/start\` | Begin S256 PKCE/OIDC account linking |
| \`GET /api/provider-auth/callback\` | Validate the one-use callback and persist encrypted tokens |
| \`POST /api/providers/:providerId/auth/cli\` | Acquire a credential using the configured host CLI |
| \`POST /api/providers/:connectionId/auth/test\` | Run independent GET-only authentication probes |
| \`POST /api/providers/:connectionId/auth/share-check\` | Enforce exact identity/audience and scope-subset eligibility |
| \`POST /api/providers/:connectionId/qualify\` | Catalogue check by default; fixed inference only with explicit charge consent |
| \`DELETE /api/providers/:connectionId\` | Attempt advertised vendor revocation, then remove local secrets and report outcome |
| \`PUT /api/providers/:connectionId\` | Save that account's API-key connection |
| \`POST /api/providers/:connectionId/test\` | Refresh the selected account's model catalogue |
| \`PUT /api/providers/active\` | Switch active connection without rewriting credentials |

## 9. Known limitations of this increment

- **No live provider call was made.** "Implemented, awaiting live credentials" is the ceiling for
  every vendor outside the two built-in local runtimes and the eight contract-tested native adapters.
- **Eight native adapters exist, and none has been called live.** Anthropic Messages, Gemini
  generateContent, Cohere Chat v2, Azure OpenAI v1, Vertex AI, Bedrock Converse, OpenAI Images, Gemini Images and
  Google Veo are contract-tested against local fixtures that return the published response shapes. A key that is
  valid, a model that exists and a quota that allows the request are all still unverified; the
  matrix and `docs/03` say so.
- **Bedrock does not stream in this build.** `ConverseStream` returns
  `application/vnd.amazon.eventstream`; the transport parses SSE. The stream endpoint therefore
  returns that provider's answer in one `done` event, and no `delta` frames are fabricated.
- **Vertex accepts a service-account JSON, not an express-mode API key.** The service-account
  chain is the one Vertex documents for a project principal; express mode is a separate, narrower
  surface and is not implemented.
- **Azure discovery is a model list, not a deployment list.** Azure exposes deployment listing only
  through the ARM management plane; the data-plane `/openai/v1/models` response is the resource's
  models. The v1 chat API names the **deployment** in `model`, so the connection needs a deployment
  whose name matches the selected id. The hint in Provider Settings says this, and a missing
  deployment fails with Azure's own not-found error rather than being silently substituted.
- **ComfyUI has a direct local image adapter; Diffusers remains `pending`.** The ComfyUI wire lists
  installed checkpoints, reads `/system_stats` for the connected service's device/backend/VRAM
  report, submits a stock workflow, waits for history within a bounded deadline and validates bytes
  downloaded from an output record. The hardware report is informational, not a checkpoint-fit
  benchmark or Klyvaron qualification. It requires a user-run ComfyUI service on an origin explicitly
  trusted by Core; Ragam does not install it or its checkpoints. It does not call the global
  interrupt endpoint, which could cancel another user's work. Diffusers is a Python library without
  a standard HTTP inference API, so it remains refused until a concrete service is selected rather
  than being wired to an invented contract.
- **Video is five vendors and one prompt mode.** Text-to-video through Veo, Runway, Luma, fal.ai
  video and Replicate video is implemented. There is no image-to-video, extension, storyboard or
  edit route.
- **A restart interrupts an in-flight video.** The queue persists terminal records and marks a job
  interrupted mid-render as `failed` with `interrupted`; it does not resume a provider operation
  whose name was not durably stored. A completed clip and its record survive a restart.
- **Video downloads follow one redirect rule and no others.** The gateway refuses redirects for
  every adapter. Google's file URI is fetched directly; an underlying storage redirect would fail
  honestly rather than being followed.
- **Image generation has ten providers and no image editing.** Text-to-image through OpenAI Images,
  Gemini Images, Stability, Recraft, Ideogram, FLUX, fal.ai, Replicate, Firefly and ComfyUI is implemented.
  There is no inpainting, mask, variation or upscale route. The Image area says which connection it
  used and never presents a stored sample.
- **Gemini Images and Gemini chat share an API key shape, not a connection.** They are separate
  catalogue entries with separate saved keys; saving one does not make the other available, and the
  image route picks a connection by the wire's modality.
- **Images are generated once per job; retries are explicit.** A failed job is a record with an
  error, not a background retry loop. Deleting a job removes the record and the stored bytes.
- **A catalogue id is usable when its wire is implemented and its status is not `pending`.** All
  43 registered wires are implemented, so the twenty-four `ready` entries and the twenty-two
  `gateway_only` entries can be saved.
- **The UI cannot configure a pending provider.** That is deliberate: a control that cannot work is
  a claim that it can.
- **A style is a preference, never an inference.** The chat route reads the stored value or sends
  no style instruction; it does not inspect the message for a mood. The estimator in
  `adaptive/wording.mjs` still exists as a library and is not reachable from chat.
- **The style audit reads the reply text, not the model's intent.** It finds the listed patterns;
  it cannot prove a sentence has no manipulative effect. A soft finding is returned with a warning
  and the answer is shown unchanged; a claim of consciousness, dependence, manipulation, invented
  emotional history or an inferred sensitive attribute is refused and discarded. There is no
  automatic retry, so the user chooses whether to try again.
- **The style preference is per account, not per conversation.** Changing it applies to the next
  message; earlier turns are not re-rendered.
- **A measurement is only as good as its cases.** The route accepts up to five cases and scores
  them by phrases the caller supplied; it cannot judge an answer, and one sample is one sample. It
  records latency and tokens but makes no claim about quality beyond those checks. A measurement
  never changes a state or a version; promotion stays a separate review.

## 10. Remaining work, ranked

1. A live verification run for every native adapter: one real request each, recorded with date,
   model and response digest. Until then their status means "tested code path", not "verified
   vendor".
2. Bedrock streaming through the AWS event-stream framing, if the product needs it; until then the
   limitation is stated rather than hidden.
3. A live verification run for each image and video adapter: one paid generation each, recorded
   with date, model, prompt digest and response digest. Until then every media entry means "tested
   code path".
4. Image editing (mask, variation, upscale) and image-to-video; both are absent routes, not
   unfinished adapters.
5. Resume of an in-flight video operation after a restart, if the product needs it; until then the
   interruption is recorded rather than hidden.
6. Live provider health checks and usage accounting surfaced in the five areas. Phase 2 adds a contract-tested fabric snapshot and a fail-closed live-qualification gate; it does not perform a live health probe.
7. Product routes for the adaptive core's measured loop, which remains a library; the style
   estimator is deliberately not one of them.

## 11. Tests

```
npm run test:core                      # includes test/provider-framework.test.mjs
node --test services/core/test/online.test.mjs          # 29 tests, including schema 2
node --test services/core/test/online-runtimes.test.mjs # 10 tests
node --test services/core/test/online-wires.test.mjs      # 20 contract tests, six native chat wires plus SigV4
node --test services/core/test/online-media-wires.test.mjs # 12 contract tests, ten image and five video wires
node --test services/core/test/online-image.test.mjs    # 9 tests, the OpenAI image wire and the durable job path
node --test services/core/test/online-gemini-images.test.mjs # 3 tests, the Gemini image wire and the same job path
node --test services/core/test/online-video.test.mjs    # 9 tests, Veo polling, download policy and cancellation
node --test services/core/test/online-skills.test.mjs   # 9 tests, install, review, versions and chat selection
node --test services/core/test/online-styles.test.mjs   # 8 tests, preferences, instructions, audit and refusal
node --test services/core/test/online-skill-measure.test.mjs # 6 tests, deterministic comparison and honest verdicts
node --test services/core/test/provider-framework.test.mjs
node --test services/core/test/orchestration.test.mjs # 8 Phase 3–9 local workflow tests
npm run test:web                       # includes the catalogue and saved-connection renders
```

## 12. Provider fabric Phase 2 — local-only evidence

`services/core/src/providers/fabric.mjs` adds a versioned provider fabric snapshot to `/api/ready`. It
normalizes provider errors through `providers/errors.mjs`, separates provider, endpoint and model ids in
model-discovery metadata, records explicit local/cloud state, computes caller-supplied p50/p95 latency
and cost-per-success without inventing missing values, reuses `selectProvider` for explainable routing,
and exposes an opt-in live-qualification gate that fails closed without explicit consent, credentials,
connectivity and an implemented wire.

Evidence state for this phase is **implemented, contract-tested, not live-verified**. The snapshot has
no credential value, raw endpoint, model weight, weight download, provider call, health probe or
quality benchmark result. A catalogue row is not implementation proof; a fixture is not live
verification. `services/core/test/provider-fabric.test.mjs` and the `/api/ready` regression test pin
these boundaries.
