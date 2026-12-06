# OSS Image/Video runtime retirement audit

**Status: active integration removal implemented; full CI qualification pending.**

## Scope and decision

Ragam and Klyvaron use native HSG Image and Video engines for first-party generation. Hosted Image/Video APIs remain optional, explicit provider connections. No local OSS diffusion/checkpoint runtime, downloaded Image/Video weights, or automatic provider fallback is part of the active product.

## Inventory and disposition

| Surface | Finding | Disposition |
|---|---|---|
| `services/core/src/providers/catalog.mjs` | ComfyUI catalogue identity removed; active catalogue is 44 providers (22 ready, 22 gateway-only, 0 pending), including 9 Image and 5 Video adapters. | RETIRED |
| `services/core/src/providers/wires/index.mjs` | ComfyUI dispatch registration absent. | RETIRED |
| `services/core/src/providers/wires/comfyui-images.mjs` | Local checkpoint discovery, prompt submission, history polling, output retrieval and hardware reporting. | DELETED |
| `services/core/src/online/app.mjs` | ComfyUI hardware route and ComfyUI-specific local-only media exceptions removed. The obsolete `localOnly=true` API flag is rejected; explicit provider selection is the only routing control. | REMOVED |
| `services/core/src/providers/fabric.mjs` | ComfyUI removed from local runtime identities. Ollama, llama.cpp, vLLM and LocalAI remain Chat runtimes only. | UPDATED |
| `services/core/src/online/store.mjs` | Legacy ComfyUI credentials remain encrypted for safe migration/removal; stale active selections are dropped. | INERT MIGRATION DATA |
| `apps/web/src/components/ProviderSettings.jsx` | Hardware discovery, checkpoint list and selectable ComfyUI option removed; retired saved records are hidden from runtime choices and exposed only in a removal-only cleanup section. | REMOVED |
| `apps/web/src/areas/ImageArea.jsx` | ComfyUI text and local-provider billing bypass removed. | REMOVED |
| `apps/web/src/api.js` | ComfyUI-only hardware API client removed. | REMOVED |
| Core/Web tests and generated API inventory | Positive ComfyUI integration tests replaced by negative retirement/migration assertions; provider counts and generated artifacts updated. | UPDATED |
| `docs/27-provider-framework.md`, `docs/31-provider-landscape.md`, `docs/03-status.md`, `docs/04-setup.md`, `README.md` | Active catalogue docs reflect 44 providers and exclude ComfyUI/Diffusers. | UPDATED |
| `services/fabric/requirements.lock`, `services/fabric/pyproject.toml`, `scripts/audit_python_deps.py`, `tests/test_dependency_audit.py` | No Pillow, PyAV, Diffusers or PyTorch image/video runtime dependency is installed or listed as a runtime audit target. The obsolete PyAV yanked-release fixtures were replaced with generic NumPy release checks. Remaining NumPy/JAX dependencies support retained Chat/Voice compatibility paths. | NO MEDIA DEPENDENCY |
| `services/fabric` worker/training modules | No Image/Video checkpoint training or generation runtime is enabled. Generic model training/checkpoint utilities remain for non-media compatibility workflows. | RETAINED OUTSIDE MEDIA SCOPE |
| Docker/Compose and `.env.example` | No ComfyUI service, image, model-volume mount, checkpoint directory or runtime setting is required. | NO ACTIVE COMFYUI SERVICE |
| Repository assets / Git LFS | No `.safetensors`, `.ckpt`, `.gguf`, `.pt`, `.pth`, `.onnx`, `.pb` or `.tflite` model payload found in working tree. Git LFS tooling is unavailable, so remote LFS objects could not be independently enumerated. | WORKTREE SCAN COMPLETE; REMOTE LFS NOT VERIFIED |

## Offline compatibility retirement boundary

- `services/core/src/server.mjs` is the active entry and constructs `OnlineApp` from `services/core/src/online/app.mjs`. It does not import `services/core/src/app.mjs` or the old `config.mjs` policy loader.
- `services/core/src/app.mjs`, `config.mjs`, `policy/egress.mjs`, `router/registry.mjs`, and `providers/local.mjs` remain only for the legacy AetherisOmniApp regression/compatibility graph. Their strict-offline policy is not exposed in `.env.example`, active startup, Provider Settings or active Chat/Image/Video routing.
- The active online gateway no longer accepts a `localOnly` transport bypass. Private endpoints are reachable only when their exact origin is operator-trusted. The legacy `localOnly=true` request field is rejected on model/media generation routes; deterministic Klyvaron processing no longer accepts it.
- Phase 3–9 orchestration remains a bounded Core-local task engine. That task-level execution boundary is not an application-wide offline mode and does not select or block Chat/Image/Video provider connections.
- Legacy compatibility modules are retained because regression tests still exercise their security and migration behavior. They are not part of active product startup; deleting them without replacing those tests would remove useful security coverage.

## Preserved components

- Native HSG is procedural and model-weight-free. Its PNG/MP4 encoders and scene/timeline logic are first-party code, not an OSS diffusion integration.
- Hosted Image/Video APIs remain separately configured adapters; they are not bundled model weights or local OSS runtimes.
- Historical reports and old model-card references remain historical records, not active product capabilities.
- Legacy ComfyUI credentials are retained only to avoid destructive loss during migration. They are not catalogued, selectable, dispatchable or used as fallback; users may remove them.
- General-purpose Chat/Voice compatibility model artifacts and training helpers are outside this Image/Video retirement scope.

## Verification status

- Focused Core regression group: **286/286 passed**. Web provider/structure regression group: **42/42 passed**.
- API contract generation and filesystem inventory checks: **passed**.
- Independent FFmpeg/FFprobe decode of all six native HSG Image/Video profiles: **PASS locally** (PNG dimensions, MP4 stream, exact frame counts and multiple distinct frames verified).
- Full Core, Web, Fabric, Desktop and security workflows: pending a new GitHub Actions run for the updated commit.
- Actual downloaded-model inference through Ollama: a mandatory CI qualification step now installs the official Ollama runtime, downloads `qwen3:0.6b`, discovers that exact installed model ID and runs a real inference through Ragam's local gateway. The result is pending the current GitHub Actions run; the authoring shell itself has no reachable Ollama service. The check does not cloud-fallback or upload weights.
