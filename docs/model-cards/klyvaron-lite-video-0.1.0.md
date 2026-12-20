# Model card — klyvaron-lite-video 0.1.0

> **Archive notice:** this record is not release evidence. The Klyvaron HSG engine uses no model weights; it is a deterministic procedural renderer, not a trained model.
| | |
|---|---|
| **Identifier** | `klyvaron-lite-video@0.1.0` |
| **Family** | `klyvaron-lite` |
| **Modality** | `video` |
| **Architecture** | `klyvaron-hsg-v1` (native procedural renderer; `0` parameters) |
| **Status** | `not_released` — native HSG engine manifest; not a trained-weight release |
| **Licence** | MIT |
| **Weights SHA-256** | none — no weights, no GPU runtime, no external generation API |
| **Supported tasks** | `video.generate` |
| **Unsupported tasks** | `cinematic_open_world_text_to_video, video.edit, video.understand` |

## Engine behaviour

- Compiles a prompt (or an explicitly edited storyboard) to a validated scene, samples it over time, and encodes a single-file Motion-JPEG-in-MP4.
- The Lite profile bounds resolution, frame count and duration; excessive clips are rejected rather than silently truncated.
- Output is deterministic for a fixed seed; a frame-sequence digest is recorded for traceability.

## Known Limitations

- Deterministic procedural renderer. It is not unrestricted cinematic text-to-video.
- Resolution, frame count and duration are bounded by the Lite profile.
- Video editing and video understanding remain out of scope for the engine.

## Intended Use & Out-of-Scope Limitations

- **Intended use**: local/worker execution of `video.generate` in RAGAM via the native HSG route.
- **Out of scope**: `cinematic_open_world_text_to_video, video.edit, video.understand`.
