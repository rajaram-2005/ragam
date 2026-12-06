# Klyvaron Visual Asset Intelligence (KVAI)

**Scope:** Image Studio and Video Studio only. This subsystem is not a chat corpus collector and must never ingest Chat transcripts, account memory, workspace documents, private files, or user prompts automatically.

## Purpose

KVAI is the governed asset-learning pipeline for the Klyvaron Image/Video family. It supplements web discovery with reproducible data curation, annotation, evaluation, and controlled adaptation.

The current native Klyvaron Image and Video engines are procedural HSG systems. KVAI is a data and qualification foundation; adding it does not turn HSG into a neural generator or imply that image/video weights exist. The current engines remain useful as deterministic baselines and can generate synthetic, provenance-labelled examples.

## Learning data layers

1. **Source registry:** record the exact dataset/source name, canonical URL, pinned revision, retrieval date, licence document digest, allowed purposes, attribution obligations, and responsible reviewer.
2. **Asset acquisition:** use approved dataset exports, official download endpoints, creator uploads with explicit consent, first-party captures, or controlled synthetic generation. No arbitrary crawling, robots/access-control bypass, paywall circumvention, or platform scraping.
3. **Asset validation:** inspect bytes rather than trusting extensions or MIME claims; calculate SHA-256; record dimensions, codec, duration, frame rate, image orientation, colour profile, corruption, and safety review.
4. **Deduplication and contamination:** exact hashes first; perceptual image hashes and video frame/keyframe fingerprints second; near-duplicate cluster review; cross-split leakage checks; source and prompt contamination checks.
5. **Annotations:** image caption, objects, scene, style, composition, camera, lighting, colour palette, spatial relations; video shot boundaries, action/motion, camera trajectory, temporal ordering, object identity consistency, transitions, frame rate and duration.
6. **Dataset versions:** immutable manifests, per-record rights metadata, train/validation/held-out/out-of-domain splits, reproducible manifests and digests.
7. **Evaluation:** image prompt adherence, visual quality, diversity, text rendering, object/attribute consistency, spatial relations, safety; video temporal consistency, identity persistence, motion smoothness, scene continuity, prompt adherence and flicker.
8. **Controlled learning:** first use retrieval/style memory or prompt/conditioning improvements where appropriate; only train adapters/foundation weights when architecture, licensed data, compute and evaluation gates are ready. No automatic training on web-collected content.
9. **Promotion:** candidate checkpoint is not a release. Run regression, held-out and out-of-domain suites; inspect licence/attribution; compare to the prior Klyvaron release and deterministic HSG baseline; record weights digest, model card, limitations, hardware profile and rollback pointer. Promote only by explicit operator action.

## Additional differentiators beyond web assets

- **Synthetic curriculum:** render labelled scenes with controlled variation in light, materials, geometry, weather, camera and motion. Record the scene graph, random seed and engine revision as ground truth.
- **Counterfactual pairs:** paired examples differ by one attribute (red/blue object, left/right placement, day/night lighting) to measure controllability rather than visual memorisation.
- **Temporal curriculum:** same actor/object/scene across camera cuts, occlusion, speed changes and scene transitions; labels carry persistent entity IDs and time intervals.
- **Preference and critique data:** collect opt-in pairwise comparisons and structured critique labels, with consent and retention controls. Do not treat clicks, edits or private prompts as consent to train.
- **Hard-negative sets:** confusing layouts, wrong object counts, broken hands/text, impossible geometry, temporal identity swaps, flicker and discontinuous motion. Store failure taxonomy, not just a scalar score.
- **Evaluation-first loops:** use failures to identify missing coverage, propose targeted data additions and re-run benchmarks. A model must not train against its own generated outputs without contamination controls and independent validation.
- **Multilingual visual concepts:** captions and scene labels across reviewed languages, including Tamil and English, while preserving one canonical semantic annotation and provenance.
- **Domain packs:** separately permissioned photography, product imagery, design/illustration, architecture, industrial scenes, and cinematic/video motion. Packs remain separable so a licence or quality issue can be quarantined without invalidating unrelated data.

## Candidate public resources to evaluate

The list is a discovery queue, not approval to download or train. Re-check current terms, version, data card and item-level restrictions before acquisition:

| Resource | Potential use | Review before use |
|---|---|---|
| COCO | object/scene grounding, captions | dataset terms, annotation terms, image-source rights |
| Open Images | object localisation and diversity | per-image licence, attribution, exclusions |
| Wikimedia Commons | verified public-domain/CC assets | each file's licence, attribution and personality/property rights |
| Unsplash / Pexels | photography distribution/style coverage | API terms, collection and ML training restrictions; do not assume downloadable means trainable |
| LAION subsets | large-scale image-text research | provenance, opt-out, source URLs, safety, deduplication, and legal/ethical review; not a default source |
| Hugging Face datasets | curated dataset discovery | dataset card, exact revision, each upstream licence and gated terms |
| WebVid / InternVid / HD-VILA | video-text and temporal learning research | source rights, licence, redistribution, personal data, consent, and access terms |
| First-party synthetic HSG | exact scene-graph supervision | distinguish synthetic data from real-world images; version generator and seed |

No dataset is approved solely because it is publicly indexed, has a permissive repository licence, or can be downloaded.

## Tier strategy

| Tier | Asset strategy | Qualification |
|---|---|---|
| Klyvaron Lite | compact curated subset; lower resolutions; efficient image adapters; short clips/low frame rates | CPU and memory budgets; measured quality/latency |
| Klyvaron Pro | balanced multi-domain library; larger image/video adapters; improved temporal curriculum | GPU backend probe, memory and throughput evidence |
| Klyvaron Max | broad, high-resolution and long-temporal coverage; stronger diversity and hard-negative sets | high-memory accelerator qualification, full held-out and stress tests |

Tiers are product targets, not claims that model checkpoints currently exist. A tier claim requires a distinct released artifact and measured capability records.

## Security and privacy

- Do not fetch arbitrary URLs from the Core process. Use a separate downloader with domain allowlists, DNS/IP rebinding checks, redirect revalidation, private/link-local address denial, byte/time limits, archive-bomb protection and malware scanning.
- Do not execute metadata, captions, scripts, model code or archive contents.
- Keep API credentials out of manifests, logs, Git, and training artefacts.
- Store original source URI and licence provenance, but avoid storing unnecessary personal data.
- Honour opt-outs, revocations, takedown requests and source deletion with lineage-based quarantine and rebuild.
- Preserve immutable audit events for dataset approvals, revocations, training runs and checkpoint promotion.
- Split data by source/creator/time cluster where needed; random per-file splitting can leak near-duplicates.

## API integration plan

The first implementation is a pure metadata/governance module under `services/core/src/klyvaron/visual-assets.mjs`. It deliberately has no network or filesystem access. Next implementation phases should add:

- Account-scoped asset registry and dataset version store.
- Admin-only endpoints for source registration, asset proposal, review, manifest creation and revocation.
- Separate sandbox collector for explicitly approved sources and local uploads.
- Offline byte verifier for image/video metadata, malware and perceptual duplicate fingerprints.
- Annotation adapters (human review first; optional vision models only after explicit provider consent).
- Evaluation harness and visual benchmark reports.
- A dedicated Image/Video Studio learning panel showing dataset health, licence status, annotation coverage, tier readiness, training runs and release evidence.

Any future endpoint must use the authenticated account/role, per-account data storage, CSRF/origin checks, request-size bounds, rate limits, audit events and explicit user consent. It must not expose asset intake to anonymous users.

## Readiness semantics

- `candidate`: source discovered, not acquired.
- `quarantined`: acquired but rights/privacy/safety/integrity unresolved.
- `eligible_for_manifest_review`: per-asset checks pass; dataset-level reviews outstanding.
- `proposed_not_training_ready`: immutable manifest built, but it is not trainable.
- `admitted_for_user_authorized_training`: every gate, byte hash and split check passed; a separate explicit training action is still required.
- `trained_unqualified`: checkpoint exists but evaluation or release qualification is incomplete.
- `released`: model card, licence/provenance, held-out evidence, hardware and rollback gates pass.

The initial KVAI module only emits a proposal and never returns `trainingReady: true`.
