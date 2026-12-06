# Visual asset module

The pure metadata and admission API is implemented in `visual-assets.mjs`.

- `proposeVisualAsset(input)`: validate and canonicalise a candidate asset record; no network or file access.
- `assessVisualAsset(asset)`: identify missing licence, privacy, consent, byte, safety and annotation requirements.
- `buildVisualDatasetManifest(input)`: build an immutable proposal with four disjoint splits and dataset-level reviews. Output always has `trainingReady: false`.
- `verifyVisualTrainingAdmission(manifest, assetsById, evaluation)`: gate training admission on eligible training assets and independent held-out/out-of-domain evaluation.

The module intentionally does not make the existing Image/Video procedural HSG engines learn. No URL fetcher, scraper, model trainer, checkpoint writer or automatic training route is added by this change. These require separate sandboxed infrastructure, human rights review and integration tests.
