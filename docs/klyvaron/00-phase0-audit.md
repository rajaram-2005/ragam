# Klyvaron HSG — Phase 0: Repository audit and architecture verification

**Project:** RAGAM / Aetheris Omni
**Research family:** Klyvaron
**Directive:** Klyvaron Image & Video — model-independent hybrid generative computing (HSG)
**Branch:** `arena/bf13f5b0-ragam` (base `2f9a1d8`, HEAD `3dba49b`)
**Date:** 2026-11-28

This document records the Phase 0 repository audit required by the directive
(§12 "Repository engineering", §16 "Execution phases"). It is based on the
actual code in this checkout, not on assumptions.

## 1. Repository shape

| Area | Contents | Relevance to HSG |
|---|---|---|
| `services/core/src/klyvaron/` | Deterministic text processor (`processor.mjs`), tiers (`tiers.mjs`), model registry (`model-registry.mjs`), architecture metadata (`architecture.mjs`), multimodal host (`multimodal-host.mjs`), qualification/release tooling, local worker | The existing Klyvaron family. The text processor is model-independent; the image/video entries here are the **conflict point** (see §4) |
| `services/core/src/media/` | `jobs.mjs` (job queue), `storyboard.mjs` (video storyboard/timeline), `validate.mjs` (media sniffing), `workflow.mjs` (image/video generation workflow) | Reusable job queue, validation and storyboard infrastructure the HSG engines can build on |
| `services/core/src/providers/wires/` | ~40 external provider adapters (image: gemini/stability/recraft/ideogram/fal/comfyui/…; video: fal/luma/replicate/…) | **External** generation adapters. The directive forbids wrapping these; they must be preserved and clearly distinguished from native Klyvaron generation |
| `apps/web/src/areas/` | `ChatArea`, `ImageArea`, `VideoArea`, `PluginsArea`, `McpArea` | The five product areas. Image and Video areas are the homes for the Klyvaron Image/Video Studios |
| `services/core/src/online/` | `app.mjs`, `context-routes.mjs`, auth, usage, API keys | Authentication, routing, audit — preserved (constraint 12) |
| `services/core/src/storage/` | `budget.mjs` | Storage budget — reusable for HSG resource limits |
| `docs/release/` | qualification, model-register, final verdict | Qualification machinery — the HSG model registry adds to this honestly |

## 2. Existing image and video adapters

The image and video generation paths today are **external-provider only**:

- `online/app.mjs` `startImage` (line ~668) and `startVideo` (line ~771) route
  through `providers/wires/*` after selecting a configured connection.
- Native Klyvaron image/video is **explicitly refused**:
  - `startImage`: `body.provider === 'klyvaron-native'` → `model_independent_architecture`
    ("Klyvaron does not load separate image weights").
  - `startVideo`: same refusal.
  - `understandImage`: "The shared Klyvaron processor is text-only and does not
    load separate image-editing weights."
- **No image or video weights exist** in the repository: no `.safetensors`,
  `.pt`, `.pth` or `.gguf` files (verified by search).
- `services/fabric/fabric/multimodal/{image_model,video_model,voice_model}.py`
  are trainer stubs; no trained artifacts were produced from them.

**Conclusion:** there is currently **no working native Klyvaron image or video
generation**. The HSG engine is therefore **additive** — it replaces a refusal
with real, model-independent generation, without touching the external adapters.

## 3. Plugin and MCP systems (preserved)

- **Plugins:** `services/core/src/plugins/{manifest,registry,signing,sdk,marketplace,catalog}.mjs`;
  `scripts/validate-plugin.mjs`; HTTP routes in `context-routes.mjs`.
- **MCP:** `services/core/src/mcp/ragam-server.mjs` (external server),
  `mcp/stdio-transport.mjs` (client), MCP routes in `context-routes.mjs`.
- Both carry approval, permission, audit and sandboxing controls. The HSG
  plugin/MCP integration (directive §10) builds on these and must not weaken them.

## 4. The conflict point: existing image/video model metadata

`services/core/src/klyvaron/architecture.mjs` describes:

- `MODALITY_MODELS.image`: `modelId: 'aetheris-image-v1'`,
  `kind: 'latent_denoising_transformer'`, `implemented: true`,
  `trainer: 'services/fabric/fabric/multimodal/image_model.py'`.
- `MODALITY_MODELS.video`: `modelId: 'aetheris-video-v1'`,
  `kind: 'latent_video_transformer'`, `implemented: true`,
  `trainer: '.../video_model.py'`.

`multimodal-host.mjs` `FIRST_PARTY_MULTIMODAL_MODELS` lists
`klyvaron-{pro,max}-{image,video}` with `minParameters` (neural parameter
counts) and labels them "first-party".

`test/architecture.test.mjs` pins: image/video/audio are "separate models with
dedicated trainers" (`implemented: true`, `.py` trainer, distinct `modelId`).

**This directly contradicts the new directive**, which is non-negotiable:

- §2.1/2.2: no pretrained generative image/video weights.
- §1: do not build wrappers around diffusion models / pretrained models.
- §7: the six identities are "algorithmic engine identities, not claims of
  trained neural-network checkpoints"; "Do not fabricate weight files,
  parameter counts or model training histories."
- §2.6: no misleading claims of first-party model training.

The existing metadata describes a **diffusion** approach that was never built
(no weights, generation refused). It is a misleading claim under the new
directive. **Resolution:** the HSG engine is the real, model-independent
implementation. The `architecture.mjs` image/video `MODALITY_MODELS` entries and
the pinning test are corrected to describe the algorithmic HSG engine
(no weights, no trainers, no parameter counts). This is a documentation/metadata
correction of a claim that was never backed by working code — not a destructive
replacement of working functionality (constraint 11 is satisfied: the external
adapters, auth, plugins, MCP and security controls are untouched).

## 5. Authentication, storage, audit

- **Auth:** `online/accounts.mjs` (accounts/sessions/roles), cookie + bearer
  API-key auth (Phase 9). Reused as-is.
- **Storage:** `storage/budget.mjs` (measured byte budget). Reused for HSG
  resource limits; HSG project/scene storage is account-scoped.
- **Audit:** `audit/ledger.mjs` (append-only). Every HSG operation is audited.

## 6. Test and build commands

- `npm test` → `test:core` (Node `--test`), `test:web`, `test:fabric` (pytest).
- Core: `cd services/core && node --test test/*.test.mjs test/klyvaron-release/*.test.mjs`
- Web: `cd apps/web && node --test test/*.test.mjs`; build `npm run build`.
- Core declares **zero npm dependencies** — HSG must stay dependency-free
  (pure Node, no external rendering libraries unless explicitly permitted and
  clearly identified).

## 7. Branches and open pull requests

- Working branch: `arena/bf13f5b0-ragam` (this session).
- Open PRs: #44, #43, #41, #39, #32 — all on **other** branches, none from this
  branch. No overlapping changes to the HSG work.
- No conflicting in-flight work on the Klyvaron image/video engine.

## 8. Implementation plan (adapted to the actual structure)

The directive proposes `packages/klyvaron-*` / `services/klyvaron-*` /
`apps/klyvaron-*-studio` boundaries. Adapted to this repository (avoiding
unnecessary duplicate services), the HSG core lives under the existing
`services/core/src/klyvaron/` family so it reuses the job queue, validation,
audit, auth and storage infrastructure:

| Phase | Deliverable | Proposed location (adapted) |
|---|---|---|
| 0 | Audit + plan (this document) | `docs/klyvaron/00-phase0-audit.md` |
| 1 | Scene schema + shared HSG core | `services/core/src/klyvaron/hsg/schema.mjs`, `semantic-compiler.mjs` |
| 2 | Semantic compiler + procedural geometry | `hsg/semantic-compiler.mjs`, `hsg/geometry.mjs` |
| 3 | Materials, lighting, rendering foundation | `hsg/materials.mjs`, `hsg/lighting.mjs`, `hsg/render.mjs` |
| 4 | Klyvaron Image Lite/Pro/Max | `hsg/image-engine.mjs` + tier profiles |
| 5 | Temporal world representation + motion engine | `hsg/world.mjs`, `hsg/motion.mjs` |
| 6 | Klyvaron Video Lite/Pro/Max | `hsg/video-engine.mjs` + tier profiles |
| 7 | Image Studio + Video Studio surfaces | `apps/web/src/areas/ImageArea.jsx`, `VideoArea.jsx` (native mode) |
| 8 | Job orchestration, resource management, persistence | reuse `media/jobs.mjs`, `storage/budget.mjs` |
| 9 | Plugin + MCP integration | plugin manifests + MCP tools on the HSG engine |
| 10 | Performance, security, release qualification | tests + `docs/klyvaron/qualification` |

**Standing constraints carried into every phase:** model-independent (no
pretrained generative weights, no diffusion/GAN wrappers); deterministic;
fail-closed; audited; bounded; zero npm dependencies in core; no silent
external fallback; external adapters preserved and clearly distinguished; no
misleading training/weight claims; the six identities are algorithmic engine
identities.

**Five-area constraint:** the web app hard-tests "exactly five areas". The
Klyvaron Image Studio and Video Studio are built **inside** the existing Image
and Video areas as the native Klyvaron generation mode, clearly distinguished
from external-provider generation. This satisfies the directive's "independent
navigation, settings, project management and generation interfaces" through the
existing area structure without adding a sixth nav entry.

## 9. Verdict on Phase 0

The repository is ready for the HSG build. There is no existing native
Klyvaron image/video generation to preserve (it is refused), and the only
change required to existing code is correcting the misleading diffusion
metadata in `architecture.mjs` and its test to describe the algorithmic HSG
engine. External adapters, auth, plugins, MCP and security controls are
preserved untouched.
