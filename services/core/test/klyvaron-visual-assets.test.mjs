import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessVisualAsset,
  buildVisualDatasetManifest,
  proposeVisualAsset,
  verifyVisualTrainingAdmission,
  KVAI_RIGHTS_CHECKLIST,
} from '../src/klyvaron/visual-assets.mjs';

const digest = (char) => char.repeat(64);
const allRights = Object.fromEntries(KVAI_RIGHTS_CHECKLIST.map((name) => [name, true]));

function asset(overrides = {}) {
  return proposeVisualAsset({
    modality: 'image',
    sourceType: 'licensed_dataset',
    sourceId: 'dataset:sample:001',
    sourceUrl: 'https://dataset.example.org/items/001',
    sourceRevision: 'commit:abc123',
    acquiredAt: '2026-12-01',
    assetSha256: digest('a'),
    byteLength: 4096,
    mimeType: 'image/png',
    dimensions: { width: 1024, height: 1024 },
    license: {
      id: 'CC-BY-4.0',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      documentSha256: digest('b'),
      reviewStatus: 'approved',
      reviewer: 'rights-reviewer',
      reviewedAt: '2026-12-02',
    },
    rights: allRights,
    annotations: { caption: 'A red bicycle beside a brick wall.' },
    split: 'train',
    contentSafetyReview: 'passed',
    ...overrides,
  });
}

test('asset intake pins source, licence, digest and annotations without fetching URLs', () => {
  const record = asset();
  assert.equal(record.schema, 'klyvaron.visual-asset.v1');
  assert.match(record.sourceRecordSha256, /^[a-f0-9]{64}$/);
  assert.equal(assessVisualAsset(record).eligible, true);
});

test('arbitrary or unpinned sources are rejected', () => {
  assert.throws(() => asset({ sourceUrl: 'http://example.org/data' }), /HTTPS/);
  assert.throws(() => asset({ assetSha256: 'not-a-digest' }), /SHA-256/);
  assert.throws(() => asset({ license: { id: 'unknown', url: 'https://example.org/license', documentSha256: digest('c') } }), /licence/);
});

test('user-contributed assets require explicit recorded consent', () => {
  assert.throws(() => asset({ sourceType: 'user_contributed' }), /consent/);
  const consented = asset({ sourceType: 'user_contributed', consent: { status: 'granted', evidenceRef: 'consent:123' } });
  assert.equal(assessVisualAsset(consented).eligible, true);
});

test('video assets require temporal annotations as well as rights review', () => {
  const video = asset({
    modality: 'video',
    mimeType: 'video/mp4',
    dimensions: { width: 1920, height: 1080, durationMs: 8000, frameRate: 24 },
  });
  const result = assessVisualAsset(video);
  assert.equal(result.eligible, false);
  assert.ok(result.blockers.some((item) => /temporal|motion/.test(item)));
});

test('duplicate or incomplete rights records cannot enter an eligible set', () => {
  const duplicate = asset({ duplicateOf: digest('d') });
  assert.equal(assessVisualAsset(duplicate).eligible, false);
  const noRights = asset({ rights: { training: true } });
  assert.equal(assessVisualAsset(noRights).eligible, false);
});

test('manifest proposals enforce four disjoint splits and review gates', () => {
  const records = [
    asset({ sourceId: 'dataset:sample:001', assetSha256: digest('a'), split: 'train' }),
    asset({ sourceId: 'dataset:sample:002', assetSha256: digest('b'), split: 'validation' }),
    asset({ sourceId: 'dataset:sample:003', assetSha256: digest('c'), split: 'heldOut' }),
    asset({ sourceId: 'dataset:sample:004', assetSha256: digest('d'), split: 'outOfDomain' }),
  ];
  const manifest = buildVisualDatasetManifest({
    datasetId: 'kvai-demo',
    version: '1.0.0',
    createdAt: '2026-12-03',
    assets: records,
    reviews: { privacy: 'passed', contamination: 'passed', duplicateAudit: 'passed' },
    splits: {
      train: [records[0].assetId],
      validation: [records[1].assetId],
      heldOut: [records[2].assetId],
      outOfDomain: [records[3].assetId],
    },
  });
  assert.equal(manifest.status, 'proposed_not_training_ready');
  assert.equal(manifest.trainingReady, false);
  assert.deepEqual(manifest.blockers, []);
  const overlap = buildVisualDatasetManifest({
    datasetId: 'kvai-demo', version: '1.0.0', createdAt: '2026-12-03', assets: records,
    reviews: { privacy: 'passed', contamination: 'passed', duplicateAudit: 'passed' },
    splits: { train: [records[0].assetId], validation: [records[1].assetId], heldOut: [records[2].assetId], outOfDomain: [records[2].assetId] },
  });
  assert.ok(overlap.blockers.some((item) => /overlap/.test(item)));
});

test('admission requires external evaluation evidence and eligible training bytes', () => {
  const record = asset();
  const manifest = buildVisualDatasetManifest({
    datasetId: 'kvai-admission', version: '1.0.0', createdAt: '2026-12-03',
    assets: [record, asset({ sourceId: 'dataset:sample:002', assetSha256: digest('b'), split: 'validation' }),
      asset({ sourceId: 'dataset:sample:003', assetSha256: digest('c'), split: 'heldOut' }),
      asset({ sourceId: 'dataset:sample:004', assetSha256: digest('d'), split: 'outOfDomain' })],
    reviews: { privacy: 'passed', contamination: 'passed', duplicateAudit: 'passed' },
    splits: {
      train: [record.assetId],
      validation: [asset({ sourceId: 'dataset:sample:002', assetSha256: digest('b'), split: 'validation' }).assetId],
      heldOut: [asset({ sourceId: 'dataset:sample:003', assetSha256: digest('c'), split: 'heldOut' }).assetId],
      outOfDomain: [asset({ sourceId: 'dataset:sample:004', assetSha256: digest('d'), split: 'outOfDomain' }).assetId],
    },
  });
  const noEval = verifyVisualTrainingAdmission(manifest, { [record.assetId]: record }, null);
  assert.equal(noEval.admitted, false);
  assert.ok(noEval.blockers.some((item) => /evaluation/.test(item)));
});
