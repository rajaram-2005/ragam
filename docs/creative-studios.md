# Image and Video creative workspaces

Image and Video remain two of the existing five areas, not additional products or a
hosted service. Each runs in the owner's personal self-host installation.

## Workspace layout

- Large result canvas / video player with fit/fill preview and original download.
  Only succeeded jobs with Core-stored, validated artifacts appear on the stage.
  A stored-result strip selects previous outputs; the job records retain provenance,
  failure reasons, cancellation and deletion. Filling the preview does not crop or
  change the downloaded artifact. Native HSG exports Motion JPEG in MP4; browser
  codec support varies. For first-party native artifacts the canvas reads the stored
  JPEG frame sequence locally, with explicit Play/Pause and frame scrubbing, without
  transcoding or autoplay. This preview is silent, like native output. It is bounded
  to 64 MiB / 1,000 frames / 600 seconds; malformed or larger native clips are refused
  with an original-download notice. General external video still uses the browser
  video player with an explicit codec-failure notice; no substitute clip is shown.
- Native Klyvaron Lite / Pro / Max profile cards in **both** studios. Native IDs come
  from the independent Core `klyvaron.modelIdentities` metadata, even while an external
  media connection is active. Selecting a card activates that modality and exact ID,
  not Chat, and does not render. Missing external selections remain unavailable until
  explicitly replaced; metadata refresh must never silently choose native instead.
- Searchable generation-provider browser sourced from Core's catalogue. This build
  exposes nine Image connectors and five Video connectors; the catalogue is the source
  of truth, not a second hard-coded frontend vendor list. A card opens that provider
  in secure settings. Browsing does not save credentials, test, activate or infer.
  Saved connection labels do not establish live inference, current quota or pricing.
- Existing document references, Image scene/layer tools and Video storyboard/timeline
  remain available. On small screens the input tray follows the canvas. The shared
  mobile drawer no longer consumes a flex column or clips the workspace.

## Unified assets → analysis → review → generation

1. **Add references locally.** Text (`txt/md/csv/json/log`), selectable-text PDF,
   image (`jpg/png/webp/gif`), audio (`wav/mp3/m4a/ogg/flac/webm`) and video
   (`mp4/webm`) share one tray. Files are read in the browser; selection is not
   permission to send. Images and browser-supported audio/video containers can be
   previewed locally. WebM uses explicit browser video MIME when available, otherwise
   the shared parser's audio classification; the user can inspect the kind in the tray.
2. **Choose an exact analysis model.** This is the explicitly configured **active
   Chat connector**, independent of the generation destination. Change it in secure
   settings if needed. Its wire must support every selected binary media kind. Wire
   encoding support is not a guarantee that every discovered model understands that
   modality; model/provider refusal is surfaced, never routed to a fallback.
3. **Approve one analysis transfer and possible charges.** Approval binds references,
   selection, direction, exact model, recipient/revision, and sensitive-content choice.
   Changes invalidate it. Analysis calls the existing guarded `/api/chat` route, with
   no conversation ID, knowledge/memory, search or tools. Binary payloads are subject
   to server validation and media consent. Text secrets still undergo Core redaction;
   image/audio/video content is not guaranteed to be inspected or redacted. Provider
   retention, billing and vendor processing still apply.
4. **Review and edit the returned production brief.** Sources, requested model and
   responding provider are shown with the untrusted text. A brief must contain 1–4,000
   trimmed characters to copy. Failed/stopped analysis does not automatically retry,
   start a generation job or overwrite a previous reviewed brief. Stopping cannot undo
   transfer or guarantee no charge. The tray/analysis drafts are temporary browser
   component state and clear when leaving the Studio; they are not a reference library.
5. **Explicitly use the reviewed brief in the generation prompt.** This passes text
   only, not the reference media. Review the generation provider, exact listed model,
   parameters and **separate** per-request external approval. Then generate manually.
   Editing/replacing the prompt invalidates generation approval. There is no automatic
   analysis-to-generation chain, cross-provider transfer or paid call on upload.

### Bounds and non-features

The tray holds at most three assets. Text files are at most 200 KiB each; PDFs/media
are at most 3 MiB each. Extracted reference text is at most 80,000 characters total;
outbound binary media is at most 5 MiB total. PDFs have at most 40 pages. The browser
parser validates allowed signatures; Core validates media again at transfer. Browser
codec availability varies. Scanned-PDF OCR, arbitrary file conversion and unrestricted
large-video analysis are not implemented. Unsupported files are refused, not silently
labelled as understood. Extracted PDF text is sent, not the original PDF bytes.

This workflow is **semantic reference-to-brief-to-generation**, not pixel-conditioned
image-to-image editing, video-to-video rendering, transcription export or direct native
understanding of arbitrary media. Klyvaron HSG is a bounded procedural renderer; the
six Image/Video identities are resource profiles over shared algorithms, not six
trained generative models or a photorealism claim.

Image generation now defaults to HSG prompt compilation when native is selected.
**Render committed 3D scene** explicitly chooses the edited unit-box scene instead;
its geometry is validated and unsupported shapes are refused. Applying an analysed
brief switches back to prompt compilation, so the unrelated default cube cannot
silently replace the reviewed direction. Native prompt vocabulary remains bounded.

## Verification boundary

Added Web tests cover local-only ingest, supported blocks, exact models, incompatible
media refusal, per-request approval invalidation, duplicate read/request protection,
aggregate limits, stop, explicit brief application, result selection, provider browsing,
native discovery alongside active external selections, and opt-in edited-scene render.
Core tests send the actual Studio analysis request through a loopback Gemini-protocol
fixture, verify all three binary modalities and no automatic jobs/conversation, and
render/store artifacts using **all six native IDs** while external connections are
selected. They do not call a live vendor.

A local headless Chromium check of the production build exercised both studios at
1512px and 390px against an isolated temporary personal Core. It found and fixed the
Image viewport's incorrect default-vs-named lazy import and the mobile canvas/drawer
clipping. Chromium could not decode native MP4V/JPEG, so a native-only original-frame
player was added instead of claiming universal browser codec support. The real JPEG
samples also revealed pre-existing encoder bugs: marker lengths, Huffman table identity,
entropy byte stuffing/padding, coefficient amplitude, component interleaving, chroma
centering and DCT scaling were corrected. MP4 box nesting, movie/track header fields,
sample sizes, media offsets and the JPEG sample-entry tag were also corrected. An
independent FFprobe check read all four sampled frames for each Video tier at the
expected 256/512/1024 resolution, 4 fps and one-second duration, without decode errors.
Chromium then decoded the native frames,
played past the first frame and scrubbed back to frame zero, without a page error.
Previously stored malformed native videos are not rewritten; they can still be
downloaded and may require an explicit regeneration. This is local browser evidence,
not paid-provider or hardware qualification.

No connector was configured with real credentials, no live/paid inference or deployment
was performed, and no trained-model production gate is promoted by these changes.

## Local check results — 2026-12-04

| Check | Result |
|---|---|
| Full Core, with locked Python prerequisites | 1,456 passed, 0 failed, 4 existing missing-trained-artifact skips (1,460 total) |
| Full Web | 348 passed, 0 failed |
| Full Fabric compatibility | 837 passed, 0 failed |
| Focused native codec/routes/docs/release | 91 passed, 0 failed |
| Cross-feature loopback HTTP qualification | 23 passed, 0 failed; synthetic provider only |
| Repository security/syntax checks | 10 passed, 0 failed |
| Web dependency audit | 0 vulnerabilities |
| Production build / API inventory | Passed |
| Browser | Both Studios at 1512/390px; secure provider deep link; real native image decode; native video frame playback and scrubbing; light-theme widths; no page errors in the completed checks |
| Independent Video probe | Lite/Pro/Max: 4 decoded frames each, 256/512/1024 square, 4 fps, 1 second; no decode errors |

No new production dependency was introduced. Browser/probe tools were isolated
verification tools, not bundled runtime libraries. New-head CI remains separate
from these local results; skipped trained-artifact gates are not qualification.
