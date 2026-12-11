<p align="center">
  <img src="assets/aetheris-omni-logo.svg" alt="Aetheris Omni — your self-hosted AI workspace" width="760" />
</p>

<p align="center">
  <strong>Your workspace, on your own device. Self-host independently.</strong><br />
  <sub>Open-source · Private per-person installs · Your cloud or local-model connectors · No offline mode</sub>
</p>

<p align="center">
  <a href="https://github.com/rajaram-2005/ragam/archive/refs/heads/arena/132a266b-ragam.zip"><img src="assets/cta-download.gif" alt="Download the Aetheris Omni source ZIP" width="280" /></a>
  <a href="#download-and-run-on-windows"><img src="assets/cta-setup.gif" alt="Open the Windows setup guide" width="280" /></a>
  <a href="docs/27-provider-framework.md"><img src="assets/cta-providers.gif" alt="Explore the provider API catalogue" width="280" /></a>
</p>

<p align="center">
  <sub><a href="https://github.com/rajaram-2005/ragam/archive/refs/heads/arena/132a266b-ragam.zip">Download ZIP</a> · <a href="#download-and-run-on-windows">Windows setup steps</a> · <a href="docs/27-provider-framework.md">Provider catalogue</a></sub>
</p>

# Aetheris Omni

Aetheris Omni is an AI workspace, not a model. **Ragam Founder Edition 1.0 targets one owner-operated installation on the founder's Windows PC.** Team and enterprise capabilities remain optional future expansion. No central Ragam server, account, Vercel project or Supabase database is required. Use the desktop app, the [cross-platform personal launcher](docs/personal-self-host.md), or Docker at **http://localhost**. There is **no product offline mode**: choose your own cloud connector or optionally run downloaded models in Ollama, llama.cpp or another supported local runtime. Cloud use still needs your own credentials and explicit request approval; the provider bills your account.

**Klyvaron's built-in Chat path is model-independent.** It uses deterministic parsing, extractive summaries, lexical comparison, local BM25 retrieval and bounded workflows; it does not require model training, model weights, a download, provider credentials or network access. Lite, Pro and Max change context and workflow limits, not model identity. This is not open-ended language reasoning; unsupported inference is not implied. See [model-independent Klyvaron](docs/33-model-independent-klyvaron.md).

**Tokenizer correction (2026-11-06):** the JavaScript and Python stemmers now index the parts of hyphenated terms with cross-language parity. This changes archived retriever measurements: the 0.1.0 configuration now measures MRR 0.787269 instead of the archived 0.849702. The archived model card is dated-corrected, no weight payload is present in this checkout, and no replacement model artifact or production release is claimed. See [the improvement-cycle erratum](docs/07-improvement-cycle.md).

> **Important distinction:** “hosted locally” describes where the Aetheris Omni app and its workspace run. The built-in Klyvaron text processor is local and deterministic. If you switch to an optional cloud-model provider, the prompts you send go to that provider and its usage terms and charges apply. Native Klyvaron Image and Video use procedural HSG engines in Core by default; configured media adapters remain optional and are called only when explicitly selected. No pretrained HSG weights are required.

**Image & Video Studios:** large validated-output canvases, all six native HSG profiles,
searchable generation-provider catalogues, and one local asset tray for text, PDFs,
images, audio and video. An explicitly approved compatible Chat model can analyse
references into an editable brief; generation is a separate reviewed action. See
[creative studio workflows and limits](docs/creative-studios.md). Catalogue support
is not live vendor qualification; native HSG is procedural, not learned photorealism.

**Five product areas:** Chat · Image · Video · Plugins · MCP<br>
**Product version:** 0.2.0 · [Release notes](docs/26-release.md) · [MIT license](LICENSE) · [Founder Edition 1.0 release scope](docs/38-founder-edition-1.0.md)

> **Private device workspace + owner contact:** every user keeps an independent workspace on their own device; no company server, enrollment or VPN is required. Chat includes an optional public Telegram **Contact owner** link: no messages, files or credentials are automatically attached. Configure a public username in **Chat → Workspace preferences**; no bot token is needed. The older shared-company connector is hidden by default and retained only as an advanced opt-in. See [private workspace/contact setup and privacy](docs/private-device-contact.md). Separate shared-team deployments, if explicitly wanted, still use the [company guide](docs/company-workspace.md).

> **Provider connections:** the self-hosted workspace includes a searchable [Provider Connection Center](docs/provider-connection-center.md). See the [implementation/evidence report](docs/provider-connection-report.md) for fixture-tested support, the qualified OpenRouter PKCE key flow and pending cloud/identity work. No live vendor connection is implied by catalogue coverage.

**Automatic enquiries:** open **Help & enquiries** from the sidebar (or the mobile navigation menu) for reviewed product FAQs. It answers without a model or private-workspace access, shows its documentation sources, and offers the optional owner contact for unknown enquiries. This is a bounded English FAQ helper, not a general AI. A separate [owner-side Telegram auto-reply service](docs/telegram-enquiry-bot.md) (**Ragam · @klyvaron_bot**) now reuses the reviewed product FAQs; it must be explicitly configured and run with a rotated private token, and is not a live deployment. See [enquiry assistant and Telegram next phase](docs/enquiry-assistant.md).

## Check the documented features

The [70-feature qualification map](docs/workspace-feature-qualification.md) links the active inventory to source, specifications and regression tests. Run `npm run features:check` for traceability, or follow the guide to run `npm run features:verify` for whole-workspace tests and real-browser workflows. Evidence distinguishes automated contracts from missing implementation and owner/device/provider qualification. `--require-operational` fails while those requirements remain; a green fixture suite is not “every feature works.”

## How Aetheris Omni is different

Aetheris Omni takes a deliberately user-controlled, provider-connected approach. These are architectural choices—not claims that every hosted AI product works the same way.

| Design choice | What it means in practice |
|---|---|
| **Independent per-person deployment** | Desktop, the personal Node launcher and Docker keep a private single-user workspace on your computer. The older Vercel/Supabase edition is retained as historical code, not an active Web build option. |
| **You choose the AI connection** | Connect a supported provider and explicitly select a model it returns. Aetheris Omni does not silently switch providers or invent model listings. Provider API use may cost money; the app does not include or pay for it. |
| **Local mode stays private** | Default Compose binds to `127.0.0.1`. Optional LAN mode adds one shared Caddy password and private HTTPS for a trusted home network; it is still one user, not individual accounts. Never expose it to the public internet. |
| **External tools require deliberate approval** | In the local workspace, remote MCP and plugin calls are shown as external actions and require per-call approval; Ragam does not download and execute remote plugin code. The historical hosted BYOK scope exposes neither MCP nor Plugins. |
| **Status is kept honest** | Contract-tested adapters and synthetic fixtures are not presented as live vendor verification or proof of model performance. |
| **Five clear local-workspace areas** | The local Docker edition has Chat, Image, Video, Plugins and MCP. Its Provider Settings is a dialog, not a sixth area. The historical hosted BYOK edition provides account-backed Chat and Provider Settings only. |

### Where the app, data and prompts go

- **Local deployment:** app, conversation/workspace data, provider settings and generated files stay in the local Docker volume.
- **No central dependency:** the active Web build cannot switch to the old hosted BYOK service through a build-time flag. Historical hosted modules and migrations are retained without deploying, migrating or deleting any remote data.
- **Cloud AI requests:** when you configure and use a cloud provider, the request goes to that provider. Check its privacy, retention and pricing terms before sending sensitive information.
- **Localhost is not offline AI:** the browser address `http://localhost` means the app is on your computer. Chat with a cloud model still needs internet and sends the request to the selected vendor. No model weights are included.
- **Local-mode accounts:** the Compose app remains single-user and has no email, account creation, or individual sign-in/password reset. Optional LAN Basic Auth is one shared access password, not separate accounts. The historical hosted BYOK edition uses Supabase Auth; it is not required or selected by the personal installation.

## Download and run on Windows

This is a source-code download, not a conventional `.exe` installer. The checked-in Windows launcher guides the local Docker setup; you do not need to type terminal commands.

### Before downloading

1. **Have Docker Desktop installed.** If it is already installed, skip this step. Otherwise, download it from the [official Docker Desktop page](https://www.docker.com/products/docker-desktop/) and follow Docker's on-screen installation instructions. Docker Desktop and licensing terms are managed by Docker, not by this repository.
2. **Start Docker Desktop** and wait until it reports that its Engine is running. Leave Docker Desktop open while you use Aetheris Omni.
3. A first start needs an internet connection so Docker can download the app's build dependencies and container images. It does **not** download AI model weights.

### Download the project files

1. Open the [Aetheris Omni source repository](https://github.com/rajaram-2005/ragam/tree/arena/132a266b-ragam) in your browser.
2. On GitHub, click **Code**, then **Download ZIP**. Save the ZIP somewhere you can find it, such as your Downloads folder.
3. In File Explorer, open Downloads, right-click the ZIP, and select **Extract All…**. Choose a folder you can keep, then click **Extract**. Do not try to run the launcher from inside the ZIP preview.
4. Open the extracted project folder. You should see files such as `compose.yaml` and the `scripts` folder. Keep this folder; it is the project source used to build and update the app.

### Start the local app

1. Confirm Docker Desktop still says its Engine is running.
2. In the extracted folder, open **scripts**, then double-click **Start-Ragam.cmd**. The repository and launcher still use the technical name “Ragam”; the product name in this guide is **Aetheris Omni**.
3. The launcher checks Docker, creates a local `.env` from safe defaults if needed, builds and starts the containers, and opens your browser at **http://localhost**. The first build can take a while. Let it finish; do not close Docker Desktop during startup.
4. If the page does not appear immediately, wait for the build/startup to finish and refresh `http://localhost`. For errors, see the [Windows setup and troubleshooting guide](docs/22-self-hosted-deployment.md).
5. The end-user Docker app has no email, account creation or sign-in flow; the workspace is ready without registration. Nothing contacts an AI provider until you configure/test a connection or send a request.

### Connect a provider (optional)

1. In the app, open **Provider Settings**.
2. Choose a provider you already have access to and **connect your own provider key** by entering its API key in the provider form. Do not paste a key into a chat message, issue, or support request.
3. Save the connection and explicitly choose **Test connection**. Provider API access is separate from consumer subscriptions (for example, ChatGPT or Claude subscriptions may not include API usage). Provider usage may incur charges; check its current terms and pricing directly.
4. Chat defaults to Klyvaron's built-in model-independent processor. If you deliberately choose the optional provider engine, select a model returned by that provider; Aetheris Omni does not silently substitute a model if it fails.

The app itself does not provide a hosted AI subscription, provider credentials, paid tier or bundled inference. The [provider matrix](docs/27-provider-framework.md) distinguishes supported API contracts from live verification; no live vendor call is implied by a fixture test.

### Stop, restart and protect your data

- To stop the containers but keep your workspace, double-click **scripts/Stop-Ragam.cmd**. Start again with **scripts/Start-Ragam.cmd**.
- To make a backup or restore one, double-click **scripts/Backup-Ragam.cmd** or **scripts/Restore-Ragam.cmd** and follow the file pickers. Store both the archive and checksum together on an encrypted drive; backups contain private workspace data and provider settings.
- Do **not** delete the Docker volume or use a “remove volumes” option for routine stopping or updates. That volume holds your workspace.
- Keep the default `127.0.0.1` binding unless you deliberately configure the guarded [LAN mode](docs/22-self-hosted-deployment.md). Never expose the no-account Docker workspace to the public internet or forward its ports through your router.

## Supported user interfaces

| Interface | What you use it for |
|---|---|
| **Windows launcher** | Double-click [`scripts/Start-Ragam.cmd`](scripts/Start-Ragam.cmd). Docker Desktop must be running. |
| **Browser app** | Open `http://localhost`. Caddy serves the UI and forwards same-origin `/api` requests to your local Core service. |
| **Stop without deleting data** | Double-click [`scripts/Stop-Ragam.cmd`](scripts/Stop-Ragam.cmd). Docker volumes and data remain. |
| **Backup / restore** | Double-click [`scripts/Backup-Ragam.cmd`](scripts/Backup-Ragam.cmd) or [`scripts/Restore-Ragam.cmd`](scripts/Restore-Ragam.cmd). Use an encrypted location for sensitive archives. |
| **LAN-only Docker access** | Use [`scripts/Start-Lan-Ragam.ps1`](scripts/Start-Lan-Ragam.ps1) to configure a private bind address, a shared password and Caddy internal HTTPS; install its local CA certificate on your own client devices. Do not port-forward it to the internet. |
| **Other Compose-compatible platforms** | Use [`compose.yaml`](compose.yaml) with its loopback-only default, or follow the guarded LAN overlay in the [deployment guide](docs/22-self-hosted-deployment.md). |
| **Cross-platform desktop preview** | Windows x64/ARM64, Linux x64/ARM64, and macOS Intel/Apple Silicon installers are built by the [Desktop Packages workflow](.github/workflows/desktop.yml). Packages are unsigned CI artifacts, not yet a signed public release. |

For a desktop source preview, install Node.js 22.12 or later, then run `npm run desktop:install` and `npm run desktop`. The desktop wrapper starts Core and serves the UI only on loopback; workspace data stays in the operating system's Ragam application-data directory. It does not expose a LAN or public listener.

The installers do **not** bundle or silently download model weights. Klyvaron Chat Lite/Pro/Max are deterministic processing profiles; Image and Video Lite/Pro/Max are native HSG procedural resource profiles. Optional Chat provider assignments are separate integrations. Native media generation never silently substitutes an external provider.

The supported deployment target is an independent personal self-host. The older [hosted BYOK guide](docs/30-hosted-byok.md) is historical; that edition is not selected by the active Web build.

## Product capabilities and current limits

The product has exactly **five primary areas: Chat, Image, Video, Plugins and MCP**. Provider Settings is a dialog; history, memory, safety and other internals stay inside the relevant areas.

- **Chat, Image and Video:** Chat defaults to the deterministic, model-independent Klyvaron processor for text inspection, extractive summaries, pattern extraction, lexical comparison, local evidence retrieval and bounded arithmetic. It does not claim open-ended reasoning. An optional provider engine has 22 individually adapted Chat API contracts; the local workspace and hosted Chat also offer Manufacturing Operations guidance for selected model requests, not for the deterministic processor. Image and Video default to native HSG procedural engines (Lite/Pro/Max resource profiles). The catalogue also retains 10 Image adapters (including local ComfyUI) and 5 Video adapters; each is a separate, explicitly selected connection and remote APIs may bill. The committed 3D scene graph is included in Image requests; the editable scene timeline/storyboard is validated and passed to Video rendering. HSG is procedural rather than trained neural image/video generation. Image edit, image understanding and video understanding remain unavailable until an adapter and end-to-end qualification exist. Klyvaron Chat does not interpret binary image/audio/video input. Remote APIs may charge; provider tests use fixtures and make no live vendor calls.
- **Plugins and MCP:** reviewed built-ins plus owner-managed HTTP/Streamable HTTP connections. Remote calls need explicit approval; downloaded remote code is not executed.
- **Provider catalogue:** currently 46 entries (23 ready, 22 gateway_only, 1 pending: 8 Chat plus 15 Image/Video adapters are ready); see the [provider landscape and cost boundary](docs/31-provider-landscape.md). A listed consumer product is not automatically an API integration; only documented public APIs are represented. The catalogue is not an exhaustive inventory of every provider worldwide.
- **Verification:** the catalogue distinguishes adapter status from live vendor verification. Tests use synthetic fixtures and make no vendor calls. No provider has been live-qualified as part of this repository work.

For full evidence and technical details, see the [provider framework](docs/27-provider-framework.md), [product status](docs/03-status.md), [self-hosted deployment guide](docs/22-self-hosted-deployment.md), and [release notes](docs/26-release.md).

## Project and engineering documentation

This repository is named `ragam`, and some code, container and launcher filenames retain that implementation name. **Aetheris Omni** is the product-facing name used in this README. The stack is Docker Compose only; the Node/Vite commands later in this README are for repository development, not end-user installation.

---

## Retained legacy architecture and verification history

The following documents the earlier neural-model research foundation. Those model artifacts are not required by the active model-independent Klyvaron processor; experimental local inference remains a separate optional path.


An **online-first** AI platform built by integrating two repositories into one system:
[`Aetheris-`](https://github.com/rajaram-2005/Aetheris-) (application and
orchestration) and [`sparsiz`](https://github.com/rajaram-2005/sparsiz) (research and
compute optimisation). The active product is online-only: chat, image and video requests go to
the provider connection you configure, and an internet connection is required for AI
functionality. Local runtimes (Ollama, llama.cpp, vLLM, LocalAI) remain optional developer and
self-hosted integrations and do not dictate the architecture. Optional catalog metadata refresh
is separate from inference consent.

This is **not** a concatenation of the two. Each was audited first
([`docs/01-audit.md`](docs/01-audit.md)), responsibilities were assigned by
capability, duplication was removed, and conflicting interfaces were resolved.
Provenance for every adopted piece is in
[`third-party/NOTICES.md`](third-party/NOTICES.md).

---

## Five product areas

**Chat · Image · Video · Plugins · MCP**

Nothing else is a top-level section. Upstream Aetheris exposed twelve navigation
entries; training, memory, safety, model management, God Core orchestration,
benchmarking, resource management and execution control are now **internal
services** surfaced inside the five areas that need them. The mapping is recorded
in code (`apps/web/src/areas.js`) and enforced by a test — a sixth area, or any
internal service promoted to a navigation entry, fails the build.

| Area | What it does | Current boundary |
|---|---|---|
| **Chat** | Defaults to model-independent Klyvaron deterministic processing; optional model-backed Chat supports streaming and opt-in account-local memory/knowledge context. The transcript adds local-only search/filter, message pins, Markdown export, keyboard shortcuts, opt-in client-side JSON syntax validation, catalogue context-limit reporting, provider fabric evidence, and a Phase 3–9 local orchestration panel. | Built-in processing is bounded to documented deterministic tasks; model-backed inference requires an explicitly selected provider and model. Transcript tools, provider fabric and orchestration are contract-tested only, never live-verified; live qualification, model inference, sandboxes, deployments and release publication remain blocked. |
| **Image** | Generates PNG artifacts through the native Klyvaron HSG ImageStudio and durable job queue. | No provider credentials or external generation service; Lite/Pro/Max are procedural resource profiles, not trained diffusion models. |
| **Video** | Submits video-generation jobs, exposes progress/cancellation, and validates that the result is genuine video rather than a still image. | Requires a configured provider. No video model or inference runtime is bundled locally. |
| **Plugins** | Reviewed built-ins plus owner-managed Ragam HTTP plugin connections, with manifest/schema validation and permission preflight. | Remote plugin code is never downloaded or executed. The remote endpoint receives arguments only after per-call consent; only `service.external` scope is grantable. |
| **MCP** | Reviewed in-process servers plus owner-managed Streamable HTTP connections, discovered tools, schema checks and risk gates. | Remote tool calls are always classified as external and require per-call approval. Remote results remain untrusted data. |

Image and Video requests go to the provider you choose; their adapters and synthetic
fixtures do not establish live-provider performance. Provider Settings and the model
picker are controls inside the app, not additional product areas.

| Internal service | Where it appears |
|---|---|
| Model routing | Chat → routing decision, candidates, rejection reasons |
| Model management | Chat → registered models table |
| Private knowledge pipeline | Chat → ingest, search, citations, retention |
| God Core lifecycle | Chat → eight-phase task lifecycle with budgets and verification |
| Safety / data classification | Chat composer + per-message classification chips |
| Resource management | Sidebar hardware card; Image and Video echoes |
| Media validation | Image/Video → job detail, rejection reasons, artifact sha256 |
| Execution control | Image/Video job cancellation; Chat generation Stop; task pause/resume/cancel |
| User-authorized knowledge and memory | Chat → local knowledge and approved-memory controls; saving is explicit, account-scoped and separate from ordinary session history. This stores user data and does not train a model. The retained model-adaptation worker is an optional legacy research subsystem, not part of Klyvaron processing or its normal setup. |

---

## Developer quick start

```bash
# Core uses Node's standard library; it has no dependency install step.
node services/core/src/server.mjs  # Core on 127.0.0.1:8790; no account/email flow

# In another terminal, install the locked Web dependencies and start the UI.
npm ci --prefix apps/web
npm run web                               # UI, proxies /api to core
```

For the optional Fabric service and its test tools, install into an isolated
virtual environment (macOS/Linux):

```bash
python3 -m venv services/fabric/.venv
services/fabric/.venv/bin/python -m pip install -e 'services/fabric[dev]'
# Point the test runner at that environment when running all suites:
AETHERIS_PYTHON="$PWD/services/fabric/.venv/bin/python" npm test
```

The root `package.json` is a script runner, not a dependency workspace. The only
npm dependency tree is `apps/web`; `npm ci --prefix apps/web` installs it from the
lockfile. Core has zero npm dependencies. Fabric needs NumPy at runtime and pytest
for tests; the `[dev]` extra installs both. **Do not install PyTorch** for normal
setup or tests—no GPU or model weights are required.

Requirements: **Node ≥ 22.12** — the core service needs ≥ 22.5 for `node:sqlite`
and the web app's build tooling (Vite 8) needs ≥ 22.12, so the higher bound
applies — and, for Fabric voice compatibility, **Python ≥ 3.11 + NumPy + JAX**. No GPU. No Image/Video model weights are
downloaded.

```bash
npm test          # 2800 tests: core 1582, web 377, fabric 841
```

The old Fabric and from-scratch model-training commands are retained as separate
research tooling only. They are not Klyvaron processing, do not turn user input into
training data, and are not required to run the product or save user-authorized knowledge.
No model release is implied by their presence. The optional Qwen LoRA smoke path is also
legacy research, separate from normal setup, and has not been executed. If someone is
specifically auditing that path, its runner bootstraps reviewed torch/Transformers/PEFT
packages on an internet-connected machine with about 8 GB RAM:

```bash
python services/fabric/remote/run_smoke_local.py --workdir ./aetheris-smoke
# then inspect aetheris-smoke/status.json
```

CI runs the full suites on every push and pull request
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) across six jobs: one per
component, a Docker Compose build/health/persistence/restore smoke, documentation
checks, and suite-count verification plus tests for the separate legacy release-gate code. An earlier full CI run
[41394564087](https://github.com/rajaram-2005/ragam/actions/runs/41394564087) passed all
1,916 tests (Core 985, Web 109, Fabric 822), plus release verification and the
loopback-only Compose persistence/restore smoke. Since then, follow-on onboarding, history, project organization and Chat parity work have expanded the test suites. Before Provider Connection Center, the tree had 2,061 tests (Core 1,086, Web 143, Fabric 832). The full Core suite passed 1,082/1,086 with four skipped real-artifact acceptance cases because the ignored Pro/Max fixtures are not installed locally; the acceptance test remains intact. Core test files run serially in CI and an in-flight acceptance run is not cancelled by a newer commit. Legacy weights are used only by that compatibility test, never by app startup or desktop packaging. Web passed 143/143 and the production bundle built. On the historical Arena branch, Fabric passed 837/837 with NumPy, JAX, PyAV and Pillow installed. That run predates the native HSG migration; current Fabric no longer installs PyAV or Pillow and retains only Chat/Voice compatibility tests. Documentation/release consistency tests passed 67/67, and the security regression passed 16/16. Signing and qualification-capture tests use synthetic fixtures and do not establish a production signature or qualification. Commit `bc6fe42f15aa04428a79babb13e349a0be8ada79` on this Arena branch passed CI run [43807333157] (six jobs; the production evidence gate was skipped) and Desktop run [43807333164] (all four platform jobs). See [the supplementary CI log](docs/release/evidence/arena-ci-runs-supplementary-2026-11-16.log). The Compose smoke is not a Trivy/ZAP scan, and unsigned package outputs are not signing evidence. Open-source scanner qualification was NOT TESTED on that commit; required-signature verification and full release qualification remain unestablished. The tracked [36 — Final engineering report](docs/36-final-engineering-report.md) records the passing `main` CI run [42352898134](https://github.com/rajaram-2005/ragam/actions/runs/42352898134) and Desktop run [42352898123](https://github.com/rajaram-2005/ragam/actions/runs/42352898123) on `36fef57`. The added Chat API paths use deterministic contract fixtures;
neither the tests nor CI made live vendor calls. The
Fabric job tests the retained retriever experiment's gate in **both** directions. This is
separate from the active model-independent Klyvaron processor and is not evidence that a
Klyvaron model has been released.

End-user setup and troubleshooting: [`docs/22-self-hosted-deployment.md`](docs/22-self-hosted-deployment.md). Developer environment variables and repository setup: [`docs/04-setup.md`](docs/04-setup.md).

> **Do not `pip install torch` for normal development or tests.** The Fabric service
> is NumPy-only. Only the explicit optional LoRA command above bootstraps torch and
> its model stack; use that runner rather than adding torch to Fabric's dependencies.

---

## What actually works

On a machine with **no language model installed** — which is the default state of
this repository — the core service reports:

```
readiness     degraded
local models  0 ready
limitation    no local chat model is installed; /api/chat will return no_model_available
limitation    native HSG Video generation is available through the procedural renderer; it does not provide unrestricted cinematic text-to-video
              than substitute a still image
```

That is the correct output, not a failure. Install Ollama, pull any chat model,
re-probe, and the same code path serves real inference
([`docs/04-setup.md` §6](docs/04-setup.md)).

Verified by test, on this host, with no external service:

- **Offline enforcement is real, not cosmetic.** A recording `fetch` spy proves
  `api.openai.com`, `api.example.com`, `huggingface.co` and `api.anthropic.com` are
  rejected under `strict_offline` without opening a socket or resolving DNS — while
  a real loopback server speaking the Ollama wire protocol still completes a genuine
  chat round-trip. Offline does not mean nothing works.
- **No credential reaches a response.** Seven endpoints swept for a configured API
  key and any prefix of it; `publicConfig` carries `keyConfigured: true`, never a
  value.
- **A still image is never presented as generated video.** Magic-byte sniffing plus
  `assertGenuineVideo` fail the job with the reason recorded and the refusal audited.
- **Plugin and MCP permissions hold.** A missing required argument is `403`;
  an unapproved destructive tool call is `409`; granting an elevated scope is *not*
  consent to use it — an approval must name the scope.
- **Unvalidated weights cannot replace a release.** A 3-epoch run scores below the
  MRR floor, so release fails and `released` is `null`.
- **A plan-only task never reports success.** It ends `partial`, naming the heuristic
  intent detection, the absent executor and the unverified results.

Status of every acceptance criterion, with evidence:
[`docs/03-status.md`](docs/03-status.md).

---

## Components

| Component | Stack | Source lines | Test lines | Dependencies | Tests |
|---|---|---|---|---|---|
| `services/core` | Node 22 ESM | 53,474 | 35,690 | **zero npm packages** | 1582 |
| `services/fabric` | Python 3.11 | 15,803 | 10,967 | NumPy only | 841 |
| `apps/web` | React 18 + Vite | 13,231 | 5,357 | pdfjs-dist, react, react-dom | 377 |



**Current suite inventory:** 2800 tests: core 1582, web 377, fabric 841.

#### Historical CI context (pre-HSG migration)

The following is retained as a historical baseline and does not describe the current provider catalogue, dependencies, or release status. An earlier full CI run [41394564087](https://github.com/rajaram-2005/ragam/actions/runs/41394564087) passed all 1,916 tests (Core 985, Web 109, Fabric 822) and six jobs, including release verification and the loopback-only Docker Compose health/persistence/restore smoke. Before Provider Connection Center, the tree had 2,061 tests (Core 1,086, Web 143, Fabric 832). The full Core suite passed 1,082/1,086 with four skipped real-artifact acceptance cases because the ignored Pro/Max fixtures are not installed locally; the acceptance test remains intact. Core test files run serially in CI and an in-flight acceptance run is not cancelled by a newer commit. Legacy weights are used only by that compatibility test, never by app startup or desktop packaging. Web passed 143/143 and the production bundle built. On the historical Arena branch, Fabric passed 837/837 with NumPy, JAX, PyAV and Pillow installed. That run predates native HSG; the current Fabric lock excludes PyAV and Pillow and retains Chat/Voice compatibility dependencies. Documentation/release consistency tests passed 67/67, and the security regression passed 16/16. Commit `bc6fe42f15aa04428a79babb13e349a0be8ada79` on this Arena branch passed CI run [43807333157] (six jobs; the production evidence gate was skipped) and Desktop run [43807333164] (all four platform jobs). See [the supplementary CI log](docs/release/evidence/arena-ci-runs-supplementary-2026-11-16.log). The Compose smoke is not a Trivy/ZAP scan, and unsigned package outputs are not signing evidence. Open-source scanner qualification was NOT TESTED on that commit; required-signature verification and full release qualification remain unestablished.

The core service has **no npm dependencies at all** — that is why the root
`package.json` is a script runner rather than an npm workspace: hoisting the web
app's 59-entry dependency lockfile over it would give the core a dependency surface it does not
have and make that property unverifiable.

Architecture, component responsibilities and enforcement points:
[`docs/02-architecture.md`](docs/02-architecture.md). Cross-provider assistant feature-parity audit and staged roadmap:
[`docs/29-assistant-platform-parity.md`](docs/29-assistant-platform-parity.md).

---

## Aetheris Lite

Three first-party artifacts exist, and all three are real.

### A language model, trained from nothing

**`aetheris-lite-lm@0.1.1`** — a **359,616-parameter character-level transformer**
trained from random initialisation, in pure NumPy, on this repository's own text.
No pretrained weights, no PyTorch, no GPU, no downloads. It supersedes
`@0.1.0` (359,136 parameters), whose figures stay published as a superseded record.

This exists because every route to *fine-tuning someone else's* model was blocked —
`huggingface.co` and `download.pytorch.org` are unreachable, `llama-cpp-python` ships
no manylinux wheel for this platform, and there is no `.gguf` or `.safetensors`
anywhere on the host. Training from random initialisation needs none of that.

The gradients are derived by hand and **every one is checked against a central finite
difference**. That check found a real bug on its first run: the positional-embedding
gradient scattered with a `(T, B)` layout while the hidden state is `(B, T)`. It
reported `pos: exceeds tolerance by 1.6e-01` and nothing else would have noticed.

> **This is not a good language model, and it is not presented as one.** Its output is
> mostly meaningless. It proves the pipeline — data validation, a disjoint split,
> hand-derived backprop, held-out evaluation against computed uniform/unigram/bigram
> baselines, a versioned card and a release gate that refuses. Its limitations are
> generated onto its own model card, not tucked into a footnote.

It **is** reachable from `/api/chat`, and that is the point rather than an oversight:
the artifact is registered as a local provider, an ordinary request is refused with
`model_not_instruction_tuned` (**501**) unless the model is pinned by id, and a pinned
request returns a continuation labelled as one, carrying the model's own limitations.
The model never answers as if it were an assistant. See
[`docs/08-aetheris-lite.md`](docs/08-aetheris-lite.md) and
[`docs/11-klyvaron-family.md`](docs/11-klyvaron-family.md).

The family does not compete. It is built for two things instead — knowing what is
current, with a date and a source, and understanding what the user expressed across a
session, quoted from their own words — and it refuses benchmark-superiority claims in
code rather than in a disclaimer. Pro and Max are **unbuilt** and **this family's own
models**: presets of `aetheris-core-v1` trained from random initialisation, with the two
differentiators as parts of the model rather than wrappers around it, on the user's own
accelerator (CUDA, ROCm, Metal, Vulkan, an OpenVINO GPU or NPU). No third-party weights are
involved anywhere in the plan — and no weights exist yet. See
[`docs/22-klyvaron-differentiation.md`](docs/22-klyvaron-differentiation.md) and
[`docs/23-training-free-tiers.md`](docs/23-training-free-tiers.md) — and
[`docs/24-own-models.md`](docs/24-own-models.md), which records the decision that Pro and Max are
trained models of this family's own architecture rather than someone else's weights behind a tier label.

### A second language model, on a corpus that was assembled and licensed

**`klyvaron-mini-lm@0.1.0`** — a **1,421,952-parameter character-level transformer**, the `mini`
preset of the same `aetheris-core-v1` architecture, trained from random initialisation on **9.87 MB
of text assembled from seven licence-checked sources**: this repository's own text plus
`pallets/flask`, `expressjs/express`, `psf/requests`, `microsoft/TypeScript`, `pytest-dev/pytest` and
`pallets/click`. Every source is pinned to a commit SHA and its licence is read **at that commit**.
`numpy/numpy` was **refused** — GitHub reports its licence as `NOASSERTION` — so it contributed zero
bytes rather than a note that someone thought it looked permissive.

The evaluation split is **held out by source**: `pallets__click` and `psf__requests` are validation
in their entirety and supply **not one byte** of training text. On those 1,907,072 held-out
characters it reaches **perplexity 4.7342** against a bigram baseline of **15.8644** — 29.8 % of the
baseline, 3.35× better than the best non-neural one. That is a harder test than the Lite model's
file-disjoint split, and the two perplexities are not comparable with each other.

It took **8,456 s (2 h 21 min) on two CPU cores**, and the release gate recorded **one soft failure
rather than waiving it**: the wall-clock target is 3,600 s. The miss is on the card and in its
limitation list. The run's command, config, digests and outcome are in
[`docs/experiments/klyvaron-mini-lm-run.json`](docs/experiments/klyvaron-mini-lm-run.json), which
carried `status: running` until the run exited and was not written ahead of it.

> **Its output is no better in kind than the Lite model's**: character-level text shaped like source
> code and mostly meaningless. `mini` is **not a tier** and it moves nothing — Pro and Max stay
> unbuilt. What it is for is making the whole recipe real: corpus assembly, licence checking, a
> tokenizer fitted on the training split only, training, evaluation and a release gate that refuses.
> It has **not** been exported to the runtime's artifact format or verified there; that path exists
> and has not been run for these weights.

Model card: [`docs/model-cards/klyvaron-mini-lm-0.1.0.md`](docs/model-cards/klyvaron-mini-lm-0.1.0.md).

### Hardware-based execution

Klyvaron **Lite / Pro / Max** are online deployment profiles: cost-conscious hosted inference for
Lite, higher-capability hosted models for Pro, and benchmarked high-performance or distributed
inference for Max. The hardware and local-runtime machinery described below belongs to the retained
legacy service and optional self-hosted use; it is not a requirement of the active product, which
performs **no local inference and downloads no models**. Where a Klyvaron-branded feature uses a
third-party hosted model, its metadata names the actual model and provider rather than claiming
first-party weights.

The admission framework, CPU memory safeguards, and [evaluated weight-only int8
inference](docs/14-cpu-int8-inference.md) are implemented. A useful
quantized Lite assistant, native mobile packaging, and benchmark-qualified Pro/Max
models remain release gates. See [the policy and acceptance matrix](docs/13-hardware-execution-policy.md).

### The retriever

**`aetheris-lite-retriever@0.1.0`**, a 18,784-parameter dual encoder trained from
scratch by a hand-written NumPy Adam loop whose five parameter gradients all match
central finite differences to ~3e-10. Trained from scratch, not a fine-tune:
`baseCheckpoint: null`.

On held-out queries at low lexical overlap it scores **MRR 0.8497 against BM25's
0.3352** (+153.5%), with an untrained control at 0.0500. The experiment ledger
verdict is `accept`.

> **This is not a claim that Aetheris beats Mistral, Qwen, Llama, Gemma or
> DeepSeek.** None of those could be installed on this host, so no such comparison
> exists, and none is implied anywhere in this repository. The only comparison made
> is against BM25 on identical hardware, corpus, tokeniser and query strings.

The model also **loses** to BM25 on a held-out-topic split (unseen vocabulary):
MRR 0.0937 vs 0.3820. That result is kept and reported rather than dropped. And
under high lexical overlap the ledger **rejects** the model outright, because BM25
already achieves recall@5 = 1.0 and the dense model regresses it to 0.9167 — a
guard metric doing its job.

Full numbers, conditions, fairness controls and reproduction commands:
[`docs/06-benchmarks.md`](docs/06-benchmarks.md).
Model card: [`docs/model-cards/aetheris-lite-retriever-0.1.0.md`](docs/model-cards/aetheris-lite-retriever-0.1.0.md).

Three of eight pipeline stages are **blocked** on this host — SFT, preference
optimization and distillation all need weights, and the first and third need a GPU.
They are named as blocked, with reasons, in every run record. The pipeline reports
`partial`, never `completed`.

---

## Security

Enforcement lives entirely in `services/core`. The browser is a display.

- **Retained legacy-library policies (not active product modes)** — `strict_offline` (default), `hybrid`,
  `online_enabled`. A blank or invalid policy **fails safe to `strict_offline`**
  and records a warning; it never fails open.
- **Company data stays local by default.** `confidential` and `restricted` content
  needs explicit per-request authorization to leave the machine, even in `hybrid`.
- **Sixteen secret patterns**, including env-var-style credentials (`\bsecret\b`
  cannot match inside `AWS_SECRET_ACCESS_KEY` — that gap was found and fixed),
  PEM blocks, JWTs and credentials in ordinary HTTP URLs. Redaction runs before
  egress and is audited.
- **All tool output is untrusted** — schema-validated, size-bounded, control
  characters neutralised, marked `untrusted: true`, never executed as instruction.
- **Scopes are an allowlist.** Seven elevated scopes always need per-call approval;
  four (`credentials.write`, `policy.override`, `godcore.bypass`, `audit.erase`)
  can never be granted.
- **Append-only audit ledger.** Refusals are audited — an early defect returned
  capability refusals with no ledger entry, meaning the most security-relevant
  events were the ones missing.

Details, including seven open items stated plainly:
[`docs/05-security.md`](docs/05-security.md).

---

## Documentation

| | |
|---|---|
| [`docs/01-audit.md`](docs/01-audit.md) | What was found in each upstream repository, with `file:line` evidence |
| [`docs/02-architecture.md`](docs/02-architecture.md) | Design, responsibilities, enforcement points, the 12→5 mapping |
| [`docs/03-status.md`](docs/03-status.md) | Status of all twelve phases and every acceptance criterion |
| [`docs/04-setup.md`](docs/04-setup.md) | Install, run, test, make chat actually work, troubleshooting |
| [`docs/05-security.md`](docs/05-security.md) | Threat model and every control, each tied to a test |
| [`docs/06-benchmarks.md`](docs/06-benchmarks.md) | Measurements, conditions, fairness controls, what they do not support |
| [`docs/07-improvement-cycle.md`](docs/07-improvement-cycle.md) | The Sparsiz improvement cycle run on a real failure, end to end |
| [`docs/08-aetheris-lite.md`](docs/08-aetheris-lite.md) | The from-scratch model family: method, verified gradients, release gate |
| [`docs/09-distillation.md`](docs/09-distillation.md) | Distillation: the logit path that runs here, the credentialed path that does not |
| [`docs/10-hermes-audit.md`](docs/10-hermes-audit.md) | Hermes Agent audit: what was adopted, what was rejected, and why |
| [`docs/11-klyvaron-family.md`](docs/11-klyvaron-family.md) | The Klyvaron family, the six learning levels, and what is not built |
| [`docs/22-klyvaron-differentiation.md`](docs/22-klyvaron-differentiation.md) | What the family is for: the present, the person, and the comparisons it refuses |
| [`docs/klyvaron-release-governance.md`](docs/klyvaron-release-governance.md) | Mandatory per-tier production gate, lifecycle, CI behavior and current HOLD / NOT RELEASED decisions |
| [`docs/klyvaron-evidence-standard.md`](docs/klyvaron-evidence-standard.md) | Signed production evidence package schemas, verifier rules and trust roles |
| [`docs/33-model-independent-klyvaron.md`](docs/33-model-independent-klyvaron.md) | Built-in deterministic processor, tier resource profiles, tasks and limitations |
| [`docs/34-final-repair-audit.md`](docs/34-final-repair-audit.md) | Evidence-based defect inventory, PR #13 reconciliation and verification results |
| [`docs/35-release-readiness.md`](docs/35-release-readiness.md) | Release gates, artifact/checksum procedure, rollback and outstanding blockers |
| [`docs/23-training-free-tiers.md`](docs/23-training-free-tiers.md) | The composed path this family considered and refused, kept because the refusal is a checked rule |
| [`docs/24-own-models.md`](docs/24-own-models.md) | Pro and Max as this family's own models: the `aetheris-core-v1` architecture, the two differentiators as parts of it, and what training them costs |
| [`docs/12-feature-matrix.md`](docs/12-feature-matrix.md) | Every capability marked completed / partial / planned / unsupported |
| [`docs/model-cards/`](docs/model-cards/) | Versioned model cards (Markdown + machine-readable JSON) |
| [`third-party/NOTICES.md`](third-party/NOTICES.md) | Provenance, what was adopted vs replaced, licence compatibility |
| [`services/fabric/README.md`](services/fabric/README.md) | Training pipeline and experiment ledger |
| [`.env.example`](.env.example) | Every environment variable, with its real default |

---

## Honesty rules this codebase follows

Written down because they explain several results that look pessimistic.

1. **A README claim is not evidence.** Every critical assumption was inspected and
   verified. Upstream `src/runtime/` is ~65 modules of in-browser simulation; it was
   not ported, and no substitute was written.
2. **Nothing is mocked to look complete.** Where a capability cannot be real here it
   reports a limitation. There is no "prototype or simulation only" category in
   [`docs/03-status.md`](docs/03-status.md) because nothing belongs in it.
3. **Mock data is labelled in the interface** (`.fixture-tag`) and kept out of
   production success paths. The sample plugin manifest is marked *"development
   fixture"* because no server-side handler implements it.
4. **No test was removed or relaxed to obtain a green build.** Two existing
   assertions were rewritten when built-in plugins arrived — they had counted
   absolute registry size, and now assert about the plugin under test *and*
   separately verify the built-ins are present, enabled and bound. That is a
   stronger claim than the count it replaced.
5. **Failing results are kept.** The held-out-topic loss and the high-overlap
   rejection are both reported in full.
6. **No superiority claim without reproducible evidence.** None exists, so none is
   made.

---

## Licence

MIT — see [`LICENSE`](LICENSE).

Upstream attribution, the dependency licence inventory, and a note on the model
weights that could *not* be assessed:
[`third-party/NOTICES.md`](third-party/NOTICES.md). All upstream licences are
permissive and MIT-compatible; no GPL/AGPL/LGPL code is present.

`services/fabric` derives its taxonomy and recurrence from `sparsiz` (Unlicense /
public domain) and its scoring from `Aetheris-/src/runtime/faisanth.mjs` (MIT).
Both are credited in-file.

### Responsive local execution

Installed Klyvaron text models now use one shared CPU worker, incremental token
streaming, disconnect cancellation and enforced deadlines. Startup still verifies
all installed artifacts; only one selected model is cached afterward. Busy tasks
are refused, not queued indefinitely or sent online. See
[15 — Responsive local execution](./docs/15-responsive-local-execution.md) for
residency reporting, verification and the remaining release limitations.

### Universal ecosystem foundation

The [updated integration map and roadmap](./docs/16-universal-ecosystem-roadmap.md)
tracks the broader provider, agent, industry and durable-execution directive without
claiming those goals are already delivered. The [versioned model catalog](./docs/17-model-catalog.md)
adds opt-in metadata discovery inside Chat, separate from model installation,
licence approval, credentials and inference readiness.

## Universal API and personal self-host

Direct Core and desktop now start the connector-enabled private workspace on loopback. The personal launcher serves the built UI and API together; run `npm ci --prefix apps/web` once, then `npm run self-host`. The old `AETHERIS_MODE=local` strict-offline startup is removed and fails with migration guidance. Existing data and downloaded model files are not deleted. Docker uses the same personal runtime with Core bound to loopback in a shared container network namespace. See the [implementation/evidence boundary](docs/api/implementation-status.md), [generated OpenAPI 3.1](docs/api/openapi.json), [route-to-scope audit](docs/api/route-scope-audit.md), [45-provider qualification inventory](docs/api/provider-qualification.json), and [SDK](sdk/README.md). Run `npm run api:check` and `npm run api:test`. Fixture results are not live-provider or signed production release evidence.

### Cloud billing setup

The Core-backed Provider Connection Center supports owner-managed model rates and customer credit-policy configuration for **INR postpaid setup**. Account statements are private, token-only, non-payable drafts; provider-reported costs stay separate. **No payment processor is selected, automatic payments/collections are disabled, and credit limits are not enforced.** See [cloud configuration and billing boundaries](docs/api/cloud-billing.md).

An optional [Contact on WhatsApp button](docs/api/payment-contact.md) lets signed-in customers arrange payment directly with the owner. The number is privately configured, not hard-coded into source. QR display, payment claims and receipt-review APIs have been removed; old records remain archived with sharing disabled. No message is sent automatically, and no payment is collected or verified. Model pricing, usage drafts and provider costs remain available.

Visual dataset governance is a **metadata-only foundation** incorporated after the
Studios; it does not collect Studio inputs or admit training. See
[scope, integrity checks and remaining blockers](docs/klyvaron-visual-asset-intelligence.md).

Universal API provider rollout: [step-by-step progress and operator sequence](docs/universal-provider-rollout.md).
All 45 providers (30 Chat, 10 Image, 5 Video) now have universal HTTP fixture coverage, not live vendor qualification; Bedrock remains buffered, not token-streamed.
