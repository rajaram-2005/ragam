# Provider Connection Center — implementation report

**Status: implemented increment with deterministic fixture coverage; the complete master directive is NOT DONE.**

- Branch: `arena/fdbc3a7c-ragam`
- Base/HEAD commit: `fc6bb764a3e4e064f7172d0604adbba1d0fc1a6c`; implementation is an uncommitted working-tree patch.
- Catalogue entries: 46; adapter-backed entries: 45; pending: 1. Counts derive from the registry.
- Browser authorization: one provider-specific OpenRouter PKCE key flow implemented/fixture-tested; **zero live OAuth verifications**. This is not a generic standard OAuth/OIDC implementation.
- Existing server-to-server OAuth: Adobe Firefly client credentials and Google Vertex service-account JWT exchange retained/hardened, not a browser sign-in.
- API-key-only primary classifications: 36; service-account: 1; manually configured AWS structured credentials: 1; client credentials: 1. OpenRouter additionally supports manual key entry. Five local endpoints use their existing optional/no-key contracts.
- **Real vendor APIs tested: 0. Live-authentication verified: 0. Live-inference verified: 0.** No vendor credentials were supplied or charges authorized.

## Implementation

- Searchable responsive Center from the normal Provider Settings entry, with advanced/custom settings retained.
- Central auth manifest derived from existing descriptors/wires; all evidence preserved, Diffusers refused.
- Encrypted multi-provider credentials, validated structured inputs, replacement/deletion, private permissions and backup/restart fixture coverage.
- Explicit credential/endpoint/discovery/inference stages, normalized errors, bounded checks, rate/owner/CSRF controls, independent modality preferences.
- Qualified OpenRouter state+S256 flow with independent callback binding, revalidated owner session, expiry/replay/revision guards and fixed redirect.
- OpenRouter independent key check, safe usage/expiry snapshot; Adobe independent non-inference token exchange.
- Adobe/Vertex cache credential isolation, expiry, concurrency deduplication and invalidation.
- Local endpoint timeout configuration without changing existing SSRF/trusted-origin policies.

## Provider-by-provider primary authentication classification

Classifications describe this increment's implemented setup workflow; they do not deny vendor-supported alternatives that are not qualified here. A documentation/portal link is not evidence of live authentication. Existing adapter fixtures are not live qualification.

| ID | Provider | Classification | Models source | Official setup/docs | Evidence |
|---|---|---|---|---|---|
| `ollama` | Ollama (OpenAI-compatible) | `local_endpoint` | provider_endpoint | [Official documentation](https://github.com/ollama/ollama/blob/main/docs/openai.md) | Existing adapter fixtures; live unverified |
| `llamacpp` | llama.cpp server | `local_endpoint` | provider_endpoint | [Official documentation](https://github.com/ggml-org/llama.cpp/blob/master/examples/server/README.md) | Existing adapter fixtures; live unverified |
| `anthropic` | Anthropic Claude | `api_key_required` | provider_endpoint | [Official documentation](https://docs.anthropic.com/en/api/messages) | Existing adapter fixtures; live unverified |
| `gemini` | Google Gemini | `api_key_required` | provider_endpoint | [Official documentation](https://ai.google.dev/api/generate-content) | Existing adapter fixtures; live unverified |
| `cohere` | Cohere | `api_key_required` | provider_endpoint | [Official documentation](https://docs.cohere.com/reference/chat) | Existing adapter fixtures; live unverified |
| `azure-openai` | Azure OpenAI | `api_key_required` | provider_endpoint | [Official documentation](https://learn.microsoft.com/en-us/azure/foundry/openai/api-version-lifecycle) | Existing adapter fixtures; live unverified |
| `vertex` | Google Vertex AI | `service_account_required` | provider_endpoint | [Official documentation](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/locations) | Existing adapter fixtures; live unverified |
| `bedrock` | Amazon Bedrock | `manual_configuration` | provider_endpoint | [Official documentation](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html) | Existing adapter fixtures; live unverified |
| `openai` | OpenAI | `api_key_required` | provider_endpoint | [Official documentation](https://developers.openai.com/api/reference/chat-completions/overview) | Existing adapter fixtures; live unverified |
| `baidu-qianfan` | Baidu Qianfan | `api_key_required` | provider_endpoint | [Official documentation](https://cloud.baidu.com/doc/qianfan-api/s/3m7of64lb) | Existing adapter fixtures; live unverified |
| `alibaba-model-studio` | Alibaba Cloud Model Studio | `api_key_required` | provider_endpoint | [Official documentation](https://help.aliyun.com/en/model-studio/compatibility-of-openai-with-dashscope) | Existing adapter fixtures; live unverified |
| `openrouter` | OpenRouter | `oauth_supported` | provider_endpoint | [Official documentation](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request) | Existing adapter fixtures; live unverified |
| `mistral` | Mistral AI | `api_key_required` | provider_endpoint | [Official documentation](https://docs.mistral.ai/api/endpoint/chat/) | Existing adapter fixtures; live unverified |
| `deepseek` | DeepSeek | `api_key_required` | provider_endpoint | [Official documentation](https://api-docs.deepseek.com/api/create-chat-completion/) | Existing adapter fixtures; live unverified |
| `cerebras` | Cerebras Inference | `api_key_required` | provider_endpoint | [Official documentation](https://inference-docs.cerebras.ai/api-reference/chat-completions) | Existing adapter fixtures; live unverified |
| `deepinfra` | DeepInfra | `api_key_required` | provider_endpoint | [Official documentation](https://docs.deepinfra.com/api-reference/introduction) | Existing adapter fixtures; live unverified |
| `minimax` | MiniMax | `api_key_required` | provider_endpoint | [Official documentation](https://platform.minimax.io/docs/api-reference/text-openai-api) | Existing adapter fixtures; live unverified |
| `siliconflow` | SiliconFlow | `api_key_required` | provider_endpoint | [Official documentation](https://docs.siliconflow.com/en/api-reference/models/get-model-list) | Existing adapter fixtures; live unverified |
| `moonshot` | Moonshot AI (Kimi API) | `api_key_required` | provider_endpoint | [Official documentation](https://platform.kimi.ai/docs/api/chat) | Existing adapter fixtures; live unverified |
| `sarvam` | Sarvam AI Open-Source Models | `api_key_required` | provider_endpoint | [Official documentation](https://docs.sarvam.ai/api-reference/chat/chat-completions-v2) | Existing adapter fixtures; live unverified |
| `groq` | Groq | `api_key_required` | provider_endpoint | [Official documentation](https://console.groq.com/docs/api-reference) | Existing adapter fixtures; live unverified |
| `together` | Together AI | `api_key_required` | provider_endpoint | [Official documentation](https://docs.together.ai/reference/chat-completions) | Existing adapter fixtures; live unverified |
| `fireworks` | Fireworks AI | `api_key_required` | provider_endpoint | [Official documentation](https://docs.fireworks.ai/api-reference/post-chatcompletions) | Existing adapter fixtures; live unverified |
| `xai` | xAI | `api_key_required` | provider_endpoint | [Official documentation](https://docs.x.ai/developers/rest-api-reference/inference/responses) | Existing adapter fixtures; live unverified |
| `perplexity` | Perplexity Router | `api_key_required` | provider_endpoint | [Official documentation](https://docs.perplexity.ai/api-reference/gateway-chat-completions-post) | Existing adapter fixtures; live unverified |
| `novita` | Novita AI | `api_key_required` | provider_endpoint | [Official documentation](https://docs.novita.ai/api-reference/model-apis-llm-create-chat-completion) | Existing adapter fixtures; live unverified |
| `sambanova` | SambaNova | `api_key_required` | provider_endpoint | [Official documentation](https://docs.sambanova.ai/docs/api-reference/chat-completions/create-chat-based-completion) | Existing adapter fixtures; live unverified |
| `huggingface` | Hugging Face Inference Providers | `api_key_required` | provider_endpoint | [Official documentation](https://huggingface.co/docs/inference-providers/tasks/chat-completion) | Existing adapter fixtures; live unverified |
| `vllm` | vLLM (OpenAI-compatible server) | `local_endpoint` | provider_endpoint | [Official documentation](https://docs.vllm.ai/en/latest/serving/online_serving/) | Existing adapter fixtures; live unverified |
| `localai` | LocalAI | `local_endpoint` | provider_endpoint | [Official documentation](https://localai.io/docs/features/openai-functions/) | Existing adapter fixtures; live unverified |
| `openai-images` | OpenAI Images | `api_key_required` | provider_endpoint | [Official documentation](https://developers.openai.com/api/reference/resources/images/methods/generate) | Existing adapter fixtures; live unverified |
| `gemini-images` | Google Gemini Images | `api_key_required` | provider_endpoint | [Official documentation](https://ai.google.dev/gemini-api/docs/image-generation) | Existing adapter fixtures; live unverified |
| `stability` | Stability AI | `api_key_required` | adapter_catalogue | [Official documentation](https://platform.stability.ai/docs/api-reference) | Existing adapter fixtures; live unverified |
| `recraft` | Recraft | `api_key_required` | adapter_catalogue | [Official documentation](https://www.recraft.ai/docs/api-reference/endpoints) | Existing adapter fixtures; live unverified |
| `ideogram` | Ideogram | `api_key_required` | adapter_catalogue | [Official documentation](https://developer.ideogram.ai/ideogram-api/api-overview) | Existing adapter fixtures; live unverified |
| `black-forest-labs` | Black Forest Labs (FLUX) | `api_key_required` | adapter_catalogue | [Official documentation](https://docs.bfl.ai/quick_start/generating_images) | Existing adapter fixtures; live unverified |
| `fal` | fal.ai | `api_key_required` | adapter_catalogue | [Official documentation](https://docs.fal.ai/model-apis/model-endpoints/queue) | Existing adapter fixtures; live unverified |
| `replicate` | Replicate | `api_key_required` | adapter_catalogue | [Official documentation](https://replicate.com/docs/reference/http) | Existing adapter fixtures; live unverified |
| `firefly` | Adobe Firefly | `client_credentials_supported` | adapter_catalogue | [Official documentation](https://developer.adobe.com/firefly-services/docs/firefly-api/) | Existing adapter fixtures; live unverified |
| `comfyui` | ComfyUI (local) | `local_endpoint` | provider_endpoint | [Official documentation](https://docs.comfy.org/development/comfyui-server/comms_routes) | Existing adapter fixtures; live unverified |
| `veo` | Google Veo (Gemini API) | `api_key_required` | provider_endpoint | [Official documentation](https://ai.google.dev/gemini-api/docs/veo) | Existing adapter fixtures; live unverified |
| `runway` | Runway | `api_key_required` | adapter_catalogue | [Official documentation](https://docs.dev.runwayml.com/) | Existing adapter fixtures; live unverified |
| `luma` | Luma AI | `api_key_required` | adapter_catalogue | [Official documentation](https://docs.lumalabs.ai/docs/video-generation) | Existing adapter fixtures; live unverified |
| `fal-video` | fal.ai video | `api_key_required` | adapter_catalogue | [Official documentation](https://docs.fal.ai/model-apis/model-endpoints/queue) | Existing adapter fixtures; live unverified |
| `replicate-video` | Replicate video | `api_key_required` | adapter_catalogue | [Official documentation](https://replicate.com/docs/reference/http) | Existing adapter fixtures; live unverified |
| `diffusers` | Diffusers (local) | `adapter_pending` | unavailable | [Official documentation](https://huggingface.co/docs/diffusers/index) | Adapter pending |

## Verification results

| Check | Final result |
|---|---|
| Full Core (`AETHERIS_PYTHON=$PWD/.venv/bin/python npm run test:core`) | **1112 passed, 0 failed, 4 pre-existing legacy artifact-dependent skips; 1116 cases** |
| Full Web (`npm run test:web`) | **148 passed, 0 failed** |
| Full Fabric (isolated venv, `pytest -q -o addopts='' --durations=10`) | **832 passed, 0 failed**; 287.45 seconds |
| New provider/security/authorization suite | **30 passed**, included in Core total |
| Security runner regression (`npm run release:security:test`) | **21 passed** |
| Production Web build | **Passed**; no production dependencies added |
| npm audit production / full high-critical gate | **0 vulnerabilities** in both runs |
| Existing static security workflow | **10 passed, 0 failed**; tracked-file scope only |
| Additional syntax check including new untracked Core/Web JS modules | **192 files, 0 failures**; JSX compiled by production build |
| `git diff --check` | **Passed** |
| Docker Compose runtime/build/restore | **BLOCKED: Docker/Podman absent**; no container success claimed |
| Full OSS scanner workflow | **NOT QUALIFIED**: Semgrep/Gitleaks/Trivy absent (automatic downloads explicitly disabled); ZAP blocked by missing containers; source-integrity gate also fails on this uncommitted worktree |
| Live vendor authentication/inference | **Not run: 0 providers** |

The four retained Core skips require ignored real legacy Pro/Max model packages; this work added no skip and made no model-weight release claim. Baseline Web was 143/143; the initial five Core failures required Python/NumPy prerequisites. An intermediate full run also caught stale release/document totals and two old OpenRouter fixtures missing the new independent key-check contract; these were corrected before the final successful run. The first Fabric command exceeded its shell wait while its child continued; the final rerun used an explicit longer bound, recorded exit code 0 and the complete 832-pass summary. No failure was re-labelled as a pass without a corrected rerun.

Deterministic vault tests passed for replacement, deletion, restart reconstruction and copied-directory backup restoration. These are **not** Docker-volume restoration evidence. See [the machine-readable evidence summary](provider-connection-evidence.json).

## Pending / blocked requirements

1. Generic standard OAuth authorization-code/OIDC validation and refresh-token rotation; Hugging Face delegated inference qualification; provider-specific enrollment/client configurations beyond OpenRouter. No unqualified endpoint or OAuth scope has been invented.
2. ADC/workload identity, IAM Identity Center browser/role acquisition and Entra identity workflows; current structured/API-key paths remain available.
3. Multiple identities/accounts for the same catalogue ID and explicit scope/account-aware shared credentials across modalities. No automatic sharing implemented.
4. Independent non-inference authentication probes/account-entitlement discovery for most vendors. Curated adapter lists remain explicitly non-authenticating; public model lists are not account entitlement proof.
5. Vendor-side revocation automation where independently qualified. Current disconnect deletes locally and instructs manual remote revocation.
6. Fresh official-document review/dedicated developer-console links for every provider. Existing official adapter references are retained; URL validation is structural, not a live reachability audit.
7. Connection Center promotion of independently validated media inference jobs; media evidence remains in the existing job system.
8. Browser interaction/accessibility certification, real runtime/vendor acceptance and container deployment/restore execution on a Docker-capable host.
9. Full external scanner qualification. No scanner/tool absence is a passing security gate.
10. Existing Python lock pins PyAV 18.1.0; package installation warned that this release was yanked for an audio-decoding memory-corruption issue and recommends 18.1.1. This pre-existing dependency was not silently changed as part of provider work and needs a separate compatibility/security update.

See [setup and API documentation](provider-connection-center.md), [repository audit](provider-connection-audit.md), and [security review](provider-connection-security.md).

## Files created, modified and removed

### Created

- `apps/web/src/components/ProviderConnectionCenter.jsx`
- `apps/web/src/provider-connections.js`
- `apps/web/test/provider-connections.test.mjs`
- `docs/provider-connection-audit.md`
- `docs/provider-connection-center.md`
- `docs/provider-connection-evidence.json`
- `docs/provider-connection-report.md`
- `docs/provider-connection-security.md`
- `services/core/src/online/provider-authorization.mjs`
- `services/core/src/online/provider-verification.mjs`
- `services/core/src/providers/auth-manifest.mjs`
- `services/core/src/providers/endpoint-instructions.mjs`
- `services/core/test/provider-connections.test.mjs`

### Modified

- `.env.example`
- `README.md`
- `SECURITY.md`
- `apps/web/src/App.jsx`
- `apps/web/src/api.js`
- `apps/web/src/components/ProviderSettings.jsx`
- `apps/web/src/styles.css`
- `apps/web/test/render.test.mjs`
- `apps/web/test/structure.test.mjs`
- `compose.yaml`
- `docs/02-architecture.md`
- `docs/03-status.md`
- `docs/04-setup.md`
- `docs/22-self-hosted-deployment.md`
- `docs/27-provider-framework.md`
- `services/core/src/online/app.mjs`
- `services/core/src/online/gateway.mjs`
- `services/core/src/online/store.mjs`
- `services/core/src/providers/wires/bedrock.mjs`
- `services/core/src/providers/wires/firefly-images.mjs`
- `services/core/src/providers/wires/vertex.mjs`
- `services/core/src/server.mjs`
- `services/core/test/docs.test.mjs`
- `services/core/test/online-wires.test.mjs`
- `services/core/test/provider-adapters-integration.test.mjs`
- `services/core/test/release.test.mjs`

### Removed

None.
