# Windows local hardware profile — 16 GB RAM / NVIDIA 8 GB VRAM

**Profile ID:** `windows-nvidia-8gb-16gb-v1`  
**Target OS:** Windows 11 x64  
**Memory:** 16 GB system RAM  
**GPU:** NVIDIA, 8 GB dedicated VRAM (exact GPU model not yet supplied)  
**CPU:** Intel or AMD x64 (exact SKU/core count not yet supplied)

This profile is a conservative starting point, not a benchmark result. The exact GPU, driver, CPU, thermals and available disk space must be measured on the target computer before enabling larger contexts or models.

## Recommended runtime

Use **Ollama for Windows (native Windows install)** as the first supported local model runtime. Keep its API on loopback at `http://127.0.0.1:11434`. This avoids exposing an unauthenticated model API to the LAN and avoids requiring Docker GPU passthrough for the initial setup.

Aetheris Desktop / native Core on the same Windows host should connect to that loopback URL. Do not assume a Core container can reach a host service bound to 127.0.0.1. The default Docker Compose Core and native Ollama have separate network namespaces; do not solve this by binding Ollama to `0.0.0.0` without a separate, reviewed firewall and network design.

Ollama's Windows app is native, supports NVIDIA GPUs, and exposes its local API on port 11434. Its current Windows documentation lists NVIDIA driver 551.61 or newer. Verify the live driver requirement when packaging each release: https://github.com/ollama/ollama/blob/main/docs/windows.mdx

## Model selection

Use separate models **sequentially**, not concurrently. The general model is the initial default.

| Role | Model ID | Registry size / capability evidence | Profile decision |
|---|---|---|---|
| General assistant + vision | `qwen3.5:4b-q4_K_M` | About 3.3 GB Q4_K_M model plus a 334 MB BF16 vision projector; text, image input, tool and thinking tags in Ollama Library; Apache-2.0 shown on the model page | **Default.** Best balance of memory headroom and broad interaction for this GPU. |
| Coding specialist | `qwen2.5-coder:7b` | About 4.7 GB; 32K catalog context, text, tool support | Optional, on-demand model. Start at 4K context; only use after `ollama ps` confirms an acceptable GPU/CPU split and memory headroom. |
| Multilingual embeddings | `bge-m3` | About 1.2 GB; embedding-only, 8K context, 100+ languages documented by its library card | Optional, on-demand RAG indexer. Do not keep it resident alongside the chat model. |

Registry pages are mutable. Pin each model by its Ollama manifest digest in the installation receipt after pulling. Do not treat a tag name alone as a reproducible artifact identity.

- Qwen3.5 4B Q4_K_M: https://ollama.com/library/qwen3.5:4b-q4_K_M
- Qwen2.5-Coder: https://ollama.com/library/qwen2.5-coder
- BGE-M3: https://ollama.com/library/bge-m3

### Models not selected for the default profile

- **Qwen3.5 9B:** the listed package range is approximately 6.6–7.6 GB before context/KV cache, CUDA runtime, display reservation and other allocations. Do not make it the default on an 8 GB card. It may load only with reduced GPU residency/CPU offload on some machines, which has not been measured here.
- **Qwen3-Coder 30B/Next, 14B/32B coding models, 27B/35B general models:** not suitable as baseline choices for 8 GB VRAM and 16 GB RAM.
- Do not bundle or claim Aetheris/Klyvaron foundation-model weights unless a real licensed weight artifact, checksum, model card and inference acceptance evidence exist.

## Quantization and context policy

| Setting | Initial default | Reason |
|---|---:|---|
| Weight quantization | Q4_K_M for assistant model | Approx. 3.3 GB model payload; preserves VRAM headroom |
| KV cache | Q8_0 | Roughly half the memory of F16 KV cache, with a small quality impact according to Ollama docs |
| Context | 4,096 tokens | Conservative start for 8 GB VRAM |
| Context trial | 8,192 tokens | Raise only after measured VRAM, system RAM and latency tests |
| Parallel requests | 1 | Prevent duplicate KV-cache allocations and model contention |
| Loaded models | 1 | Load the role-specific model on demand |
| Keep alive | 5 minutes | Reuse a warm model briefly, then let memory return |
| Queue | 8 requests | Bound waiting work and avoid uncontrolled backlog |
| Flash Attention | Enabled where supported | Reduces context-memory pressure on supported backends |

Ollama currently defaults to 4K context below 24 GiB VRAM; its docs warn that longer contexts consume more memory. Although agent/coding workflows can benefit from 64K+, this hardware profile must not force that context. Use repository indexing, file selection, retrieval chunks and summarization instead of stuffing entire repositories into one prompt. See https://ollama.com/blog/context-length and https://github.com/ollama/ollama/blob/main/docs/faq.mdx

The 4,096-token default is deliberately lower than the model card's advertised maximum. Advertised maximum context is not a guarantee that the target GPU can allocate it.

## Memory budgets

All values below are **engineering budgets**, not measured usage.

### GPU (8 GB dedicated VRAM)

- Target total Ollama GPU residency: **6.0–6.5 GB maximum**.
- Reserve at least **1.5 GB** for Windows display/compositor, CUDA runtime and transient allocations.
- The 3.3 GB Q4 general model leaves room for KV cache and image processing, but actual use must be measured.
- The 4.7 GB coding model is a conditional single-model workload. If Ollama reports material CPU offload, unstable latency, or less than 1 GB free VRAM under normal desktop load, step down to `qwen2.5-coder:3b` (about 1.9 GB) or use CPU offload knowingly.
- Never load the chat, coding and embedding models concurrently on this profile.

### System RAM (16 GB)

- Keep **4 GB or more** available for Windows, drivers and ordinary desktop services.
- Target **4–6 GB** for one local model/runtime including CPU-resident layers and working buffers.
- Keep the Aetheris Core + desktop/browser budget around **1.5–2.5 GB**.
- Use one inference request at a time. Avoid parallel embedding generation while chatting.
- Close GPU-heavy applications, large IDE workspaces and browser tabs before running the coding model.
- Do not run local model training, large Fabric/JAX jobs or multiple model servers at the same time.

If Windows reports low available memory, model load errors, sustained paging, or an unstable GPU, reduce context to 2K/4K, use the 3B code model, and disable image inputs for that session.

## Ollama Windows environment profile

The supplied script `scripts/Configure-Local-Ollama-Windows.ps1` writes per-user Ollama settings:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Configure-Local-Ollama-Windows.ps1
```

Defaults:
- `OLLAMA_HOST=127.0.0.1:11434`
- `OLLAMA_NO_CLOUD=1`
- `OLLAMA_CONTEXT_LENGTH=4096`
- `OLLAMA_NUM_PARALLEL=1`
- `OLLAMA_MAX_LOADED_MODELS=1`
- `OLLAMA_MAX_QUEUE=8`
- `OLLAMA_KEEP_ALIVE=5m`
- `OLLAMA_FLASH_ATTENTION=1`
- `OLLAMA_KV_CACHE_TYPE=q8_0`

Ollama must be fully exited and restarted after these per-user variables are changed. `OLLAMA_NO_CLOUD=1` disables Ollama cloud features; Aetheris must separately retain strict-offline egress enforcement and local-only provider checks.

To use an SSD/NVMe model directory, pass a path on a drive with sufficient free space:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Configure-Local-Ollama-Windows.ps1 -ModelsPath "D:\Aetheris\OllamaModels"
```

To trial 8K context after successful baseline testing:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Configure-Local-Ollama-Windows.ps1 -ContextLength 8192
```

## Model installation

On a machine with a deliberate, temporary internet connection, install Ollama and then run:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Install-Local-Models-Windows.ps1
```

The script pulls only the default general assistant. Optional models require explicit switches:

```powershell
# Add coding specialist
.\scripts\Install-Local-Models-Windows.ps1 -IncludeCodingModel

# Add multilingual embeddings as well
.\scripts\Install-Local-Models-Windows.ps1 -IncludeCodingModel -IncludeEmbeddings
```

The model store will need approximately 3.3 GB for the default assistant, another 4.7 GB for the coding specialist, and another 1.2 GB for BGE-M3, plus temporary download/cache headroom. Keep at least 20 GB free on the model drive.

## Air-gapped / offline installation

The first installation and model provisioning may use a separate internet-connected staging computer. The actual target can remain disconnected:

1. On the staging computer, download the official Ollama Windows installer, a supported NVIDIA driver installer, the Aetheris Desktop package/source build inputs, and the chosen models. Record installer publishers/versions and model manifest digests.
2. Pull the selected models with the supplied model-install script. Run `ollama list` and `ollama show <model>` to record installed identifiers and metadata. Save the complete output and compute SHA-256 hashes of the model-store manifest files for the installation receipt.
3. Fully exit Ollama. Copy the **entire model store directory**, including its manifests and blobs, to encrypted removable media. Do not copy only individual blob files.
4. On the Windows 11 target, install the already-downloaded NVIDIA driver and the same Ollama installer version used on the staging computer. Install Aetheris Desktop from a locally verified package. The repository's current desktop workflow artifacts are unsigned CI previews, not signed public releases; do not treat them as production-signed installers.
5. Copy the complete model store to the target SSD. Configure `OLLAMA_MODELS` to that directory using the supplied configuration script.
6. Restart Ollama. Run `ollama list`, `ollama ps`, and a local chat smoke test while the network is disconnected.
7. Set Aetheris Local-only mode, select the local Ollama connection and the exact installed model ID. Leave cloud/provider connections disabled. Verify the Aetheris strict-offline egress test and Windows Firewall outbound policy before calling the installation air-gapped.

For a source build on the target, Node/npm dependencies must also be staged: either build the Desktop installer on the connected staging machine and transfer it, or populate an npm cache and verify `npm ci --offline` succeeds before disconnecting. A cold `npm install`, `npm ci`, Docker image pull or model pull is not an offline operation.

Do not expose Ollama to the LAN to make Docker Desktop reach it. The recommended Windows profile uses Aetheris Desktop/native Core and the loopback Ollama API. A containerized Ollama deployment needs a separately designed NVIDIA/WSL2 GPU path and network isolation before it can be enabled.

## Acceptance checklist

- [ ] Windows 11 x64; exact NVIDIA GPU model and driver captured.
- [ ] `nvidia-smi` succeeds and reports the expected 8 GB GPU.
- [ ] Ollama native Windows runtime installed; `http://127.0.0.1:11434/api/tags` responds locally.
- [ ] Cloud features disabled in Ollama and Aetheris Local-only mode enabled.
- [ ] `qwen3.5:4b-q4_K_M` is installed and identified by manifest digest.
- [ ] `ollama ps` confirms the actual model residency, processor split and context.
- [ ] Multi-turn text chat succeeds with external network disconnected.
- [ ] Image input is tested separately; capability display is based on actual model/provider metadata.
- [ ] Tool calls are proposals and require Aetheris approval; no model-originated tool executes directly.
- [ ] Aetheris memory and RAG are local; embedding model is invoked sequentially.
- [ ] Strict-offline tests show no attempted external fetch reaches the network stack.
- [ ] Model-switch, stop/cancel, restart and persistence tests pass.
- [ ] GPU/RAM peak, tokens/sec, first-token latency and context limits are measured on the actual machine.

## Remaining hardware input

The exact NVIDIA GPU model (for example, RTX 2060 8 GB vs RTX 4060 Ti 8 GB) and exact CPU SKU/core count are not yet supplied. Those details are required before setting a final performance target. The profile therefore does not promise a tokens-per-second rate or guarantee that the optional 7B coding model will stay fully on the GPU.
