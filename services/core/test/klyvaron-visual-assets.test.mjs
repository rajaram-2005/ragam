import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessVisualAsset,
  canonicalVisualDigest,
  KVAI_MAX_ASSETS,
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
  const pending = asset({ license: { id: 'unknown', url: 'https://example.org/license', documentSha256: digest('c') } });
  assert.equal(assessVisualAsset(pending).eligible, false, 'a pinned but unreviewed licence stays quarantined; no licence ID is presumed approved');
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
  const records = [
    record,
    asset({ sourceId: 'dataset:sample:002', assetSha256: digest('b'), split: 'validation' }),
    asset({ sourceId: 'dataset:sample:003', assetSha256: digest('c'), split: 'heldOut' }),
    asset({ sourceId: 'dataset:sample:004', assetSha256: digest('d'), split: 'outOfDomain' }),
  ];
  const manifest = buildVisualDatasetManifest({
    datasetId: 'kvai-admission', version: '1.0.0', createdAt: '2026-12-03',
    assets: records,
    reviews: { privacy: 'passed', contamination: 'passed', duplicateAudit: 'passed' },
    splits: {
      train: [records[0].assetId],
      validation: [records[1].assetId],
      heldOut: [records[2].assetId],
      outOfDomain: [records[3].assetId],
    },
  });
  const noEval = verifyVisualTrainingAdmission(manifest, { [record.assetId]: record }, null);
  assert.equal(noEval.admitted, false);
  assert.ok(noEval.blockers.some((item) => /evaluation/.test(item)));
});

function proposalFixture() {
  const records = ['a', 'b', 'c', 'd'].map((char, index) => asset({ sourceId: `dataset:sample:00${index + 1}`, assetSha256: digest(char), split: ['train', 'validation', 'heldOut', 'outOfDomain'][index] }));
  const input = {
    datasetId: 'kvai-binding', version: '1.0.0', createdAt: '2026-12-03', assets: records,
    reviews: { privacy: 'passed', contamination: 'passed', duplicateAudit: 'passed' },
    splits: Object.fromEntries(['train', 'validation', 'heldOut', 'outOfDomain'].map((split, i) => [split, [records[i].assetId]])),
  };
  const manifest = buildVisualDatasetManifest(input);
  const map = Object.fromEntries(records.map(record => [record.assetId, structuredClone(record)]));
  const evaluation = { status: 'passed', manifestSha256: manifest.manifestSha256, heldOutSeparated: true, outOfDomainEvaluated: true, contaminationReview: 'passed', evidenceRef: 'review:external:001' };
  return { input, records, manifest, map, evaluation };
}
const resignRecord = record => {
  const { sourceRecordSha256, ...body } = record;
  record.sourceRecordSha256 = canonicalVisualDigest(body);
};
const resignManifest = manifest => {
  const { manifestSha256, ...body } = manifest;
  manifest.manifestSha256 = canonicalVisualDigest(body);
};

test('fully consistent metadata is still not byte verification, training authorization or release qualification', () => {
  const f = proposalFixture();
  const result = verifyVisualTrainingAdmission(f.manifest, f.map, f.evaluation);
  assert.equal(result.metadataEligible, true);
  assert.equal(result.admitted, false);
  assert.equal(result.trainingReady, false);
  assert.equal(result.status, 'metadata_verified_training_blocked');
  assert.equal(result.evidenceState, 'caller_asserted_not_authenticated');
  assert.match(result.blockers.join(' '), /byte verification.*authenticity/);
});

test('changed training hash cannot bypass source-record and proposal bindings', () => {
  const f = proposalFixture();
  f.map[f.records[0].assetId].assetSha256 = digest('e');
  assert.equal(verifyVisualTrainingAdmission(f.manifest, f.map, f.evaluation).metadataEligible, false);
  resignRecord(f.map[f.records[0].assetId]);
  assert.equal(verifyVisualTrainingAdmission(f.manifest, f.map, f.evaluation).metadataEligible, false, 'rehashing the record does not rebind the manifest');
});

for (const split of ['train', 'validation', 'heldOut', 'outOfDomain']) {
  test(`admission rechecks eligibility and exact source bindings for ${split}`, () => {
    const f = proposalFixture(), id = f.manifest.splits[split][0];
    f.map[id].rights.training = false;
    resignRecord(f.map[id]);
    assert.equal(assessVisualAsset(f.map[id]).eligible, false);
    assert.equal(verifyVisualTrainingAdmission(f.manifest, f.map, f.evaluation).metadataEligible, false);
    f.map[id] = structuredClone(f.records.find(record => record.assetId === id));
    f.map[id].annotations.caption = 'Different reference';
    resignRecord(f.map[id]);
    assert.equal(verifyVisualTrainingAdmission(f.manifest, f.map, f.evaluation).metadataEligible, false);
  });
}

test('exact duplicate bytes are blocked even with different asset/source IDs and passed audit assertions', () => {
  const f = proposalFixture();
  f.input.assets = f.records.map((record, i) => asset({ ...record, assetId: `separate-id-${i}`, assetSha256: digest('a') }));
  f.input.splits = Object.fromEntries(f.input.assets.map(record => [record.split, [record.assetId]]));
  const proposed = buildVisualDatasetManifest(f.input);
  assert.equal(proposed.status, 'blocked');
  assert.match(proposed.blockers.join(' '), /duplicate media SHA-256/);
});

test('record split labels must match the authoritative four disjoint assignments', () => {
  const f = proposalFixture();
  f.input.assets = f.records.map(record => asset({ ...record, split: 'train' }));
  assert.match(buildVisualDatasetManifest(f.input).blockers.join(' '), /split disagrees/);
});

test('rehashed forged manifests cannot bypass overlap, missing validation, eligibility or readiness checks', () => {
  for (const change of [
    m => { m.splits.heldOut = [...m.splits.train]; },
    m => { m.splits.validation = []; },
    m => { m.trainingReady = true; },
    m => { m.status = 'proposed_not_training_ready'; m.reviewStatus.privacy = 'pending'; },
    m => { m.assets[0].licenseId = 'replacement'; },
    m => { m.assets.pop(); },
  ]) {
    const f = proposalFixture(), forged = structuredClone(f.manifest);
    change(forged); resignManifest(forged);
    assert.equal(verifyVisualTrainingAdmission(forged, f.map, { ...f.evaluation, manifestSha256: forged.manifestSha256 }).metadataEligible, false);
  }
});

test('missing, extra and mismatched map entries cannot satisfy the proposal', () => {
  for (const change of [
    f => { delete f.map[f.records[2].assetId]; },
    f => { f.map.extra = f.records[0]; },
    f => { f.map[f.records[1].assetId] = f.records[0]; },
  ]) {
    const f = proposalFixture(); change(f);
    assert.equal(verifyVisualTrainingAdmission(f.manifest, f.map, f.evaluation).metadataEligible, false);
  }
});

test('evaluation assertions are manifest-bound and cannot on their own authorize training', () => {
  const f = proposalFixture();
  for (const change of [{ manifestSha256: digest('e') }, { evidenceRef: '' }, { heldOutSeparated: 'true' }, { outOfDomainEvaluated: false }, { contaminationReview: 'pending' }]) {
    assert.equal(verifyVisualTrainingAdmission(f.manifest, f.map, { ...f.evaluation, ...change }).metadataEligible, false);
  }
  assert.equal(verifyVisualTrainingAdmission(f.manifest, f.map, f.evaluation).admitted, false);
});

test('positive bounded image and video measurements are required; missing values remain quarantined', () => {
  for (const dimensions of [{ width: -1, height: 0 }, { width: 0, height: 1 }, { width: 1.1, height: 1 }, { width: Infinity, height: 1 }, { width: 65536, height: 1 }]) {
    assert.throws(() => asset({ dimensions }), /measurements|plain JSON/);
  }
  for (const dimensions of [{ width: 1, height: 1, durationMs: 0, frameRate: 24 }, { width: 1, height: 1, durationMs: 1000, frameRate: -1 }]) {
    assert.throws(() => asset({ modality: 'video', mimeType: 'video/mp4', dimensions }), /measurements|plain JSON/);
  }
  assert.equal(assessVisualAsset(asset({ dimensions: {} })).eligible, false);
  assert.equal(assessVisualAsset(asset({ modality: 'video', mimeType: 'video/mp4', annotations: { caption: 'clip', motion: 'pan' }, dimensions: { width: 16, height: 16 } })).eligible, false);
});

test('source revision, contributor evidence and licence pins cannot be empty or inferred', () => {
  assert.throws(() => asset({ sourceRevision: '' }), /revision/);
  assert.throws(() => asset({ sourceType: 'user_contributed', consent: { status: 'granted' } }), /evidence/);
  assert.throws(() => asset({ license: { id: 'CC0', url: 'http://example.org/license', documentSha256: digest('a') } }), /licence/);
  assert.throws(() => asset({ sourceUrl: 'https://user:secret@example.org/file' }), /HTTPS/);
  assert.throws(() => asset({ sourceUrl: 'https://example.org/file#fragment' }), /HTTPS/);
});

test('candidate records and proposals are deeply immutable and their digests are reproducible', () => {
  const f = proposalFixture();
  assert.throws(() => { f.records[0].rights.training = false; }, TypeError);
  assert.throws(() => { f.manifest.splits.train.push('different'); }, TypeError);
  assert.throws(() => { f.manifest.assets[0].assetSha256 = digest('f'); }, TypeError);
  assert.equal(buildVisualDatasetManifest({ ...f.input, assets: [...f.records].reverse() }).manifestSha256, f.manifest.manifestSha256);
  assert.equal(canonicalVisualDigest({ b: 2, a: [1, 3] }), canonicalVisualDigest({ a: [1, 3], b: 2 }));
});

test('canonicalization refuses ambiguous/cyclic/accessor input without invoking getters', () => {
  const cycle = {}; cycle.self = cycle;
  let invoked = false;
  const getter = Object.defineProperty({}, 'data', { enumerable: true, get() { invoked = true; return 'secret'; } });
  let deep = {}; for (let i = 0; i < 26; i++) deep = { deep };
  for (const value of [cycle, getter, deep, { a: undefined }, NaN, new Date(), [, 1], { [Symbol('key')]: 1 }]) assert.throws(() => canonicalVisualDigest(value));
  assert.equal(invoked, false);
});

test('malformed records and admissions fail closed without raw TypeErrors or grants', () => {
  for (const value of [null, {}, 4, 'text', [], { schema: 'klyvaron.visual-asset.v1' }]) {
    assert.equal(assessVisualAsset(value).eligible, false);
    assert.equal(verifyVisualTrainingAdmission(value, {}, null).admitted, false);
  }
  assert.equal(buildVisualDatasetManifest({ assets: [null] }).status, 'blocked');
  const malformed = { toString: 'not-callable' };
  assert.equal(buildVisualDatasetManifest({ assets: [{ assetId: malformed }, null], splits: { train: [malformed, null] } }).status, 'blocked');
  assert.equal(verifyVisualTrainingAdmission(undefined, undefined, undefined).status, 'blocked');
});

test('unknown fields and metadata hashes do not become trusted eligibility assertions', () => {
  const raw = structuredClone(asset()); raw.inspectedBytes = true; resignRecord(raw);
  assert.equal(assessVisualAsset(raw).eligible, false);
  const f = proposalFixture(), altered = structuredClone(f.manifest); altered.evidenceAuthenticated = true; resignManifest(altered);
  assert.equal(verifyVisualTrainingAdmission(altered, f.map, f.evaluation).metadataEligible, false);
});

test('oversized collections and metadata strings are refused before proposal processing', () => {
  assert.throws(() => buildVisualDatasetManifest({ assets: Array(KVAI_MAX_ASSETS + 1).fill(null) }), /limited/);
  assert.throws(() => asset({ annotations: { caption: 'x'.repeat(2001) } }), /oversized/);
  assert.throws(() => asset({ labels: Array(65).fill('tag') }), /oversized/);
});

test('candidate input schema covers runtime pins, contributor evidence and bounded optional fields', async () => {
  const { readFile } = await import('node:fs/promises');
  const schema = JSON.parse(await readFile(new URL('../../../docs/klyvaron-visual-asset-intelligence.examples.json', import.meta.url), 'utf8'));
  assert.equal(schema.additionalProperties, false);
  assert.ok(schema.required.includes('sourceRevision'));
  assert.ok(schema.properties.license.required.includes('documentSha256'));
  assert.equal(schema.properties.dimensions.properties.durationMs.exclusiveMinimum, 0);
  assert.equal(schema.allOf[0].then.properties.consent.properties.evidenceRef.minLength, 1);
  for (const name of ['assetId', 'labels', 'duplicateOf']) assert.ok(schema.properties[name]);
  for (const example of schema.examples) {
    assert.doesNotThrow(() => proposeVisualAsset(example));
    assert.equal(assessVisualAsset(proposeVisualAsset(example)).eligible, false, 'examples deliberately remain review-pending');
  }
});

test('governance foundation has no byte reader, network, app route or worker integration', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/klyvaron/visual-assets.mjs', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(match => match[1]);
  assert.deepEqual(imports, ['node:crypto']);
  assert.doesNotMatch(source, /\b(?:fetch|readFile|writeFile|spawn|execFile)\s*\(/);
  const guide = await readFile(new URL('../../../docs/klyvaron-visual-asset-intelligence.md', import.meta.url), 'utf8');
  assert.match(guide, /always returns `admitted: false`/);
  assert.match(guide, /Existing HSG Image\/Video remains procedural/);
});
