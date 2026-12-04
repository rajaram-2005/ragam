# Local-first assistant foundation

## Product objective

Make Aetheris Omni a genuinely local-first personal assistant with an original product identity and comparable workflows to leading assistants. Product inspiration is limited to broad capability patterns: careful reasoning and coding, useful tool orchestration, multimodal interaction, and approachable conversation. Do not copy proprietary source, model weights, branding, UI assets, or claim benchmark superiority without evidence.

## Non-negotiable boundaries

- Local mode is the default and works without an account, cloud inference, provider credentials, or internet after installation and model provisioning.
- Strict offline mode blocks all external egress at the process boundary. Loopback model runtimes and local tools remain available.
- No silent provider/model fallback, silent cloud routing, background model download, automatic external search, or unapproved tool execution.
- The current local runtime remains the source of truth for installed models; never invent model IDs, model availability, context size, modality support, or speed.
- Cloud BYOK is a separately labelled opt-in mode. Local mode must not depend on it.
- Preserve local storage, loopback-only binding, encrypted credentials, audit controls, per-call remote tool approvals, and existing user data.
- Do not redistribute model weights without explicit licence review and trusted checksums.

## Target architecture

1. **Local inference gateway** — adapters for Ollama and OpenAI-compatible local servers (llama.cpp, vLLM, LocalAI); exact installed model discovery; streaming, cancellation, timeouts, bounded payloads and health reporting.
2. **Assistant orchestration** — structured task planning, context selection, tool proposal/approval/execution, result verification, retry budgets, cancellation and visible progress. The model proposes; policy authorizes.
3. **Memory and knowledge** — user-controlled conversation history, explicit durable memory, document ingestion, citations to local sources, lexical/vector retrieval and local reranking. Memory writes and sensitive context inclusion remain reviewable.
4. **Multimodal** — image understanding, local speech-to-text/text-to-speech and video understanding only when the selected local runtime/model reports and passes the relevant capability checks. Native HSG procedural image/video is a separate generator and must not be represented as a pretrained diffusion/video model.
5. **Coding and artifacts** — isolated workspace tools, read-only preview by default, explicit write/apply approval, bounded command execution, diff review, export of documents and code.
6. **Extensions** — local built-in tools and MCP; remote MCP is disabled in strict offline mode unless an explicitly trusted LAN endpoint is configured and approved per call.
7. **Desktop and installation** — Windows, Linux and macOS; model setup wizard recommends a model based on measured RAM/VRAM/disk budget and offers a manual path; installation downloads are an explicit user action with licence/size/checksum details.
8. **Privacy and safety** — strict offline egress enforcement, localhost bind, encrypted local secrets, redacted logs, data export/delete, backup/restore, safe execution and transparent capability/egress status.

## Model strategy

Do not try to train a frontier foundation model from scratch as a prerequisite. Use user-provisioned, licence-compatible local instruction models selected for the host's RAM/VRAM. Support distinct models for general chat, coding, vision, embeddings and speech where necessary. Klyvaron may evolve as a first-party model family, but tiers must reflect actual signed weights and measured capabilities; deterministic processing profiles are not language models.

## Delivery phases and acceptance gates

### Phase 0 — repository baseline and branch hygiene
- Inspect main and all open PRs.
- Preserve main and user data; no history rewrites, destructive resets or automatic merges.
- Record baseline tests and CI state.

### Phase 1 — local Core as the default product path
- Decide and implement one supported local launch path that composes the existing offline app and local inference adapters.
- Local single-user mode remains loopback-only.
- Health/readiness explicitly distinguishes app ready, runtime reachable, model installed, model loaded, and inference tested.
- Cloud BYOK is behind a separate explicit mode switch and never used as fallback.
- Test offline round-trip with a real local runtime fixture and prove external fetch attempts are blocked.

### Phase 2 — intelligent assistant orchestration
- Integrate current GodCore/orchestration with local-model tool proposal flow.
- Add plan → approve → execute → verify → summarize, with cancellation and bounded budgets.
- No model-originated tool call executes directly.
- Add golden tests for multi-step tasks, tool errors, untrusted tool output, prompt injection and context boundaries.

### Phase 3 — memory, RAG and documents
- Durable memory is explicit, inspectable, editable and deletable.
- Retrieve local documents with source references and confidence/coverage reporting.
- Test no cross-user leakage and no silent sensitive-memory inclusion.

### Phase 4 — multimodal and voice
- Capability-gated image/audio/video inputs and local voice services.
- Keep HSG procedural media distinct from neural generative model claims.
- Real-model integration tests are opt-in and clearly labelled; no fake capability pass.

### Phase 5 — coding workspace and artifacts
- Sandboxed code execution with time, filesystem and network budgets.
- Explicit file write/apply, diff and rollback.
- Documents, spreadsheets, presentations and code artifacts are stored locally with export.

### Phase 6 — user experience
- Unified assistant UI with conversation projects, search, pinned threads, artifacts, attachments, streaming, stop, retry and responsive layouts.
- Clear active model/runtime, local/offline status, context use and tool approvals.
- Friendly, adaptable response styles without simulated emotions or dependency claims.

### Phase 7 — qualification and release
- Run full Core/Web/Fabric/Desktop tests, Docker health/persistence/backup/restore, SAST, secret and dependency scans, DAST/authz and offline egress probes.
- Publish benchmark methodology and actual hardware/model/dataset/run metadata.
- Keep all blocked/not-tested gates visible; do not claim release-ready until every mandatory gate passes.

## Required current repository work before implementation
- Audit `main`, open PR #49, and recent commits. PR #49 is draft and must not be merged automatically.
- Compare active `services/core/src/server.mjs` with retained `legacy-server.mjs` and the previous `AetherisOmniApp`.
- Trace local Ollama and llama.cpp registration, model registry, local inference, memory, knowledge, MCP, and GodCore flows.
- Identify code that can be reused safely, required data migrations, current API contracts, and regression tests.
- Avoid broad deletion/reformatting. Prefer small commits and a dedicated PR from this branch.
- Keep existing docs honest; update README/setup/status only after implementation is verified.

## Definition of done

A fresh install can start locally, install or connect to a user-chosen local model, complete streaming multi-turn conversation with no cloud credential, use local memory and document retrieval, request and approve local tools, cancel work, and retain data across restart. In strict offline mode external network calls are blocked and tests prove they never reach the network stack. All advertised modalities and tools have evidence. Full CI and security gates pass. No cloud request is made without a separate explicit user action.

## First hardware target — Windows 11 / 16 GB RAM / NVIDIA 8 GB VRAM

The first target profile is documented in [the Windows local hardware profile](local-hardware-profile-windows-16gb-8gb-vram.md). It uses native Windows Ollama on loopback, Qwen3.5 4B Q4_K_M for general chat and image input, optional Qwen2.5-Coder 7B Q4_K_M for coding, and optional BGE-M3 for multilingual embeddings. Models are loaded sequentially, with one request, 4K initial context and Q8_0 KV cache. This is a conservative unbenchmarked profile pending exact GPU/CPU inventory and on-device measurements.

Windows setup helpers:
- `scripts/Configure-Local-Ollama-Windows.ps1` writes bounded per-user runtime settings, disables Ollama cloud and preserves loopback binding.
- `scripts/Install-Local-Models-Windows.ps1` explicitly confirms before model downloads and supports opt-in coder/embedding models.
- Offline transfer uses the complete Ollama model store, including manifests and blobs. The first-time model pull is not an offline operation.

## Klyvaron vNext adaptive multimodal family

The Klyvaron major-update proposal is in [the vNext release plan](klyvaron-vnext-major-update.md) with its [capability matrix and acceptance tests](klyvaron-vnext-capability-matrix.md) and a machine-readable [qualification template](release/klyvaron-vnext-qualification-template.json). It unifies Chat, Image and Video under a shared adaptive runtime while keeping deterministic Chat, learned local Chat, procedural HSG Image/Video and future neural media backends as distinct capability identities. This is a proposal, not a released version; PR #49's HSG work remains unmerged and pending independent qualification.
