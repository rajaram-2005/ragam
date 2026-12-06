# Klyvaron Visual Asset Intelligence — metadata foundation

## Integration order and present scope

The Image/Video Studios and reviewed multimodal input workflow in PR #63 are the
foundation. The metadata proposal from PR #64 is incorporated **after** that work
on the same branch, with integrity fixes and regression tests. This does not merge
or close either PR. See [Creative Studios](creative-studios.md) for the shipped UI.

This module is an isolated, zero-dependency metadata library, **not a collector or
training pipeline**. It imports only Node crypto. No app route, Studio panel,
database migration, network fetch, filesystem reader, downloaded model, scheduled
job, scraping, automatic asset ingestion, paid call or training is introduced.
There is no new upload destination. Each personal self-host installation retains
control of its media and connectors. Existing Studio inputs are not automatically
converted to dataset candidates or reused for training.

## Implemented API

`services/core/src/klyvaron/visual-assets.mjs` exports:

| API | Actual guarantee |
| --- | --- |
| `proposeVisualAsset(input)` | Validates and deep-freezes normalized candidate metadata, with a reproducible source-record digest. Throws `VisualAssetError` for invalid input. |
| `assessVisualAsset(record)` | Checks canonical record integrity, complete bounded media metadata, licence/rights/safety review assertions, annotations, duplicate flag and split assignment. Malformed records are blocked. |
| `buildVisualDatasetManifest(input)` | Builds a deep-frozen, hashed proposal; rechecks all records, unique IDs and exact media hashes, full split coverage, record/split agreement, and privacy/contamination/duplicate audit assertions. |
| `verifyVisualTrainingAdmission(manifest, assetsById, evaluation)` | Reconstructs the proposal from every split's supplied records, checks exact bindings and evaluation metadata, but **always returns `admitted: false` and `trainingReady: false`**. |
| `canonicalVisualDigest(value)` | Hashes bounded canonical plain JSON. Rejects cycles, undefined, non-finite numbers, getters, hidden/symbol fields and ambiguous arrays. Not a signature. |

## Candidate intake and quarantine

A candidate needs an image/video modality, recognized source category, stable
source ID, HTTPS source URL without credentials or fragment, nonempty pinned
source revision, real ISO acquisition date, staged-media SHA-256 and pinned licence
ID/HTTPS URL/document SHA-256. URLs and digest strings are recorded, **not fetched
or verified against actual files**. A source category or a familiar licence ID is
never an automatic rights grant. Pinned but unreviewed or unknown licences may be
recorded as pending candidates; assessment blocks them until review is complete.

User-contributed media additionally requires explicit `consent.status: granted`
and a nonempty `consent.evidenceRef`. This records a caller assertion, not a
verified consent document. Do not put secrets or personal information in metadata.
The library does not persist it and its digest is not anonymization.

Missing media measurements stay pending. Supplied measurements must be positive
and bounded: dimensions are integers up to 65,535; video duration is at most
86,400,000 ms and frame rate at most 240. Eligibility requires MIME/byte length,
width/height, and for video duration/frame rate and motion or temporal annotation.
Supported MIME values are JPEG/PNG/WebP/AVIF for image and MP4/WebM/QuickTime for
video. These are metadata constraints, not codec validation.

Assessment also requires an attributable approved licence review (reviewer/date),
caption, passed content-safety assertion, no `duplicateOf`, and all seven explicit
rights assertions: training, commercial use, derivative weights, redistribution,
attribution satisfied, privacy reviewed, and consent verified. These assertions
must be reviewed by the installer; this code cannot establish their legal truth.

## Dataset proposal and integrity

A proposal has a stable dataset ID, semver version, real creation date and at most
10,000 records, additionally subject to the shared canonical JSON budget (250,000
nodes, depth 24, 16 MiB of string characters). All four splits — `train`, `validation`, `heldOut`, `outOfDomain` —
are nonempty, disjoint by asset ID **and exact media SHA-256**, cover every record
exactly once, and agree with each record's declared split. Exact duplicate bytes
are blocked even when the caller supplies different source IDs and passed audit
assertions. Perceptual similarity, provenance authenticity and semantic leakage
are **not detected**; those require separate review/evidence systems.

Privacy, contamination and duplicate-audit assertions must pass. The manifest
binds each full source-record digest and media hash, licence document digest,
annotation digest and split. All training as well as evaluation records are
revalidated during admission checking. Changing a training hash, rehashing only a
record, swapping an ID, supplying extra records or self-rehashing a malformed
manifest cannot bypass the reconstruction checks.

Proposals are `blocked` or `proposed_not_training_ready`; `trainingReady` is always
false. Reordering input records does not change a valid proposal's digest. A
SHA-256 binds supplied metadata, not human identity, file content or legal rights.

## Admission remains fail-closed

Evaluation metadata must reference the exact manifest digest, a nonempty evidence
reference and passed held-out separation, out-of-domain and contamination
assertions. A fully consistent result has `metadataEligible: true`,
`status: metadata_verified_training_blocked`, and
`evidenceState: caller_asserted_not_authenticated`. Otherwise it has
`metadataEligible: false` and `status: blocked`, with metadata blockers.

**Neither result admits training.** `admitted` and `trainingReady` remain false;
blockers explicitly name absent byte verification/evidence authentication and
absent user-authorized visual worker, architecture/hardware qualification and
promotion integration. The module does not bridge its metadata to the existing
trained Chat/Voice release trust chain or qualify any checkpoint. Caller-controlled
`evaluation.status: passed` cannot become trusted evidence.

A future separate implementation would need reviewed local-byte intake, trusted
signed review/evaluation evidence, explicit user consent to a particular worker,
qualified hardware/model architecture, independently held-out evaluation,
revocation/deletion handling and separately authorized release promotion. None is
implemented or authorized here. Existing HSG Image/Video remains procedural;
there are no learned visual weights or claims of trained visual quality.

## Schema, examples and tests

Despite its historical filename,
[`klyvaron-visual-asset-intelligence.examples.json`](klyvaron-visual-asset-intelligence.examples.json)
is a draft 2020-12 **candidate-input JSON Schema**, not a dataset or download list.
It describes a supported, typo-rejecting subset of candidate input. Optional fields
can be omitted for pending review; its conditional contributor rule requires
consent evidence. Runtime validation and assessment remain authoritative; JSON
Schema alone cannot establish eligibility or rights. Valid candidate examples are
embedded in the schema. Derived record/manifest fields are not candidate inputs.

Run `node --test services/core/test/klyvaron-visual-assets.test.mjs` for the
metadata, tampering, duplicate/split, malformed-input and fail-closed admission
regressions. Tests use synthetic metadata, no real media or external requests.
