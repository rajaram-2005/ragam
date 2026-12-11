# Provider Connection Audit

> **Historical branch audit, not the current catalogue.** The Chat-only/media-removal
> scope below was superseded. The current product retains 44 entries: 30 Chat/local,
> 9 Image and 5 Video. Only ComfyUI and the pending Diffusers entry were retired;
> hosted media adapters remain explicit optional routes. See the
> [current connection guide](provider-connection-center.md) and
> [current implementation report](provider-connection-report.md).

Date: 2026-12-03  
Branch: `feature/klyvaron-native-generative-core`

## Active catalogue scope

The active provider catalogue is Chat/local only: 30 entries, 8 `ready`, 22 `gateway_only`, 0 `pending`. Provider status is based on adapter/fixture evidence; no live vendor was qualified.

## Removed media integrations

The following media integrations are no longer active provider connections:

- ComfyUI and its local hardware/checkpoint discovery adapter.
- OpenAI Images, Gemini Images, Stability AI, Recraft, Ideogram, Black Forest Labs/FLUX, fal.ai Image, Replicate Image and Adobe Firefly.
- Google Veo, Runway, Luma, fal.ai Video and Replicate Video.
- Diffusers pending provider registration and model-runtime setup.

Their provider wires, polling helpers, auth classifications, endpoint setup records, catalogue entries and media-specific tests were removed after consumer tracing. No remaining UI route can select them for native Klyvaron generation.

## Native Image/Video path

- Image requests route to the first-party HSG ImageStudio.
- Video requests route to the first-party HSG VideoStudio.
- Both create durable media jobs and store validated PNG/MP4 artifacts.
- The native path requires no provider connection, API key, hosted endpoint, checkpoint or media-model downloader.
- Provider substitution is rejected by the native route.

## Retained non-media provider work

Chat provider connections, encrypted credentials, OAuth/OIDC, local Chat runtime adapters, endpoint allowlists, capability discovery, audit events and explicit request consent remain unchanged in scope. The 22 gateway_only Chat contracts are not live vendor qualification.

## Validation requirements

- Complete Core, Web and Fabric test suites.
- Docker Compose build/startup/health/backup-restore.
- Static security and release qualification workflows.
- Six-engine HSG benchmark with measured latency, dimensions, output size, determinism and actual PNG/MP4 signatures.

Live vendor calls are not required for HSG qualification and were not made.
