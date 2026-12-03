# Klyvaron vNext — capability matrix and acceptance tests

## Capability states

| State | Meaning |
|---|---|
| ready | Engine/model exists, digest and configuration verified, runtime and hardware qualified, required tests pass |
| partial | Some defined subtasks are supported; unsupported subtasks are listed |
| missing_artifact | Required model/engine package absent |
| runtime_unqualified | Artifact exists, but execution backend has not passed qualification |
| hardware_incompatible | Required memory, accelerator or OS capability is not present |
| requires_download | User must explicitly provision a model or engine |
| requires_consent | A distinct outbound/tool action requires approval |
| unsupported | No implementation exists |

## Chat

| Feature | Implementation | Initial state | Acceptance evidence |
|---|---|---|---|
| deterministic text operations | Existing Klyvaron processor | ready only for listed tasks | Existing processor unit/API tests |
| learned local chat | Ollama/local OpenAI-compatible gateway | planned on vNext branch | Real local model round-trip, streaming, stop, model digest, offline proof |
| coding specialist routing | on-demand local coding model | planned | Repository-level golden tasks, no concurrent model load |
| explicit memory and local RAG | existing local memory/knowledge primitives | partial | User-approved writes, source citations, delete, no cross-account leakage |
| tool proposals and approvals | MCP + GodCore/local orchestration | partial | Schema validation, approval, prompt-injection and untrusted output tests |
| local vision input | selected vision model | planned | Image modality capability verification + separate test set |
| local speech | compatible local speech artifacts | partial / artifact-dependent | ASR/TTS quality, privacy and bounded audio tests |

## Image

| Feature | Implementation | Initial state | Acceptance evidence |
|---|---|---|---|
| semantic prompt compilation | HSG semantic compiler | proposed pending PR #49 | schema/intent tests |
| deterministic scene generation | HSG image engine | proposed pending PR #49 | fixed seed and output digest |
| image rendering | HSG renderer/materials/lighting | proposed pending PR #49 | valid PNG signature, visual quality protocol |
| scene editing | Image Studio / scene schema | proposed pending PR #49 | scene round-trip, undo/redo, schema validation |
| neural image generation | separate future model backend | unsupported until built | license, digest, model card, real quality eval and hardware qualification |
| photorealistic portrait / unrestricted inpainting | none | unsupported | Must remain unavailable in UI |

## Video

| Feature | Implementation | Initial state | Acceptance evidence |
|---|---|---|---|
| temporal scene engine | HSG temporal/motion engine | proposed pending PR #49 | deterministic same-seed sequence |
| video render | HSG video engine / MP4 encoder | proposed pending PR #49 | valid MP4 signature, frame digests and temporal continuity |
| storyboard/timeline | Video Studio / editor | proposed pending PR #49 | timeline schema and job tests |
| cancellation and bounded jobs | Core job lifecycle | proposed pending PR #49 | cancellation, timeout, limits and persistence tests |
| general neural text-to-video | future model backend | unsupported until built | licensed weights, quality/temporal tests and measured hardware |
| audio/video synchronization and long-form cinema | none | unsupported | Keep disabled until independently delivered |

## Shared adaptive runtime

| Requirement | Acceptance |
|---|---|
| capability registry | unknown IDs and unavailable tasks fail closed |
| hardware admission | measures RAM, VRAM, GPU/driver, CPU and disk; unknown is not qualified |
| workload scheduler | one model resident and one heavy generation job on 16 GB/8 GB-VRAM target |
| provenance | engine/model digest, settings, seed, output digest, hardware and timestamp |
| offline enforcement | external requests blocked before fetch; localhost runtimes work |
| no silent fallback | refused request retains failed engine identity and reason |
| UI status | exact selected engine, tier, readiness, limitations and external egress visibility |
| compatibility | previous API routes stay available until migration tests pass |

## Windows 11 / 16 GB RAM / 8 GB VRAM target

- General chat model: Qwen3.5 4B Q4_K_M, 4K initial context, Q8_0 KV cache.
- Coding model: Qwen2.5-Coder 7B Q4_K_M on-demand; step down only by explicit, visible choice.
- Embeddings: BGE-M3 on-demand.
- One loaded model and one parallel inference request.
- HSG image/video are local procedural engines and do not require model weights.
- Neural image/video models are not bundled or represented as available on this hardware.
- Runtime and GPU/CPU residency must be measured on the exact target GPU SKU.
