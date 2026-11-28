# Provider Connection Center — implementation report

**Current integration branch status: implementation committed to a feature branch; full CI and release qualification pending. Do not treat this branch update as a production release.**

- Repository: `rajaram-2005/ragam`
- Branch: `feature/provider-connection-center-integration` (based on current `main` at branch creation)
- Current provider catalogue: 46; adapter-backed: 45; Diffusers pending: 1. These counts derive from the existing registry.
- Existing wire adapters and primary authentication classifications are preserved. Vertex has an operator-enabled Google ADC mode, Azure OpenAI has an Entra Azure CLI mode, and Amazon Bedrock has an AWS IAM Identity Center SSO-profile mode.
- Center integration now includes generic OAuth/OIDC identity grants, Google ADC / Entra CLI / AWS IAM Identity Center source controls, GitHub App status/probe/revocation, multi-account account selection and lifecycle, and account-specific verification. Identity grants remain separate from inference credentials.
- OpenRouter PKCE is a provider-specific flow that produces an API key, not an OIDC identity token. Generic OAuth callbacks now return a separate identity-grant fragment.
- AES-256-GCM encrypted credential storage, multi-provider support, per-provider adapters, and the model-independent Klyvaron Lite/Pro/Max processing profiles remain unchanged.
- **Vendor live-authentication verified: 0. Vendor live-inference verified: 0.** No provider API keys, OAuth client secrets, cloud CLI identities, paid test authorization or vendor credentials were supplied.
- **PR CI, full scanner gates, container build/start/backup/restore and production staging have not yet been verified for this branch.** See the current branch evidence section below; older suite totals later in this document are historical baseline evidence, not results for this branch.

## Current integration branch delta (2026-11-29)

Implemented on this branch:
1. Integrated the pre-existing generic OAuth/OIDC identity grant panel into Provider Connection Center, including account listing, identity probes, refresh, supported revocation and explicit Entra all-session revocation.
2. Distinguished generic OAuth identity callback success from OpenRouter PKCE API-key success so the Center no longer describes either result as the other.
3. Exposed Google ADC, Entra Azure CLI and AWS IAM Identity Center capability flags, source-check controls, and matching Vertex / Azure OpenAI / Bedrock credential-mode forms. AWS uses a named SSO profile and the existing SigV4 Bedrock wire. Temporary keys remain server-side; source checks are labelled `credential_source_only`.
4. Exposed same-provider multi-account selection, create, per-account test, modality activation and per-account deletion using the existing opaque account IDs and encrypted vault. Existing sibling credentials are not replaced by creating an additional account.
5. Made provider catalogue status include an alternate saved account when no base/default provider record exists.
6. Passed operator-owned OAuth, GitHub App, Cloudflare Access, trusted web-origin and cloud identity configuration through the existing Core Compose service.
7. Added regression fixtures for Google ADC, Entra CLI and AWS IAM Identity Center, short-lived AWS credential validation, SigV4 authentication and Bedrock discovery, distinct OAuth callback fragments, owner-only identity panel rendering and same-provider account rendering.

Existing provider adapters and the authoritative catalogue were not replaced. Diffusers remains pending. Klyvaron continues to report model-independent Lite/Pro/Max processing profiles, with no tier-specific weights or training dependency.

### Evidence status for this branch

| Evidence category | Status |
|---|---|
| Source changes | Committed to feature branch |
| Current branch head | Verify from GitHub branch/PR metadata before release |
| Full Core and Web suite on this branch | Pending GitHub Actions |
| Full security / dependency / scanner gates on this branch | Pending GitHub Actions; no gate inferred from source edits |
| Provider catalogue parity (46 / 45 / 1) | Existing registry fixture; must remain green in CI |
| AES-256-GCM persistence, isolation, restart and backup fixtures | Existing suite; branch CI pending |
| Live OAuth / OIDC provider authorization | Not run; no operator client credentials supplied |
| Live API-key authentication / real account model discovery | Not run; no vendor credentials supplied |
| Live billable inference | Not run; no explicit charge authorization supplied |
| Docker Compose build / boot / health / backup restore | Not run for this branch; requires Docker-capable host and secrets |
| Production staging / rollback / external DAST | Not run / not evidenced |

Historical base-branch test evidence elsewhere in this report is not re-attributed to this feature branch. Update this table only from current branch CI artifacts and operator-run live qualification records.

## Provider identity and cloud authentication guide

See [Provider OAuth, cloud identity and authentication deployment](provider-identity-and-cloud-auth.md) for callback setup, Core-host identity modes, the optional Compose overlay and evidence-stage semantics. The default deployment path remains `docker compose up`; identity and cloud credential sources are enabled only by explicitly including the overlay.

## Implementation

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

1. Live OAuth/OIDC qualification against each operator-configured vendor client; vendor credentials and tenant-owned redirect registration are not supplied by repository fixtures. Hugging Face delegated inference qualification remains pending.
2. Automated AWS IAM Identity Center browser/role acquisition and workload-role provisioning; Bedrock continues to use operator-obtained short-lived structured credentials. The stock Compose image does not ship Google Cloud or Azure CLI binaries.
3. Explicit scope-to-inference-permission mapping across identity grants and provider API accounts remains provider-specific and is not inferred. Per-provider credential accounts are isolated; no automatic cross-account or cross-modality sharing is implemented.
4. Independent non-inference authentication probes/account-entitlement discovery for most vendors. Curated adapter lists remain explicitly non-authenticating; public model lists are not account entitlement proof.
5. Vendor-side revocation automation where independently qualified. Current disconnect deletes locally and instructs manual remote revocation.
6. Fresh official-document review/dedicated developer-console links for every provider. Existing official adapter references are retained; URL validation is structural, not a live reachability audit.
7. Connection Center promotion of independently validated media inference jobs; media evidence remains in the existing job system.
8. Browser end-to-end interaction/accessibility certification, real runtime/vendor acceptance and container deployment/restore execution on a Docker-capable host.
9. Full external scanner qualification. No scanner/tool absence is a passing security gate.
10. Existing Python lock pins PyAV 18.1.0; package installation warned that this release was yanked for an audio-decoding memory-corruption issue and recommends 18.1.1. This pre-existing dependency was not silently changed as part of provider work and needs a separate compatibility/security update.

See [setup and API documentation](provider-connection-center.md), [repository audit](provider-connection-audit.md), and [security review](provider-connection-security.md).

## Files created, modified and removed

### Created

- `apps/web/src/components/ProviderConnectionCenter.jsx`
- `apps/web/src/components/ProviderIdentityConnections.jsx`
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
- `apps/web/src/components/ProviderConnectionCenter.jsx`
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
- `services/core/src/online/generic-provider-oauth.mjs`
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
