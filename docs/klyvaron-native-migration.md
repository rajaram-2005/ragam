# Klyvaron Native Generative Migration

Status: implementation in progress  
Target branch: `feature/klyvaron-native-generative-core`  
Tracking issue: #48

## Scope

Klyvaron Image and Klyvaron Video use the first-party Hybrid Scene Generation (HSG) engines by default. Their native generation path must not depend on pretrained generative model weights, OSS image/video model runtimes, model downloaders, hosted generation APIs, or silent fallbacks. Existing provider-backed Image/Video adapters remain a separate compatibility path and may be used only when a user explicitly selects the configured adapter in the relevant Studio.

This is a targeted migration. General-purpose libraries and unrelated RAGAM capabilities remain unless a dependency audit proves they exist solely for retired model integrations.

## Repository facts verified on the baseline

- First-party HSG modules already exist under `services/core/src/klyvaron/hsg/`.
- Image and video engine identities exist for Lite, Pro and Max.
- Image output is produced by a deterministic software rasterizer.
- Video output is produced from a persistent scene/time sampling pipeline and encoded as Motion-JPEG MP4.
- The semantic compiler is a bounded rule/lexicon compiler, not unrestricted natural-language understanding.
- The current three tiers are resource profiles over shared algorithms; they are not three independent learned models.
- The web Image and Video areas still contain provider-catalogue routing. Image UI text also incorrectly describes native image generation as using “first-party verified weights”.
- The repository has existing scene, timeline, 3D viewport, mention and document groundwork that should be reused.
- Provider wire adapters include many image/video services and other modalities. They must not be indiscriminately deleted before all consumers are traced.

## Migration rules

1. Make Klyvaron HSG the native Image and Video execution path.
2. Do not route native Klyvaron jobs through provider connections.
3. Remove the false verified-weights statement and any claim that HSG uses neural checkpoints.
4. Ensure model registry metadata accurately says algorithmic procedural engine, no generative weights.
5. Audit generation-specific OSS training/model runtimes and provider wires independently. Retire obsolete Image/Video training and weight-serving code that belongs only to the legacy model path; preserve the provider-specific Image/Video API adapters unless their own consumers, compatibility behavior and migration path prove removal is safe.
6. Retain general-purpose renderers, encoders, document parsers, geometry and physics utilities when useful and license-compatible.
7. Keep chat, provider authentication, project storage, documents, plugins, MCP, security and unrelated modalities operational.
8. No model artifacts, model-weight downloaders or third-party generation fallback may be used by the native path. Explicit external generation remains a separately selected, consented route.

## Known capability boundary

The current HSG compiler recognizes a finite scene vocabulary and builds deterministic procedural scenes. It is not equivalent to an unrestricted photorealistic diffusion/video model. Product copy and qualification must state this honestly. No broad text-to-image or text-to-video quality claims until supported by evaluation.

## Required audit categories

- Source code and imports.
- Model registry and model cards.
- Provider catalogue and modality routing.
- Model files, manifests, checkpoints and LFS pointers.
- Python dependencies and training scripts.
- Docker and Compose services.
- Environment variables and secrets references.
- CI workflows.
- UI model selectors and fallback behaviour.
- Tests, fixtures and documentation.
- Git history and release artifacts (audit only; do not rewrite public history or purge releases without separate approval).

## Release gates

- Native HSG image generation produces a validated image artifact.
- Native HSG video generation produces an actual video artifact.
- Native providers-disconnected test passes.
- No model-weight download is attempted by native generation.
- Video scene state and frame sequence are deterministic within declared constraints.
- All six model IDs are exposed truthfully.
- No unsupported quality or novelty claims.
- Existing chat, documents, authentication, plugins, MCP and security tests remain passing.
- All retained external libraries have an identified purpose and license.

## Status

This document records verified baseline observations. It does not mark repository-wide OSS removal or product release as complete.


## External provider compatibility boundary

- Chat, Image and Video provider connections are stored independently by modality. Activating an Image or Video connection must never alter the active Chat destination.
- Native HSG remains the default. The selected external media adapter is used only when explicitly selected in its Studio; no automatic provider fallback or silent model substitution occurs.
- Provider catalogue and wire modules are retained as separate compatibility integrations. Contract fixtures are not live vendor authentication or inference evidence.
