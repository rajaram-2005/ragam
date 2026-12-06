# Visual asset metadata governance

Incorporates the metadata proposal from PR #64 after the Studio foundation in
PR #63, with hardened record/manifest bindings and fail-closed admission.

This pure library imports only Node crypto. It never reads files, fetches URLs,
collects Studio inputs, scrapes, persists media, downloads models or runs training.
It is not wired to app routes, the Studio UI, or checkpoint promotion.

- `proposeVisualAsset`: bounded normalized candidate metadata, deeply frozen.
  Requires pinned source/licence metadata. Unreviewed licences stay pending.
- `assessVisualAsset`: integrity and review assertions, not byte/legal verification.
- `buildVisualDatasetManifest`: exact unique hashes/IDs, all four nonempty disjoint
  splits, source-record/split binding, privacy/contamination/duplicate assertions.
  Always `trainingReady: false`.
- `verifyVisualTrainingAdmission`: rebuilds the proposal from **all** supplied
  records and checks manifest-bound evaluation assertions. Always `admitted: false`.
  A passing metadata check is `metadata_verified_training_blocked`, never permission
  to start a worker. Evidence remains caller-asserted, not authenticated.
- `canonicalVisualDigest`: bounded canonical JSON SHA-256, not a signature.

No automatic rights are inferred from a licence ID or source category. Digests
bind supplied metadata, not actual bytes, consent evidence or human reviewers.
Exact duplicates are blocked; perceptual similarity/leakage is not detected.

See [the governance scope and schema](../../../../docs/klyvaron-visual-asset-intelligence.md)
for limits and future prerequisites. Run the focused tests from the repository
root: `node --test services/core/test/klyvaron-visual-assets.test.mjs`.
