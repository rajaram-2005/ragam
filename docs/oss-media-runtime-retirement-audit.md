# Online Runtime and OSS Media Retirement Audit (2026-12-06)

## Product boundary

Ragam and Klyvaron use the online-capable authenticated Core. A downloaded Ollama/llama.cpp model is an optional local inference endpoint, configured as a provider connection; it is not a separate product mode. Cloud inference is selected explicitly. Native Klyvaron Image/Video uses first-party procedural HSG and must not call an OSS model server or hosted image/video provider.

## Findings and dispositions

| Area | Disposition | Evidence / remaining action |
|---|---|---|
| Active startup | RETAIN | `services/core/src/server.mjs` composes `OnlineApp`; the legacy `AetherisOmniApp` is not imported by this startup path. |
| Legacy offline runtime and egress policies | RETIRE IN PHASES | `services/core/src/app.mjs`, `config.mjs`, `policy/egress.mjs`, `router/registry.mjs`, `providers/local.mjs` and old test suites form a connected compatibility graph. The modules are still imported by Core regressions and experimental code. Do not delete shared egress/security controls until their live consumers are migrated and the replacement regression coverage exists. Product environment examples no longer expose an offline-mode switch. |
| Ollama / llama.cpp | RETAIN AS OPTIONAL LOCAL MODEL RUNTIMES | Exact models are discovered from the configured runtime. Weights remain managed by the runtime; model downloads are explicit. Real hardware/model execution still needs an operator-run smoke with a downloaded model. |
| Native Klyvaron Image | RETAIN / QUALIFY INDEPENDENTLY | `image-engine.mjs` + `image-studio.mjs` create procedural RGBA/PNG through the HSG renderer. No pretrained weights or provider calls are required. Need recorded browser-level independent output qualification for this exact PR head. |
| Native Klyvaron Video | RETAIN / QUALIFY INDEPENDENTLY | `video-engine.mjs` + `video-studio.mjs` produce temporally sampled JPEG frames and a Motion-JPEG MP4 container. Unit checks are not a substitute for decoding the final MP4 with an independent media parser on this exact PR head. |
| ComfyUI | REMOVE FROM ACTIVE CATALOGUE/WIRE | It is an optional local diffusion/checkpoint runner, not Klyvaron-native. Active route, provider UI, saved-connection migration and tests still reference it; remove the complete consumer graph in a dedicated follow-up, retaining old connection records as inert migration data. |
| Hosted image/video provider wires | RETAIN AS EXPLICIT RAGAM PROVIDERS; EXCLUDE FROM NATIVE HSG | These are separately selected modality adapters in Ragam. Native HSG dispatch must not reach them. Removing these general provider integrations wholesale would break explicit third-party provider support unrelated to the native engine. |
| Historical model cards / experiment records | RETAIN AS HISTORY | Keep provenance and retired status. Do not claim historical cards are active artifacts; do not purge history or releases. |
| OSS image/video model training / weight download | INVESTIGATE BEFORE DELETE | The CI workflow provisions only legacy Chat/Voice compatibility artifacts; image/video Fabric trainer files and package/dependency consumers need a file-by-file import and lockfile audit. No broad file deletion is safe until consumers and user-data implications are mapped. |
| Git history / release artifacts | RETAIN | No history rewrite, LFS purge, or release deletion is performed. |

## CI status on 2026-12-06

- PR #66: Desktop package workflow PASS; open-source security workflow PASS. Full CI remained in progress at the latest audit; documentation check failed on a stale Core test count before the count correction was applied on PR #67. This PR has not received a complete green run on its current head.
- PR #67: stale documentation counts were corrected from Core 1,544 / total 2,729 to Core 1,545 / total 2,730. Removing the ComfyUI wire and catalogue registration is in this branch. New full CI, Desktop and security workflows were queued for the latest commit; no completed PASS is claimed here.
- Real Ollama/Qwen inference on installed hardware: NOT TESTED.
- Independent browser/media-parser verification of final native Image/Video files on this PR head: NOT TESTED.

## Merge policy

Do not merge until the latest commit has green Core, Web, Fabric, Docker/Compose, Desktop, security and release gates; required review threads are resolved; native image and video outputs are independently decoded; and the actual installed-model Ollama smoke has been recorded. A successful deterministic fixture test does not satisfy the live-runtime evidence gate.
