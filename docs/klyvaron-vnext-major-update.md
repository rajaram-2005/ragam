# Klyvaron vNext — Adaptive Multimodal Family

**Release track:** vNext (major update proposal; not released)  
**Target product surfaces:** Chat · Image · Video  
**Initial local hardware profile:** Windows 11, 16 GB RAM, NVIDIA 8 GB VRAM  
**Architecture name:** Klyvaron Adaptive Multimodal Runtime (KAMR)

## 1. Release intent

Turn Klyvaron from three loosely connected experiences into one adaptive product family with a shared capability registry, resource scheduler, conversation/context fabric, job orchestration, provenance ledger, and consistent Lite/Pro/Max policy.

The surfaces remain distinct because generation and language understanding are different workloads:

- **Chat:** deterministic local processor remains available as a bounded no-model fallback; learned local instruction models are selected through Ollama or another explicitly configured local runtime. Provider/cloud Chat is separate, opt-in, and never an automatic fallback.
- **Image:** native Klyvaron HSG procedural image engine is the first-party deterministic generator. Neural image backends may be added later only as separate versioned model identities with licensed weights and real evaluation. HSG must not be described as photorealistic diffusion.
- **Video:** native Klyvaron HSG temporal scene engine generates bounded procedural clips. Neural video understanding/generation is a future backend; HSG output must not be marketed as general-purpose cinematic text-to-video.

This is a major **architecture and capability-routing update**, not a promise that one small neural network can perform every modality.

## 2. Shared adaptive core

KAMR owns:
1. Capability registry: exact task IDs, implementation type, artifact/engine digest, input constraints, output format, offline status and qualification.
2. Hardware detector: RAM, GPU vendor/model, VRAM, CUDA/driver, CPU cores, disk space and OS. Unknown values remain unknown; no guessed GPU qualification.
3. Resource scheduler: one model loaded at a time by default on the target Windows 16 GB/8 GB-VRAM machine; job queues, cancellation, memory admission and time budgets.
4. Context fabric: conversation history, local RAG, approved memory, file context and modality-specific summaries with source provenance.
5. Job orchestration: draft → validate → approve (where required) → run → verify artifact → store → present. Tool/model proposals never self-authorize.
6. Provenance: model version, model digest, prompt/seed, engine version, parameters, output digest, runtime/hardware profile, timestamps, limits and errors.
7. Local-first policy: strict offline is the default local mode. Every outbound path is blocked unless the user separately enables a specific external action. No silent fallback.

## 3. Unified capability contract

### Chat
- Multi-turn conversation using an explicitly selected local instruction model.
- Streaming, stop, retry, cancellation and response metadata.
- Tool calls are proposals. The user grants per-call permission; Core validates schema and policy before execution.
- Memory and RAG are explicit per-turn inputs; durable memory writes are user-approved and editable/deletable.
- Coding mode can route to an on-demand coding specialist, but models are loaded sequentially.
- The deterministic processor remains available for inspect, extract, summarize, outline, lexical compare, arithmetic and local evidence retrieval. It must identify itself as deterministic, not as generated reasoning.
- Image/audio/video understanding is enabled only when the selected local model advertises and passes that modality's tests.

### Image
- Native HSG image generation with semantic prompt compilation, scene schema validation, seeded scene synthesis, bounded geometry/material/lighting, PNG encoding, signature/digest checking and saved job history.
- Prompt-to-scene preview and editable objects where the HSG schema supports them.
- Revisions and seeds preserve reproducibility; generated files carry complete provenance.
- HSG capability labels state supported scene classes and limitations. Do not claim photo-real portraits, advanced inpainting or unrestricted diffusion.
- A future neural image engine requires an independent model card, license, checksum, training/inference evidence, quality benchmark and hardware qualification.

### Video
- Native HSG temporal scene construction, explicit timeline, shared scene state, deterministic motion functions, sampled frames, bounded MP4 encoding and frame/output digests.
- Storyboards and timeline editing remain first-class.
- Duration, frame count, FPS, dimensions and geometry budgets are validated server-side.
- Job progress, cancellation, resume policy, storage limits and artifact verification are exposed.
- HSG is scoped procedural video, not unlimited cinema generation. Soundtrack generation, photoreal actors, long duration and general-purpose video editing remain unavailable unless separately built and qualified.
- A future neural video engine must have its own model identity and dataset/evaluation evidence; never reuse Chat weights.

## 4. Versioning and compatibility

- Product family version: `Klyvaron vNext` (the release version number is assigned only after the release gate passes).
- API contract: introduce a versioned capability endpoint and versioned job metadata; retain existing API routes as compatibility aliases until migration tests pass.
- Preserve existing Lite/Pro/Max identifiers for consumers, but redefine them as **resource/entitlement profiles**, not evidence of model identity or quality.
- Add engine identity namespace: `klyvaron-chat/*`, `klyvaron-hsg-image/*`, `klyvaron-hsg-video/*`.
- Every capability has one of: `ready`, `partial`, `missing_artifact`, `runtime_unqualified`, `hardware_incompatible`, `requires_download`, `requires_consent`, `unsupported`.
- No capability may be marked ready without the required engine/model, runtime, hardware and qualification evidence.

## 5. Hardware-aware profiles

### Initial Windows target
- 16 GB system RAM, NVIDIA GPU with 8 GB VRAM, Intel/AMD x64 CPU.
- Native Ollama bound to `127.0.0.1:11434`; cloud features disabled.
- General Chat default: Qwen3.5 4B Q4_K_M, one loaded model, 4K initial context, Q8_0 KV cache.
- Coding specialist: Qwen2.5-Coder 7B Q4_K_M, on-demand, one model at a time; fall back to the 3B variant only after runtime inventory shows 7B has poor GPU residency or memory pressure.
- Embeddings: BGE-M3 on-demand, sequentially loaded and never resident alongside Chat by default.
- Image/Video HSG is CPU-procedural initially; do not count HSG CPU rendering as neural CUDA acceleration.
- Start with one inference request, one generation job and bounded queues. Measure before raising concurrency/context.

### Tier behavior
- Lite: CPU-friendly bounded Chat processor and HSG preview/small render budgets.
- Pro: adaptive local Chat model, larger HSG scene/render budgets and optional voice tools where installed.
- Max: larger local model / advanced render budgets only when measured hardware admits them. On the specified 8 GB card, Max is entitlement/profile metadata, not a promise that a large model fits.
- Runtime scheduler chooses the best available engine only among the user's explicitly allowed local engines. It must show the chosen engine and reason.
- Resource pressure triggers graceful refusal, queueing or explicit user-approved model downgrade. It never changes model silently.

## 6. Memory policy

For 16 GB RAM / 8 GB VRAM:
- target maximum Ollama GPU residency 6.0–6.5 GB; retain at least 1.5 GB for Windows display/runtime/transient use;
- reserve at least 4 GB system RAM for Windows and ordinary desktop use;
- target one local inference model at a time and one parallel generation task;
- start Chat at 4K context; test 8K only after measurements;
- use Q8_0 KV cache and Q4_K_M weights for the default model;
- queue limit 8 and bounded request sizes;
- stop or unload models after the configured keep-alive;
- do not run model training, video export and concurrent embedding indexing on the target machine.

All values are policy budgets, not measured memory usage. The exact GPU and CPU SKU are still required for final admission rules.

## 7. User experience

One shared Klyvaron status surface should report:
- active engine and exact model/engine version;
- local/offline status and any external endpoint used;
- model loaded/downloaded/qualified state;
- available VRAM/RAM and workload budget;
- selected tier and the reason it is admitted;
- progress, ETA only when measured, queue state and cancellation;
- modality-specific output limits, quality profile and provenance;
- disabled capabilities and the exact missing requirement.

Users can switch Chat, Image and Video surfaces without switching identities or losing project/session context. Each surface still has the right specialized editor and output type.

## 8. Migration path

1. Do not merge PR #49 automatically. Audit its 120-file change set and resolve the latest-head CI issue, security claims and release evidence first.
2. Port/review native HSG Image and Video engine routes, studios, API schemas, readiness metadata, UI adapters and tests in small changes.
3. Keep old provider-generated media paths only as a deliberately enabled external integration, never as an implicit fallback; remove obsolete paths only after consumer and migration analysis.
4. Upgrade Chat to local inference through the local Ollama/OpenAI-compatible runtime path, preserving existing deterministic processor and opt-in BYOK.
5. Add the KAMR registry/scheduler and shared provenance/job contract.
6. Add hardware-adaptive profiles and Windows target qualification.
7. Test local-only/offline behavior, model switching, context budgets, image/video binary output, cancellation, restore, and cross-surface conversation continuity.
8. Update model register, engine register, docs and UI only from actual evidence.

## 9. Release gates

- Core/Web/Fabric/Desktop full CI passes.
- Strict-offline proof demonstrates external requests do not reach the network stack.
- HSG six-engine benchmark passes with deterministic output digests and valid PNG/MP4 signatures.
- Chat test uses an actual local model on supported hardware, not only a fake fixture; exact model digest and runtime details recorded.
- Vision tests cover diagrams, screenshots and documents separately; no modality inference from a model name.
- Tool proposals cannot execute without approval; prompt-injection and untrusted-output tests pass.
- Image/video resource limits, malformed prompts, path traversal, decompression, oversized output and cancellation tests pass.
- Per-tier hardware qualification uses real measured hardware, not entitlement labels.
- SAST, dependency/secret scan, DAST/authz and package-signing/release qualification pass.
- README and model cards accurately state deterministic vs learned behavior, procedural vs neural generation, supported output scope and limitations.

## 10. Status at creation

This document is a release proposal. It does not itself implement runtime changes or mark any capability released. PR #49 is still an open draft and must complete its own validation. The active `main` Chat path remains deterministic Klyvaron processing plus separately selected optional Chat providers; native HSG routes described by PR #49 are not yet integrated on `main`. The active local hardware profile is documented in `docs/local-hardware-profile-windows-16gb-8gb-vram.md`.
