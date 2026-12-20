# Model card — klyvaron-lite-image 0.1.0

> **Archive notice:** this record is not release evidence. The Klyvaron HSG engine uses no model weights; it is a deterministic procedural renderer, not a trained model.
| | |
|---|---|
| **Identifier** | `klyvaron-lite-image@0.1.0` |
| **Family** | `klyvaron-lite` |
| **Modality** | `image` |
| **Architecture** | `klyvaron-hsg-v1` (native procedural renderer; `0` parameters) |
| **Status** | `not_released` — native HSG engine manifest; not a trained-weight release |
| **Licence** | MIT |
| **Weights SHA-256** | none — no weights, no GPU runtime, no external generation API |
| **Supported tasks** | `image.generate` |
| **Unsupported tasks** | `photorealistic_megapixel_open_world_synthesis, typographic_text_rendering_in_images, image.edit, vision.understand` |

## Engine behaviour

- Compiles a prompt (or an explicitly edited scene graph) to a validated scene, rasterises it, and encodes a PNG.
- The Lite profile bounds resolution and scene-object counts; larger scenes are rejected rather than silently shrunk.
- Output is deterministic for a fixed seed; a scene-graph digest is recorded for traceability.

## Known Limitations

- Deterministic procedural renderer. It is not unrestricted photorealistic synthesis.
- Resolution and scene-object budgets are bounded by the Lite profile.
- Image editing and image understanding remain out of scope for the engine.

## Intended Use & Out-of-Scope Limitations

- **Intended use**: local/worker execution of `image.generate` in RAGAM via the native HSG route.
- **Out of scope**: `photorealistic_megapixel_open_world_synthesis, typographic_text_rendering_in_images, image.edit, vision.understand`.
