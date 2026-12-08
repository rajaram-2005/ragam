# Klyvaron Native Dependency Audit

Date: 2026-12-03  
Branch: `feature/klyvaron-native-generative-core`  
Tracking issue: #48 · Draft PR #49

## Result

Native HSG is the default Image/Video generation path. The obsolete Image/Video model-training implementations, checkpoint host, weight artifacts and worker path have been retired. The separate external Image/Video provider adapters are preserved as compatibility routes in the provider catalogue and wire registry; they are available only when explicitly configured and selected in the corresponding Studio. Chat provider adapters and retained Voice compatibility code remain separate.

## Verified removals

| Removed component | Previous location | Result |
|---|---|---|
| Image/Video trained model implementations | `services/fabric/fabric/multimodal/image_model.py`, `video_model.py` | Deleted |
| Image/Video training CLI | `services/fabric/scripts/train_multimodal.py` | Deleted |
| Image/Video training tests and dependencies | Fabric multimodal tests and `requirements.lock` | Image/Video trainer tests removed; PyAV and Pillow removed from lock |
| Legacy checkpoint-backed multimodal host | `services/core/src/klyvaron/multimodal-host.mjs` | Deleted; OnlineApp no longer imports or constructs it |
| Legacy Node worker launcher | `services/core/src/klyvaron/worker-exec.mjs` | Deleted; no remaining imports |
| Legacy ComfyUI checkpoint installer/runtime dependency | Historical media setup and model-weight path | Not part of native HSG; the ComfyUI wire adapter has been deleted from the provider registry |
| External Image provider wires | OpenAI Images, Gemini Images, Stability, Recraft, Ideogram, Black Forest Labs, fal.ai, Replicate and Firefly | Preserved as explicit hosted API routes; not used by native HSG |
| External Video provider wires | Veo, Runway, Luma, fal.ai and Replicate | Preserved as explicit hosted API routes; not used by native HSG |
| Shared media polling helpers | fal queue and Replicate prediction helpers | Retained with the provider-specific asynchronous adapters |
| Media provider auth and setup records | Provider catalogue, auth manifest, endpoint instructions, Provider Settings metadata | Retained separately from Chat connections |
| Media provider route tests | Image/Video wire tests plus explicit ComfyUI retirement assertions | Preserve contract fixtures; native HSG route tests are additional coverage |

## Retained components and boundaries

- Native HSG Image/Video engines, studios, scene compiler, geometry, materials, lighting, temporal engine, PNG/JPEG/MP4 encoders and media job queue are retained.
- Six identities remain active: Lite/Pro/Max Image and Lite/Pro/Max Video. They are algorithmic resource profiles over shared HSG code, not trained neural networks.
- `services/fabric/fabric/multimodal/voice_model.py`, Voice adapter/training and `services/fabric/scripts/worker_exec.py` remain for Voice compatibility. The worker explicitly refuses Image/Video modalities.
- `services/core/src/klyvaron/python-executable.mjs` remains for the retained Chat/Voice worker path; it is not used by native HSG.
- The active provider catalogue now contains 44 entries: 22 ready adapters (8 Chat/local Chat, 9 Image, 5 Video), 22 gateway-only Chat adapters and no pending entries. The local ComfyUI diffusion/checkpoint adapter and Diffusers entry are retired. The media adapters are selectable only after configuration and explicit selection; native HSG remains the default.
- Dockerfiles and Compose files do not install media runtimes, checkpoints or hosted generation services; no Docker runtime change was required.

## CI, installation and release artifact review

- CI now uses `services/core/scripts/provision-chat-voice-test-artifacts.sh`, which downloads only pinned Chat/Voice compatibility artifacts and verifies SHA-256 digests. It does not fetch Image/Video checkpoints.
- The Fabric lock no longer installs PyAV, Pillow or Diffusers.
- The setup guide no longer instructs users to install ComfyUI or a media model runtime.
- Historical 0.2.0 source/web archives and their manifest, checksums, SBOM and provenance remain immutable in Git. They predate this migration and are explicitly marked superseded.
- `.gitattributes` marks `docs/release/artifacts/**` as `export-ignore`, so future source bundles do not nest the old archives. Git history and published artifacts were not rewritten.
- Historical trained-weight Image/Video cards and run records are marked `retired_legacy`; they are not active model manifests or release evidence. See the [current OSS media runtime retirement audit](./oss-media-runtime-retirement-audit.md) for the complete ComfyUI/Diffusers source, UI, Docker, dependency and artifact inventory.

## Native route and qualification changes

- OnlineApp routes Image and Video generation through HSG ImageStudio and VideoStudio.
- Readiness publishes exactly six native HSG engine IDs and tier-specific dimensions/frame budgets, plus only the externally selected configured media provider when one is explicitly selected.
- Native routes require no media provider credentials, no external egress and no weight downloads.
- Model/tier mismatches and provider substitution are rejected. External routes require an explicit Studio selection and do not silently fall back or change the active Chat connection.
- API integration tests verify PNG/MP4 signatures, stored artifacts and no-provider operation.
- A six-engine benchmark measures repeated p50/p95 latency, dimensions, byte lengths, deterministic digests, signatures and host metadata. CI uploads the JSON result as `klyvaron-hsg-benchmark`.

## Remaining release gates

1. Run the complete Core, Web and Fabric suites and resolve every regression.
2. Run Docker/Compose, desktop and security workflows.
3. **PASS:** the six-engine CI benchmark completed on 2026-12-03 (AMD EPYC 7763, 4 allocated CPUs, Node 22.23.5). All six engines passed deterministic output, PNG/MP4 signatures, and p95 latency budgets; the 10-point HSG security battery passed 10/10. Full measurements and digests are recorded in `docs/release/evidence/klyvaron-hsg-benchmark-2026-12-03.json`. This qualifies renderer behavior and declared latency budgets on that CI host only.
4. Do not claim unrestricted photorealistic image synthesis, general-purpose cinematic text-to-video, image editing or media understanding.
5. Keep release status blocked until current qualification gates and owner authorization pass.

No code or test result is described as passing until GitHub Actions reports it.
