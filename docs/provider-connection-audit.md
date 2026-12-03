# Provider Connection Center — current repository audit

Audit target: `feature/klyvaron-native-generative-core`  
Scope: active provider registrations, provider wires, native Image/Video generation and repository cleanup.

## Current architecture

- Provider catalogue: 30 retained Chat/local providers (8 ready, 22 gateway_only, 0 pending).
- Native Image and Video: first-party HSG engines in `services/core/src/klyvaron/hsg/`.
- HSG does not require OSS image/video model packages, checkpoints, ComfyUI, Diffusers, or hosted generation APIs.
- Chat provider authentication, encrypted credential storage, provider fabric, plugins, MCP and unrelated services remain separate.

## Removed from the active codebase

- ComfyUI image wire and hardware-provider registration.
- External image wires for OpenAI Images, Gemini Images, Stability, Recraft, Ideogram, Black Forest Labs, fal.ai, Replicate and Adobe Firefly.
- External video wires for Veo, Runway, Luma, fal.ai Video and Replicate Video.
- Diffusers pending provider registration.
- Shared media-provider polling helpers used only by the removed wires.
- Legacy Fabric image/video model trainers, runtime modules and checkpoint worker branches.
- Legacy Core multimodal checkpoint host and its dedicated worker-exec wrapper.
- CI extraction/download of image/video checkpoint artifacts.

## Retained intentionally

- Chat provider wires, provider auth, endpoint allowlists, credential vault and provider fabric.
- Native media byte validation, asynchronous media job queue, HSG PNG/MP4 encoders.
- Voice compatibility model training and Chat model training; these are separate from Image/Video.
- Historical image/video model cards, experiment records and the old source archive are retained as **retired historical evidence**. They are not executable dependencies, active model manifests, or current release evidence. Published Git history and release archives were not rewritten or purged.

## Validation requirements

- All Core and Web tests.
- Fabric voice-only training and worker tests.
- Docker Compose build/startup/health/backup-restore.
- Static security and release qualification workflows.
- Six-engine HSG benchmark with measured latency, dimensions, output size, determinism and actual PNG/MP4 signatures.

Live vendor calls are not required for HSG qualification and were not made.
