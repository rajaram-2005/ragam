# Provider Connection Center — current implementation report

**Current catalogue:** 30 Chat/local entries — 8 ready, 22 gateway_only, 0 pending.  
**Live vendor authentication/inference:** 0 verified.  
**Image/Video provider integrations:** removed from the active catalogue and wire registry.  
**Native Image/Video:** first-party HSG engines; no external provider or pretrained generative weights.

## Chat provider boundary

The retained provider catalogue and authentication manifest cover Chat and self-hosted Chat runtimes only. Provider status describes contract coverage, not live vendor verification. See [the provider framework](27-provider-framework.md) for the authoritative 30-entry matrix and [the generated provider register](release/provider-register.json) for machine-readable qualification status.

## Removed media integrations

The following are no longer active provider connections: ComfyUI, Diffusers, OpenAI Images, Gemini Images, Stability AI, Recraft, Ideogram, Black Forest Labs/FLUX, fal.ai Image/Video, Replicate Image/Video, Adobe Firefly, Google Veo, Runway and Luma.

The corresponding generation wires, provider registrations, endpoint instructions and provider-specific tests have been removed. Chat providers and authentication paths were preserved.

## Native HSG generation

Image and Video jobs are routed directly through `ImageStudio` and `VideoStudio` in Core. The engines produce validated PNG and MP4 artifacts using bounded procedural scene construction and animation. They do not load trained image/video checkpoints.

The current semantic compiler is bounded. The product does not claim unrestricted photorealistic generation or general-purpose cinematic video synthesis. Tier qualification is tracked through the six-engine benchmark.

## Evidence

- Catalogue and wire contract tests: run in CI.
- Native HSG API tests: verify all six model IDs and actual PNG/MP4 artifacts without provider credentials.
- Live vendor calls: none; no test credential or billable request was authorized.
- Historical provider evidence from 2026-11-28 is retained as a superseded record in `provider-connection-evidence.json`; it describes the prior 46-entry catalogue and must not be treated as current.
