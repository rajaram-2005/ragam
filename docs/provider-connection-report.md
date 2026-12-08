# Provider Connection Center — current implementation report

**Current catalogue:** 44 entries — 22 ready adapters (8 Chat/local Chat, 9 Image, 5 Video), 22 gateway-only Chat providers (contract tested; live verification pending), and no pending adapters.
**Live vendor authentication/inference:** 0 verified.  
**Image/Video generation:** native Klyvaron HSG remains the default; configured image/video adapters remain available as separate, explicit routes.  
**Chat:** the Provider Connection Center retains the multi-provider catalogue, encrypted credentials, identity integrations, and explicit request authorization.

## Provider and media boundary

Provider adapters are modality-specific. Chat connections remain separate from Image and Video connections; saving or selecting a media provider never changes the active Chat destination. Native HSG is the default for Image and Video, and an external media adapter is used only when explicitly selected in its Studio. No automatic fallback or cross-provider substitution occurs.

The 44 catalogue paths are fixture-tested, not live-qualified. The local ComfyUI diffusion/checkpoint adapter and unimplemented Diffusers entry have been removed from the active catalogue and wire registry. No vendor API call, live authentication, quota check, or billable inference has been performed as part of this repository qualification.

## Native HSG generation

Image and Video jobs are routed directly through `ImageStudio` and `VideoStudio` in Core. The engines produce validated PNG and MP4 artifacts using bounded procedural scene construction and animation. They do not load trained image/video checkpoints.

The current semantic compiler is bounded. The product does not claim unrestricted photorealistic generation or general-purpose cinematic video synthesis. Tier qualification is tracked through the six-engine benchmark.

## Evidence

- Catalogue and wire contract tests: run in CI.
- Native HSG API tests: verify all six model IDs and actual PNG/MP4 artifacts without provider credentials.
- Live vendor calls: none; no test credential or billable request was authorized.
- Historical provider evidence from 2026-11-28 is retained separately in `provider-connection-evidence.json`; it predates the present native-HSG-first route policy and is not live qualification.
