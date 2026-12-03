# Klyvaron Native Dependency Audit

Date: 2026-12-03  
Branch: `feature/klyvaron-native-generative-core`  
Tracking issue: #48

## Verified classification

| Component | Current location | Classification | Reason / action |
|---|---|---|---|
| Native HSG Image engine | `services/core/src/klyvaron/hsg/image-engine.mjs` | RETAIN | First-party procedural scene renderer; no model weights or network calls |
| Native HSG Video engine | `services/core/src/klyvaron/hsg/video-engine.mjs` | RETAIN | Persistent scene/time renderer and MP4 encoder; no model weights or network calls |
| HSG geometry/materials/lighting/schema/temporal | `services/core/src/klyvaron/hsg/*.mjs` | RETAIN | Native computational generation foundation |
| Image/Video Studio | `services/core/src/klyvaron/hsg/image-studio.mjs`, `video-studio.mjs` | RETAIN | First-party application layer |
| OnlineApp legacy multimodal checkpoint host | previously imported/constructed from `services/core/src/klyvaron/multimodal-host.mjs` | REMOVED FROM LIVE BOOTSTRAP | OnlineApp no longer imports or instantiates it; legacy module remains pending full consumer/test audit |
| Legacy Python worker bootstrap | `services/core/src/klyvaron/python-executable.mjs`, `worker-exec.mjs` | INVESTIGATE | Worker utilities may serve training and unrelated Klyvaron workloads; not loaded by OnlineApp after this change |
| Legacy trained image/video trainer code | `services/fabric/fabric/multimodal/image_model.py`, `video_model.py` | RETIRE / INVESTIGATE | Historical trained-from-scratch model code conflicts with no-weight KRVC/HSG active product direction; inspect all callers before deleting |
| Legacy image/video model cards | `docs/model-cards/klyvaron-{pro,max}-{image,video}-0.1.0.*` | ARCHIVED | Marked retired legacy records; must not be treated as active HSG model manifests or release evidence |
| Legacy training-run evidence | `docs/experiments/klyvaron-{pro,max}-{image,video}-run.json` | ARCHIVED / INVESTIGATE | Historical training evidence, not native HSG qualification |
| External image/video provider wires | `services/core/src/providers/wires/*images*.mjs`, `*video*.mjs`, etc. | RETAIN AS OPTIONAL, DISCONNECTED FROM NATIVE PATH | Some are third-party API integrations and may be used by optional Provider Center functionality. They are not called by native HSG generation routes. |
| Local ComfyUI adapter | `services/core/src/providers/wires/comfyui-images.mjs` | INVESTIGATE FOR REMOVAL | Optional external local-service adapter; remove only after verifying provider catalogue, setup UI and tests have no required consumers |
| General-purpose renderers/encoders | HSG PNG/MP4, media validation | RETAIN | Infrastructure, not generative model checkpoints |
| Documents, project storage, plugins, MCP, authentication, chat | Existing RAGAM services | RETAIN | Unrelated product capabilities must remain operational |

## Native route changes on this branch

- OnlineApp constructs first-party `ImageStudio` and `VideoStudio`.
- Image and Video readiness no longer depends on saved image/video provider connections.
- Readiness advertises exactly six HSG engine identities.
- Native image/video routes enqueue actual PNG/MP4 bytes produced by HSG.
- The selected model ID is mapped to Lite/Pro/Max and mismatched model/tier combinations are rejected.
- A request that explicitly attempts provider substitution is refused.
- The legacy checkpoint-backed multimodal host is no longer imported or instantiated in OnlineApp.
- The Image UI no longer claims “first-party verified weights”.

## Important boundaries

This audit does not claim every OSS-related file has been deleted. External provider connectors remain optional and are not native dependencies. General-purpose third-party infrastructure libraries may remain after license review.

The HSG semantic compiler currently recognizes a bounded visual vocabulary and deterministic prompt patterns. The current software renderer and animation engine are not unrestricted photorealistic text-to-image or text-to-video systems. Native route integration must not be marketed beyond demonstrated scope.

## Remaining repository cleanup

1. Trace all imports/callers of `NativeMultimodalHost`, `image_model.py` and `video_model.py`.
2. Remove obsolete image/video training jobs, worker launchers, package extras and model-weight artifact manifests only after the consumer graph is complete.
3. Audit all ComfyUI and image/video API routes and ensure no UI route can silently select them for native Klyvaron.
4. Review old experiment JSON and generated release artefacts. Preserve audit history; never rewrite public Git history or purge published releases without separate explicit authorization.
5. Audit Docker/Compose, CI workflows, env examples and install docs for old image/video OSS model setup or downloads.
6. Keep document, chat, voice, provider authentication, plugins, MCP, and other non-generation functionality working.

## Validation status

- Code changes committed: yes.
- HSG unit tests in repository: yes, existing suite.
- New native online route integration tests added: yes.
- Local test execution in this run: NOT TESTED.
- GitHub Actions result for the branch: NOT TESTED / pending PR event.
- Complete repository-wide OSS removal: BLOCKED pending remaining consumer and artifact inventory.
- Native Image/Video broad prompt quality: NOT QUALIFIED.
