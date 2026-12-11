# Provider Connection Center — Final Release Report

> **Historical report (2026-11-28).** This report describes the former 46-entry catalogue before the ComfyUI/Diffusers retirement. The current active catalogue has 44 entries; see [current provider report](./provider-connection-report.md) and [retirement audit](./oss-media-runtime-retirement-audit.md). The historical counts below are preserved as evidence, not current product state.

**Date:** 2026-11-28 (UTC)
**Branch:** `arena/bf13f5b0-ragam`
**Verified commit:** `2f9a1d8da03bb404562ba844d39b1a68e2661101` (clean working tree)
**Product:** Aetheris Omni / RAGAM 0.2.0 — self-hosted online-only React + zero-dependency Node Core
**Verdict for this increment:** **IMPLEMENTED AND INTEGRATION-TESTED — NOT FULLY RELEASE-QUALIFIED**

This report is the evidence record for the Provider Connection Center final execution target. It separates
what was implemented and verified in this increment from what remains blocked or unqualified. Every number
below was produced by a run in this environment; nothing is inferred from a prior session or a documentation
claim. The machine-readable companion is [`provider-connection-evidence.json`](provider-connection-evidence.json).

## Executive verdict against the final execution target

| # | Final execution target | Status | Evidence |
|---|---|---|---|
| 1 | Implement the complete Provider Connection Center | **DONE** | Searchable Center UI, central auth manifest, credential vault, verification stages, OpenRouter browser authorization; live API smoke passed (see §6). |
| 2 | Integrate all 46 catalogue entries without replacing existing adapters | **DONE** | `providers/catalog.mjs` = 46 entries (23 ready, 22 gateway_only, 1 pending); `wires/index.mjs` unchanged; provider register regenerates 46 entries. |
| 3 | Genuine OAuth, API-key, cloud identity and local endpoint authentication | **DONE (implemented; live unverified)** | OpenRouter PKCE key flow + generic OAuth 2.0/OIDC; API-key; cloud identity (Vertex service-account JSON + ADC, AWS SigV4 structured credentials, Adobe client credentials, Azure Entra CLI, GitHub App, Cloudflare Access); local endpoints (Ollama, llama.cpp, vLLM, LocalAI, ComfyUI). Zero live vendor verifications. |
| 4 | Preserve AES-256-GCM credential storage and multi-provider support | **DONE** | `online/store.mjs`: AES-256-GCM, random 12-byte IV, per-record tag, atomic rename, 0700 dir / 0600 files; multiple connections + independent image/video selection + multi-account (`--acct-`). |
| 5 | Implement real connection verification, model discovery and inference verification | **DONE** | `POST /api/providers/{id}/test` (endpoint + model discovery), `GET /api/providers/{id}/health`, `POST /api/providers/{id}/verify-inference` (consent + revision-bound); demonstrated live in §6. |
| 6 | Complete frontend, backend, security and integration tests | **DONE** | Core 1215/1219, Web 148/148, Fabric 832/832, security runner 21/21, security scan 10/10, production build passed, npm audit 0. |
| 7 | Preserve self-hosted Docker Compose deployment | **DONE** | `compose.yaml`, `Dockerfile.core`, `Dockerfile.web`, Caddy configs retained; container runtime not executed here (Docker absent) — static checks pass. |
| 8 | Keep Diffusers pending until its adapter genuinely works | **DONE** | `diffusers` stays `pending`; save refused with `adapter_pending`; `selectProvider` refuses it by status. |
| 9 | Keep Klyvaron adaptive-learning architecture independent of separately trained Lite/Pro/Max weights | **DONE** | One shared model-independent processor; tier-to-model mappings and native weights retired; model register reports 3 metadata tiers, 0 weight files, 0 operational models. |
| 10 | Produce an evidence-based final release report | **DONE** | This document + [`provider-connection-evidence.json`](provider-connection-evidence.json). |

The increment is **not** a claim that the whole master directive is complete. Live vendor qualification,
Docker runtime execution and external scanner qualification remain unestablished (§11).

## 1. Scope and method

The Provider Connection Center is an incremental extension of the self-hosted, online-only product. It does
not add a hosted service, GPU, downloaded weights or paid infrastructure. Lite/Pro/Max remain free
model-independent processor profiles. Vendor API charges are the operator's responsibility.

Verification method, all executed in this environment on the clean committed tree:

1. Full **Core** suite (`node --test` across 87 files, including `klyvaron-release/*`).
2. Full **Web** suite (`node --test` across 11 files).
3. Full **Fabric** Python suite (`pytest -o addopts=''`, locked deps in an isolated venv).
4. **Security** runner (`release:security:test`) and **static security scan** (`release:security`).
5. **Production build** and **npm audit** for the web app.
6. **Live API smoke**: a running Core instance driven end-to-end against a loopback fake OpenAI-compatible
   provider, exercising save, test, health, inference verification, revision/consent refusals, credential
   non-exposure and deletion.
7. **Register regeneration**: provider register, model register and qualification generators.

## 2. Implementation

The Center is an extension of the existing Provider Settings product, not a second provider list. The
catalogue (`providers/catalog.mjs`) remains the single authoritative registry; the authentication manifest
(`providers/auth-manifest.mjs`) derives its classifications from each catalogue descriptor and the actual
wire, and the endpoint instructions (`providers/endpoint-instructions.mjs`) carry presentation hints migrated
from advanced settings — not another catalogue.

**Backend** (`services/core/src/`):
- `online/store.mjs` — schema-4 multi-provider / multi-account AES-256-GCM vault.
- `online/provider-verification.mjs` — finite, redacted connection-check state machine and error categories.
- `online/provider-authorization.mjs` — OpenRouter provider-specific PKCE key-authorization flow.
- `online/generic-provider-oauth.mjs`, `oauth2.mjs`, `oauth-grants.mjs` — generic OAuth 2.0/OIDC
  authorization-code + PKCE S256, JWKS/ID-token validation, refresh rotation, RFC 7009 revocation, encrypted grant store.
- `online/app.mjs` — catalogue, connection, test, health, inference, account and auth routes behind owner
  authorization, CSRF and provider-management rate limits.
- `online/gateway.mjs` — shared egress-guarded transport (DNS check at socket resolution, exact trusted
  origins, no redirects, bounded bodies, request deadlines) reused by every new outbound call.
- Provider-specific identity adapters: `providers/google-adc.mjs`, `providers/entra-azure-cli.mjs`,
  `providers/wires/vertex.mjs`, `providers/wires/bedrock.mjs`, `providers/wires/firefly-images.mjs`.

**Frontend** (`apps/web/src/`):
- `components/ProviderConnectionCenter.jsx` — searchable, filterable provider cards, per-connection health
  dashboard, credential entry, save-and-test, independent modality activation, inference-verification consent.
- `provider-connections.js` — pure filter/link view logic; identity and classifications always come from Core.

## 3. Catalogue integrity — 46 entries, no adapters replaced

`PROVIDERS` contains exactly **46** entries:

- **23 `ready`** — gateway transports with tested code paths.
- **22 `gateway_only`** — individually adapted vendor Chat wires, fixture-tested but not live-verified.
- **1 `pending`** — `diffusers`, which has no wire adapter in this build.

No existing wire was replaced; `wires/index.mjs` dispatches the same vendor-specific adapters. The provider
register regenerates from the catalogue and reports **46 providers, 45 BLOCKED, 1 NOT APPLICABLE, 0 live
calls** — an honest record that no provider was live-tested.

`diffusers` is deliberately kept pending: the catalogue refuses to promote it, `selectProvider` refuses it by
status (`adapter_pending`), and `PUT /api/providers/diffusers` returns `adapter_pending`. It is visible in the
Center but cannot be configured or selected.

## 4. Authentication matrix

Classifications describe the implemented setup workflow for this increment; they do not deny vendor-supported
alternatives that are not qualified here, and a documentation link is not live-authentication evidence.

| Classification | Count | Examples |
|---|---|---|
| `api_key_required` | 36 | Anthropic, Gemini, OpenAI, Mistral, DeepSeek, Groq, Together, Fireworks, xAI, Perplexity, Novita, SambaNova, Hugging Face, image/video vendors |
| `local_endpoint` | 5 | Ollama, llama.cpp, vLLM, LocalAI, ComfyUI (operator-installed, Core-reachable URL) |
| `oauth_supported` | 1 | OpenRouter (documented PKCE key authorization) |
| `service_account_required` | 1 | Google Vertex AI (least-privileged service-account JSON + signed JWT) |
| `manual_configuration` | 1 | Amazon Bedrock (SigV4 `accessKeyId`/`secretAccessKey`/`sessionToken`/`region`/`expiration`) |
| `client_credentials_supported` | 1 | Adobe Firefly (Firefly Services OAuth Server-to-Server) |
| `adapter_pending` | 1 | Diffusers |

**Genuine OAuth.** OpenRouter's documented flow is provider-specific PKCE **key authorization**:
`/auth` takes `callback_url`, `state`, `code_challenge`, mandatory `code_challenge_method=S256`; Core exchanges
the code at `/api/v1/auth/keys` with a server-held verifier and stores the resulting **API key** (not an OIDC
ID token, not a refreshable access token). No generic `/token` endpoint, scopes, client IDs, refresh or
revocation endpoints were invented. The separate generic OAuth 2.0/OIDC foundation adds authorization-code +
PKCE, JWKS/ID-token validation (RS256/PS256/ES256/EdDSA), refresh rotation and RFC 7009 revocation for
operator-configured provider clients; it is fixture-tested, not live-qualified.

**Cloud identity.** Vertex service-account JSON (bounded, expiry-aware, concurrent-exchange-coalesced tokens;
opt-in `google_adc` mode via `gcloud` server-side); AWS Bedrock SigV4 with optional temporary session
credentials (expired credentials refused before network access); Adobe Firefly client-credentials exchange with
credential-isolated, expiry-aware, invalidated caches; opt-in Azure Entra CLI inference (tenant-bound,
Cognitive Services audience); plus GitHub App JWT installation tokens and Cloudflare Access assertion SSO.
None of these is falsely labelled browser/cloud-identity completion.

**Local endpoints.** Ollama, llama.cpp, vLLM, LocalAI and ComfyUI remain operator-installed optional HTTP
services. The Center never installs a runtime, trusts arbitrary private networks, or invents a Diffusers HTTP
API. Private destinations must be listed explicitly in `AETHERIS_TRUSTED_ORIGINS`.

## 5. Credential storage and multi-provider / multi-account

`online/store.mjs` persists a schema-4 vault:

- Credentials sealed with **AES-256-GCM**, random 12-byte IV per record, per-record auth tag; master key in
  the same 0700 directory; encrypted records mode 0600; atomic temp-file + rename on every write; master-key
  permissions tightened on open.
- **Multi-provider**: any number of catalogue connections coexist; activating one does not touch another.
- **Independent modality selection**: Chat, Image and Video keep separate active connections
  (`activeByModality`), so a chat provider does not silently become the image recipient.
- **Multi-account**: a provider can hold several accounts (`<provider>--acct-<12 hex>`), each with its own
  sealed credential and scopes; accounts are never implicitly shared across modalities or providers.
- `public()` never returns a sealed value or another connection's key; the decrypted key is used only for the
  outbound request.

Legacy schema-1/2/3 files migrate forward; the removed `litellm` id and legacy tier-to-model mappings are
discarded. Stop Core before a consistent cold backup and restore both the encrypted provider data and
`master.key` (see the self-hosted deployment guide).

## 6. Verification stages and live API smoke

Four distinct stages are recorded per connection and never collapsed into one claim:

1. **Endpoint reachability** — the configured base URL is contacted through the guarded transport.
2. **Authentication** — accepted only by an independent probe (e.g. OpenRouter `/api/v1/key`, Adobe token
   exchange, Vertex/Bedrock structured validation). A curated adapter model list is explicitly *not*
   authentication evidence.
3. **Model discovery** — `provider_endpoint` (live list) or `adapter_catalogue` (curated constants, labelled
   provider-listed, not account-discovered).
4. **Inference verification** — an explicit, consent-bound, revision-bound minimal text request
   (`Reply OK.`, 16 tokens) recorded only on success.

**Live smoke (this session, loopback Core + fake OpenAI-compatible peer, no real vendor):**

| Step | Result |
|---|---|
| `GET /api/providers/catalog` | valid; 46 entries; ready 23 / gateway_only 22 / pending 1 |
| `GET /api/providers` | empty vault, no credentials |
| `PUT /api/providers/diffusers` | `400 adapter_pending` (pending adapter refused) |
| `PUT /api/providers/openai` | `200`, `configured: true`, credential sealed |
| `POST /api/providers/openai/test` | `200`; models discovered; endpoint `reachable` |
| `GET /api/providers/openai/health` | `models_discovered` / `reachable` / `provider_endpoint` |
| `POST .../verify-inference` (current revision + consent) | `200` `inference_verified`; model timestamp recorded |
| `POST .../verify-inference` (stale revision) | `403 consent_required` (revision guard) |
| `POST .../verify-inference` (no billable consent) | `403 consent_required` |
| `GET /api/providers` | vault contains no decrypted credential |
| `DELETE /api/providers/openai` | `200`; connection and credential removed locally |

## 7. Test evidence

All runs executed on the clean committed tree (`arena/bf13f5b0-ragam @ 2f9a1d8`).

| Suite / gate | Result | Command |
|---|---|---|
| Core (unit, integration, contract, provider, authorization) | **1215 passed / 1219** (0 failed, 4 skipped) | `node --test test/*.test.mjs test/klyvaron-release/*.test.mjs` |
| Web (unit, render, structure, provider Center) | **148 / 148** | `node --test test/*.test.mjs` |
| Fabric (Python, isolated venv) | **832 / 832** | `pytest -q -o addopts=''` |
| New provider/connection/authorization suite | **38** (included in Core) | `test/provider-connections.test.mjs` |
| Security runner regression | **21 / 21** | `npm run release:security:test` |
| Static security scan | **10 PASS / 0 FAIL** (791 tracked files, 321 JS/MJS syntax-checked) | `npm run release:security` |
| Production web build | **Passed** | `npm run web:build` |
| npm audit (web) | **0 vulnerabilities** (production and full tree) | `npm audit` |
| Provider register regeneration | **46 providers, 45 BLOCKED, 1 NOT APPLICABLE, 0 live calls** | `npm run release:providers` |
| Model register regeneration | **3 metadata tiers, 0 weight files, 0 operational models** | `npm run release:models` |
| `git diff --check` | **Passed** (clean tree) | — |

The four retained Core skips are pre-existing legacy Pro/Max model-artifact acceptance cases that require
ignored real model packages; this increment added no skip and makes no model-weight release claim. The Fabric
run substituted the fixed PyAV 18.1.1 for the locked-but-yanked 18.1.0 (see §11); the committed lock was left
unchanged as it is outside provider-work scope.

## 8. Deployment

The self-hosted Docker Compose deployment is preserved: `compose.yaml` (core / web / caddy, loopback-bound,
read-only roots, `no-new-privileges`, `cap_drop ALL`, healthchecks), `Dockerfile.core`, `Dockerfile.web`, the
Caddy site config, and the optional LAN overlay. The persistent `ragam-data` volume carries the encrypted
provider vault and master key.

**Limitation:** Docker/Podman are absent in this environment, so container build, health, persistence and
restore were **not executed** here; the compose defaults are covered by the static security scan
(`compose_defaults_loopback`, `lan_bind_generated_after_private_validation`, `lan_requires_basic_auth_and_internal_tls`).
No container success is claimed.

## 9. Klyvaron independence and Diffusers

**Klyvaron** uses one shared, deterministic, model-independent processing engine. Tier-specific native weights,
tier-to-model mappings and the `lite`/`pro`/`max` model routes were retired; Lite/Pro/Max are processor
resource profiles only. The model register confirms 3 metadata-only tiers, 0 weight files, 0 operational
models verified, and every tier is explicitly not a distinct model and not a first-party claim. This
architecture is independent of separately trained Lite/Pro/Max weights, as required.

**Diffusers** remains `pending`. No Diffusers HTTP API or adapter is invented; the entry is visible but cannot
be configured, selected, tested or verified.

## 10. Security review (summary)

Full review: [`provider-connection-security.md`](provider-connection-security.md). Highlights:

- **OAuth login CSRF / state replay** — 256-bit state + separate 256-bit HttpOnly browser binding, 10-minute
  expiry, consume-before-exchange; wrong/missing binding, replay and logged-out/member sessions all fail closed.
- **PKCE downgrade** — server-held per-attempt verifier, mandatory S256, RFC 7636 vector, unknown/duplicate
  callback parameters rejected; no verifier or key reaches JavaScript.
- **Redirect manipulation** — operator-configured exact HTTPS origin (HTTP loopback dev exception), fixed
  callback path and Host, fixed success redirect; no forwarded-host trust.
- **Token races / rotation** — Adobe and Vertex cache keys include credential identity; bounded caches and
  in-flight exchange maps; invalidation generations prevent late repopulation.
- **SSRF / private-network access** — every new outbound call uses the guarded transport: no redirects, DNS
  checked at socket resolution, private origins require explicit operator trust, no ambient metadata probing.
- **Secrets at rest / exposure** — AES-256-GCM vault, explicit public field allowlists, finite
  verification/usage schemas, no raw vendor errors in reports, no provider secrets in browser persistence.
- **CSRF / authorization** — custom-header + origin checks on mutations; installation-owner boundary intact;
  members cannot create, test, rotate, activate, authorize or delete credentials.

## 11. Remaining gates and honest limitations

1. **Live vendor qualification.** 0 providers were live-authenticated and 0 were live-inference verified. No
   real vendor API, credential or billable request was made. Fixture and loopback evidence is not live
   vendor evidence. Qualifying any provider requires an explicitly authorized test/staging credential and
   owner approval for a real call.
2. **Docker runtime.** Container build, health, persistence and restore were not executed (Docker absent).
3. **External scanners.** Semgrep, Gitleaks and Trivy are absent (downloads disabled); ZAP is blocked by the
   missing container runtime. No scanner absence is treated as a passing security gate.
4. **Commercial SAST/DAST.** Not executed; the workflow fails closed and no evidence file is fabricated.
5. **Generic OAuth live qualification, ADC/workload identity, IAM Identity Center and Entra direct
   acquisition** are implemented structurally or as opt-in CLI paths but not live-qualified.
6. **PyAV.** The committed Fabric lock pins yanked `av==18.1.0` (audio-decoding memory-corruption advisory;
   `18.1.1` recommended). This run substituted `18.1.1`; the lock is unchanged and needs a separate
   compatibility/security update.
7. **Multi-instance state.** Token caches and rate-limit buckets are process-local; the supported deployment
   remains single-Core self-hosted Compose.
8. **Vendor-side revocation.** Disconnect deletes the credential locally and instructs manual remote
   revocation; no unsupported revocation endpoint or fake refresh result is exposed.

These limitations are deliberate and documented; none was hidden by relabelling a failure as a pass.

## 12. Artifacts

- [`provider-connection-center.md`](provider-connection-center.md) — setup and API documentation.
- [`provider-connection-audit.md`](provider-connection-audit.md) — repository audit and reuse analysis.
- [`provider-connection-report.md`](provider-connection-report.md) — per-entry implementation report.
- [`provider-connection-security.md`](provider-connection-security.md) — threat/boundary review.
- [`provider-auth-account-foundation.md`](provider-auth-account-foundation.md) — OAuth/OIDC and cloud-identity boundary.
- [`provider-connection-evidence.json`](provider-connection-evidence.json) — machine-readable evidence summary.
- `docs/release/provider-register.json`, `docs/release/model-register.json`, `docs/release/qualification.json` — release registers (authored snapshot retained).

**Overall verdict:** the Provider Connection Center is **implemented, integration-tested and security-reviewed
on this commit**, with all 46 catalogue entries integrated, genuine authentication paths for OAuth, API-key,
cloud-identity and local endpoints, AES-256-GCM multi-provider/multi-account storage, and real verification,
discovery and inference-verification stages. It is **not** fully release-qualified: live vendor
qualification, Docker runtime execution and external scanner qualification remain outstanding, and no
production release or signing has been performed.
