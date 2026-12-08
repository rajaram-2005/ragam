# RAGAM — Current-State Repository Audit

> **Historical baseline audit — superseded.** This describes the repository before the online-first migration and before the ComfyUI/Diffusers retirement. The current active catalogue has 44 entries; see [current status](../03-status.md) and [media retirement audit](../oss-media-runtime-retirement-audit.md).
>
> **Phase 0 deliverable.** Produced by inspecting the actual source tree of
> `rajaram-2005/ragam` on branch `arena/bf13f5b0-ragam` (session branch, based on
> `main` @ `2f9a1d8`), `VERSION` `0.2.0`, Node v22.22.3, Python 3.11.2, no GPU,
> no Docker/Podman, no live vendor credentials. Every claim below is tied to a
> file path, a test count or a named limitation. Nothing here is a completion
> claim; it is a factual baseline for the migration sequence in §9.

Machine-readable companion: [`current-state-audit.json`](./current-state-audit.json).

---

## 1. Repository shape

Three processes, one product surface (see also `docs/02-architecture.md`):

| Process | Stack | Role |
|---|---|---|
| `apps/web` | React 18 + Vite 8 | Five product areas: **Chat · Image · Video · Plugins · MCP**. No credentials, no policy decisions; relative `/api` paths only. |
| `services/core` | Node 22 ESM, **zero npm dependencies** | Policy, router, providers, knowledge, media, plugins, godcore, audit, storage, telemetry. The enforced boundary. |
| `services/fabric` | Python 3.11 + NumPy (+ optional JAX/PyAV/Pillow from lock) | Training, evaluation, model-release and rollback. Reached over HTTP only when enabled. |

Dependency direction is strict: `web → core`, and `core → fabric` only over HTTP.
No cloud provider is bundled. The root `package.json` is a **script runner**
(not an npm workspace) precisely so Core's zero-dependency property stays
verifiable.

### Top-level layout
`apps/` (desktop, web) · `services/` (core, fabric) · `docs/` · `scripts/` ·
`security/` · `supabase/` · `deploy/` · `assets/` · `third-party/` ·
`release-evidence/` · `compose.yaml` · `compose.lan.yaml` · `Dockerfile.core` ·
`Dockerfile.web`.

### Product surface (exactly five areas)
Defined in `apps/web/src/areas.js` and asserted by structural tests. Internal
capabilities (model routing, memory, safety, God Core, training, benchmarking,
resource management) render **inside** these areas, never as a sixth nav entry.

---

## 2. Implemented functionality

### 2.1 Platform foundation (partial — much exists)

- **Identity & access**: accounts with scrypt password hashes, HttpOnly session
  cookies, per-account data isolation. Owner bootstrap via `AETHERIS_OWNER_EMAIL`;
  member registration opt-in. Local-single-user mode (localhost-only, no email).
  Files: `services/core/src/online/accounts.mjs`, `app.mjs`.
- **RBAC**: `owner` / `member` roles; owner-only provider credential management.
- **Provider registry**: 46-entry catalogue
  (`services/core/src/providers/catalog.mjs`) — 23 `ready`, 22 `gateway_only`,
  1 `pending` (`diffusers`). Credential kinds: api_key ×41, service_account,
  aws_credentials, client_credentials, none, null.
- **Provider Connection Center**: full lifecycle — configure, test, health,
  model discovery, inference verification, activation, delete. OAuth/OIDC/PKCE,
  cloud identity (Vertex ADC, Entra Azure CLI), multi-account. Files:
  `services/core/src/online/app.mjs`, `provider-authorization.mjs`,
  `provider-verification.mjs`, `store.mjs`, `oauth2.mjs`, `oauth-grants.mjs`,
  `generic-provider-oauth.mjs`. UI: `apps/web/src/components/ProviderConnectionCenter.jsx`.
- **Encryption / credential vault**: AES-256-GCM, random 12-byte IV, auth tag,
  0600 `master.key`/`provider.json`, atomic temp-rename persist, unknown-schema
  refusal, `__proto__` guard, per-record unseal, multi-account
  `<provider>--acct-<12hex>`. `public()` never exposes keys. `store.mjs`.
- **Inference gateway / router**: explicit routing, no silent fallback.
  `services/core/src/router/`, provider wires in `providers/wires/` (~45 adapters).
- **Asset / storage**: `services/core/src/storage/` with metadata, integrity.
- **Job orchestration**: `services/core/src/media/jobs.mjs`, `orchestration/`,
  local Phase 3–9 workflows. Idempotent, cancellable, dead-letter aware.
- **Audit logging**: SQLite append-only ledger (`services/core/src/audit/`).
- **Model registry**: `services/core/src/klyvaron/model-registry.mjs` (430 lines)
  + `model-registry-store.mjs` — release states, transition constraints,
  evidence gates, deployment-aware availability predicate.
- **Telemetry / observability**: `services/core/src/telemetry/`.

### 2.2 Plugin ecosystem (foundation present)

- **Manifest**: strict, versioned (`manifestVersion: 1`), validated before
  install. Unique id, name, publisher, version, compatibility, API version,
  entry point, permissions (scopes), auth method, config/input/output schemas,
  network requirements, resource limits, license, docs, integrity. Forbidden
  scopes (`credentials.write`, `policy.override`, `godcore.bypass`,
  `audit.erase`). File: `services/core/src/plugins/manifest.mjs`.
- **Registry** (`registry.mjs`, 617 lines) and **signing** (`signing.mjs`,
  262 lines): lifecycle primitives, integrity verification.
- **UI**: `apps/web/src/areas/PluginsArea.jsx` (129 lines) — management panel.

### 2.3 MCP ecosystem (foundation present)

- **Layer** (`mcp/layer.mjs`): `McpRegistry`, server kinds (`in_process`,
  `transport`), tool/resource/prompt discovery, approval flow
  (`ApprovalRequiredError`), untrusted-result sanitization
  (`sanitizeUntrusted`).
- **Authority** (`mcp/authority.mjs`): provenance, trust signals, risk ranking,
  instruction scanning, `AuthorityBroker`.
- **Schema** (`mcp/schema.mjs`): JSON-Schema assert/validate/coerce.
- **Remote servers** (`online/remote-servers.mjs`): owner-managed connections to
  remote **MCP Streamable HTTP** servers and Ragam HTTP plugins.
- **UI**: `apps/web/src/areas/McpArea.jsx` (148 lines) — management panel.

### 2.4 Klyvaron model ecosystem

- **Model-independent processor** `klyvaron-deterministic-v1`: deterministic
  parsing, extractive ranking, local BM25/memory retrieval, bounded arithmetic.
  No model, weights, training, download, provider or network. Chat defaults to
  this. Lite/Pro/Max are bounded resource/context profiles (16k/64k/100k chars),
  **not** trained-model sizes. Files: `klyvaron/processor.mjs`, `execution.mjs`.
- **Model registry & tiers**: `tiers.mjs` seeds research identities plus
  Lite/Pro/Max assistant records across text/image/video/voice. **All records are
  `planned`** — no foundation, license, training, artifact, evaluation,
  hardware qualification, model card or signature.
- **Qualification infrastructure** (structurally implemented, no real runs):
  `qualification.mjs`, `qualification-evidence.mjs`,
  `qualification-ceremony.mjs`, `qualification-capture.mjs`,
  `release-decision.mjs`, `evidence-trust.mjs` (Ed25519 attestations against an
  empty-by-default operator trust store).
- **Training infrastructure**: `training-controller.mjs`, `training-worker.mjs`,
  `training-evidence.mjs`, `local-worker.mjs`, `worker.mjs` — structurally
  implemented; no real training run recorded.
- **Fabric** (`services/fabric/`): Python training/evaluation, experiment
  ledger, model-release + rollback. 832 tests.

### 2.5 Applications

- **Chat** (`apps/web/src/areas/ChatArea.jsx`): streaming, Klyvaron processor,
  attachments, consent gates, knowledge/memory, tools, orchestration, history.
- **Image** (`ImageArea.jsx`): generation + validation via provider wires.
- **Video** (`VideoArea.jsx`): generation + provenance via provider wires.
- **Hosted BYOK** (`HostedByokApp.jsx`): separate Vercel/Supabase edition.
- **Desktop** (`apps/desktop/`): Electron-style local server wrapper.

### 2.6 Release, CI/CD, security

- **Release qualification framework**: `docs/release/` (baseline, blocker
  register, root-cause repair, provider/model/training/e2e qualification,
  security & telemetry, artifacts & signing, final verdict),
  `qualification.json`, `provider-register.json`, `model-register.json`,
  evidence TAP logs.
- **CI/CD** (`.github/workflows/`): `ci.yml`, `desktop.yml`,
  `open-source-security.yml`, `release.yml`. PR validation, unit/integration
  tests, frontend build, Python tests, dependency audit, security scanning,
  artifact integrity, SBOM, provenance, release manifests, signed-release
  verification. Fail-closed on missing mandatory evidence.
- **Security**: CSRF (`x-aetheris-request` + `Sec-Fetch-Site`), SSRF/DNS guard,
  trusted origins, OAuth protections, input/file validation, secret scanning,
  SAST/DAST scaffolding (`security/`). Security runner 21/21.
- **Deployment**: `compose.yaml` (loopback single-user), `compose.lan.yaml`
  (private LAN + Caddy), Dockerfiles, `deploy/`.

### 2.7 Tests (baseline)

| Suite | Command | Count | Status |
|---|---|---|---|
| Core | `node --test test/*.test.mjs test/klyvaron-release/*.test.mjs` | **1219** | 1215 pass / 0 fail / 4 skip (legacy Pro/Max real-artifact acceptance; fixtures not installed) |
| Web | `npm run test:web` | **148** | 148 pass / 0 fail |
| Fabric | `npm run test:fabric` | **832** | 832 pass / 0 fail |
| **Total** | | **2199** | all green in-sandbox |

---

## 3. Partially implemented functionality

| Area | What exists | What is missing |
|---|---|---|
| **MCP client** | Streamable HTTP transport to remote MCP servers (`remote-servers.mjs`); in-process registry, discovery, approval, sanitization | **STDIO transport** not implemented; no server discovery/negotiation beyond HTTP; no reconnection/cancellation transport handling |
| **MCP server** | In-process MCP server registry (`layer.mjs`) used internally | **No external-facing RAGAM MCP server** exposing Chat/model/image/video/asset/knowledge/plugin tools to third-party MCP clients |
| **Plugin lifecycle** | Manifest validation, registry, signing, management UI | Full lifecycle (install/configure/authorize/enable/disable/update/**rollback**/uninstall/audit) is partial; **no marketplace UI** (search, categories, detail pages, permissions preview, version management, update notifications); **no SDK, developer docs, validation CLI, testing framework, publishing workflow** |
| **Klyvaron model family** | 9+ identity records (Lite/Pro/Max × text/image/video + voice) in `tiers.mjs`; registry, qualification, training, signing infrastructure | All records are **`planned`**: no foundation selected, no license review, no training, no artifacts, no evaluation, no hardware qualification, no model cards, no signatures. **No real trained models.** |
| **Image / Video apps** | `ImageArea.jsx`, `VideoArea.jsx` areas with provider-backed generation | **Not separate "Klyvaron Image Studio" / "Klyvaron Video Studio" applications** — no prompt editor, negative prompt, reference uploads, inpainting/outpainting, variations, upscaling, seed controls, project folders, asset library, storyboard editor, timeline, clip trimming, transitions, camera controls, audio/voiceover/subtitles, rendering queue, version history |
| **Themes** | Dark theme only | **No light theme** (`--bg-deep` dark palette; no `prefers-color-scheme` / `data-theme` light variant) |
| **Billing / usage** | Provider-reported USD usage snapshot in connection detail | **No usage metering, credits, subscription, compute-cost tracking, model-specific quotas, organization usage, or API usage infrastructure** |
| **Developer API platform** | Authenticated `/api` surface | **No API-key management, webhooks, SDKs, usage dashboard, versioned public APIs, error reference** |

---

## 4. Missing functionality

Entirely absent (not implemented at all):

1. **Klyvaron Image Studio** — separate professional image-generation workspace.
2. **Klyvaron Video Studio** — separate production video application (not a duplicate of Image Studio).
3. **Klyvaron Creative Workspace** — combined image→video→audio→timeline→export environment with asset lineage.
4. **RAGAM Automation Studio** — visual workflow builder (nodes, connections, triggers, schedules, webhooks, branches, loops, plugin/MCP/AI actions, retry, history, versioning, permission budgets).
5. **RAGAM MCP server** — exposing RAGAM capabilities to external MCP clients.
6. **MCP STDIO transport** client.
7. **Plugin Marketplace UI** + **Plugin SDK** + developer documentation + publishing workflow.
8. **Billing / usage metering** infrastructure (credits, subscriptions, quotas, cost tracking).
9. **Developer API platform** (API keys, webhooks, SDKs, usage dashboard, versioned APIs).
10. **Light theme**.
11. **Real Klyvaron model training** (Track A licensed-foundation and Track B first-party research) — no trained artifacts exist.
12. Documentation deliverables listed in the directive §22 that do not yet exist
    (see §8).

---

## 5. Broken functionality

No broken functionality was identified in the audited paths. The one
deliberately non-functional entry is the **`diffusers` provider**, which is
`pending` and refused by `selectProvider` (`ADAPTER_PENDING`) with no silent
fallback — this is **correct, intentional behavior**, not a defect. Legacy
Pro/Max real-artifact acceptance tests are **skipped** in-sandbox because the
ignored weight fixtures are not installed; the tests themselves are unchanged
and are not prerequisites for the built-in processor.

---

## 6. Security risks and constraints

**Verified controls (in place):** AES-256-GCM credential vault; CSRF
(`x-aetheris-request: 1` + `Sec-Fetch-Site`); SSRF/DNS guard + trusted origins;
OAuth/PKCE with PKCE S256, OIDC discovery/JWKS, refresh rotation; encrypted
grant store; owner-only credential management; input/file validation; append-only
audit ledger; plugin forbidden scopes; MCP untrusted-result sanitization and
approval gating; provider revision guards; consent gates for billable inference.

**Environment constraints (this sandbox):**
- **No Docker/Podman** — Compose runtime validation cannot be executed here;
  container-success claims must not be made from this environment.
- **No GPU** — large-scale image/video training cannot run; CPU-compatible
  development is the baseline.
- **No live vendor credentials** — no live provider qualification or billable
  generation was run. Fixture/deterministic tests are **not** live vendor
  evidence.
- **OSS scanners absent** (Semgrep, Gitleaks, Trivy) and ZAP container-gated —
  external scanner qualification not completable here.
- **No model weight artifacts** in the workspace; Pro/Max fixtures not installed.

**Outstanding security gaps to address in later phases:** light-theme
contrast/accessibility review; plugin sandboxed execution runtime (executable
plugins are not yet isolated beyond manifest/signing); MCP server
origin/token isolation once the server is built; billing-authorization
boundaries once metering exists; malware scanning for uploads.

---

## 7. Duplicate components and reusable infrastructure

**Duplicate / overlapping:** The image and video areas share provider-wire
plumbing; the separate Studio applications (when built) should reuse the
existing `media/` job + validation primitives rather than re-implementing them.
No true duplicate implementations were found — the codebase is deliberately
shared-primitive.

**Reusable infrastructure (do not reimplement):**
- Provider wires (`providers/wires/`, ~45 adapters) + `openai-compatible.mjs`.
- Credential vault (`online/store.mjs`) — AES-256-GCM, multi-account.
- MCP layer/authority/schema — reuse for the external MCP server.
- Plugin manifest/registry/signing — reuse for the marketplace.
- Model registry + qualification/evidence/signing — reuse for the 9 Klyvaron
  records.
- Media jobs/validate/workflow — reuse for Image/Video Studio job engines.
- Audit ledger, storage, telemetry, policy, router.
- Release qualification framework + CI workflows.

---

## 8. Documentation status

Existing (relevant): `docs/01-audit.md`, `02-architecture.md`, `03-status.md`,
`04-setup.md`, `05-security.md`, `11-klyvaron-family.md`, `17-model-catalog.md`,
`20-accounts-and-sign-in.md`, `27-provider-framework.md`,
`30-hosted-byok.md`, `33-model-independent-klyvaron.md`,
`36-final-engineering-report.md`, provider-connection reports, release
qualification docs.

**Not yet created (directive §22):** `docs/architecture/system-architecture.md`,
`docs/architecture/platform-services.md` (this audit creates the
`architecture/` directory), `docs/plugins/plugin-specification.md`,
`docs/plugins/plugin-developer-guide.md`, `docs/plugins/marketplace-operations.md`,
`docs/mcp/mcp-architecture.md`, `docs/mcp/mcp-client-guide.md`,
`docs/mcp/mcp-server-guide.md`, `docs/models/klyvaron-family.md`,
`docs/models/klyvaron-image.md`, `docs/models/klyvaron-video.md`,
`docs/models/model-release-policy.md`, `docs/applications/image-studio.md`,
`docs/applications/video-studio.md`, `docs/applications/creative-workspace.md`,
`docs/applications/automation-studio.md`, `docs/security/security-architecture.md`,
`docs/release/final-qualification-report.md`.

---

## 9. Recommended migration sequence

Aligned to the directive's phases, using existing infrastructure and never
replacing working adapters:

1. **Phase 0 (done here):** audit + machine-readable baseline.
2. **Phase 1 — Platform foundation:** extend inference gateway, asset service,
   job orchestrator; add **usage metering + billing-readiness** (the clearest
   missing foundation piece); document service interfaces. CPU-only.
3. **Phase 2 — Plugin marketplace:** complete plugin lifecycle
   (install/configure/authorize/enable/disable/update/rollback/uninstall/audit),
   build the marketplace UI, Plugin SDK, validation CLI, developer docs.
4. **Phase 3 — MCP ecosystem:** add **STDIO transport** client, build the
   **external RAGAM MCP server**, management UI, SDK/templates.
5. **Phase 4 — Image Studio:** separate application reusing `media/` jobs;
   connect existing image wires; support the three image models when qualified.
6. **Phase 5 — Video Studio:** separate production application (storyboard,
   timeline, render queue); connect existing video wires.
7. **Phase 6/7 — Klyvaron image & video development:** Track A (licensed
   foundation) + Track B (first-party) research programmes; the 9 records
   advance from `planned` only with real, verifiable evidence.
8. **Phase 8 — Creative + Automation workspaces:** integrate image→video→audio
   lineage; build Automation Studio workflows.
9. **Phase 9 — Commercial/developer platform:** API keys, webhooks, SDKs,
   usage dashboard, versioned APIs.
10. **Phase 10 — Final qualification:** full regression, security, deployment,
    artifact and release qualification; per-component readiness (never a
    single misleading claim).

**Standing constraints for every phase:** preserve existing adapters and tests;
no silent provider/model fallback; no fixture-as-live claims; no
external-foundation-as-first-party claims; no weight release without verified
licensing/provenance; no public release without explicit authorization.
