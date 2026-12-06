/**
 * Klyvaron Visual Asset Intelligence (KVAI)
 *
 * Metadata-only asset governance for Image and Video learning.
 *
 * This module deliberately does not crawl arbitrary websites, download media,
 * scrape social platforms, bypass access controls, or infer licence permissions.
 * Collectors must supply pinned source metadata and explicit acquisition evidence.
 * Bytes are staged by a separate sandboxed collector and verified by the operator.
 *
 * The engine produces a manifest proposal, not a training-ready dataset. A human
 * rights/privacy review plus byte verification and held-out evaluation are required
 * before any training run can consume a dataset.
 */

import { createHash } from 'node:crypto';

export const KVAI_SCHEMA = 'klyvaron.visual-asset.v1';
export const KVAI_MANIFEST_SCHEMA = 'klyvaron.visual-dataset-manifest.v1';
export const KVAI_MODALITIES = Object.freeze(['image', 'video']);
export const KVAI_SPLITS = Object.freeze(['train', 'validation', 'heldOut', 'outOfDomain']);

const SHA256 = /^[a-f0-9]{64}$/i;
const ID = /^[a-z0-9][a-z0-9._:-]{1,127}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE_TYPES = new Set(['first_party', 'public_domain', 'licensed_dataset', 'synthetic', 'user_contributed']);
const RIGHTS = Object.freeze([
  'training',
  'commercialUse',
  'derivativeWeights',
  'redistribution',
  'attributionSatisfied',
  'privacyReviewed',
  'consentVerified',
]);

export class VisualAssetError extends Error {
  constructor(message, code = 'visual_asset_invalid') {
    super(message);
    this.name = 'VisualAssetError';
    this.code = code;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function canonicalVisualDigest(value) {
  const canonical = (item) => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number' && Number.isFinite(item)) return item;
    if (Array.isArray(item)) return item.map(canonical);
    if (!isRecord(item)) throw new VisualAssetError('Manifest contains a non-JSON value.');
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, canonical(item[key])]));
  };
  return sha256(JSON.stringify(canonical(value)));
}

function validHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

function validDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function cleanText(value, max = 2000) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}

/**
 * Register one candidate without fetching it. sourceDigest pins the exact source record;
 * assetSha256 pins the acquired media bytes after a trusted collector has staged them.
 */
export function proposeVisualAsset(input = {}) {
  const modality = input.modality;
  if (!KVAI_MODALITIES.includes(modality)) throw new VisualAssetError('Modality must be image or video.');
  if (!SOURCE_TYPES.has(input.sourceType)) throw new VisualAssetError('Unsupported or unreviewed source type.');
  if (!validHttpsUrl(input.sourceUrl)) throw new VisualAssetError('A canonical HTTPS source URL is required.');
  if (!ID.test(input.sourceId ?? '')) throw new VisualAssetError('A stable source identifier is required.');
  if (!SHA256.test(input.assetSha256 ?? '')) throw new VisualAssetError('A SHA-256 digest of the staged media is required.');
  if (!validDate(input.acquiredAt)) throw new VisualAssetError('Acquisition date must use YYYY-MM-DD.');
  if (input.sourceType === 'user_contributed' && input.consent?.status !== 'granted') {
    throw new VisualAssetError('User-contributed media requires explicit recorded consent.', 'consent_required');
  }

  const license = input.license ?? {};
  if (!cleanText(license.id, 128) || !validHttpsUrl(license.url) || !SHA256.test(license.documentSha256 ?? '')) {
    throw new VisualAssetError('A pinned licence identifier, URL and document digest are required.', 'license_unverified');
  }
  const rights = Object.fromEntries(RIGHTS.map((name) => [name, input.rights?.[name] === true]));
  const labels = Array.isArray(input.labels)
    ? [...new Set(input.labels.map((item) => cleanText(item, 64).toLowerCase()).filter(Boolean))].slice(0, 64)
    : [];
  const annotations = {
    caption: cleanText(input.annotations?.caption, 2000),
    objects: Array.isArray(input.annotations?.objects) ? input.annotations.objects.map((x) => cleanText(x, 96)).filter(Boolean).slice(0, 100) : [],
    scene: cleanText(input.annotations?.scene, 256),
    style: cleanText(input.annotations?.style, 128),
    camera: cleanText(input.annotations?.camera, 128),
    lighting: cleanText(input.annotations?.lighting, 128),
    motion: cleanText(input.annotations?.motion, 256),
    temporalNotes: cleanText(input.annotations?.temporalNotes, 1000),
  };
  const body = {
    schema: KVAI_SCHEMA,
    assetId: cleanText(input.assetId, 128) || sha256(input.sourceId + ':' + input.assetSha256).slice(0, 32),
    modality,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    sourceUrl: input.sourceUrl,
    sourceRevision: cleanText(input.sourceRevision, 256),
    acquiredAt: input.acquiredAt,
    assetSha256: input.assetSha256.toLowerCase(),
    byteLength: Number.isSafeInteger(input.byteLength) && input.byteLength > 0 ? input.byteLength : null,
    mimeType: modality === 'image'
      ? (['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(input.mimeType) ? input.mimeType : null)
      : (['video/mp4', 'video/webm', 'video/quicktime'].includes(input.mimeType) ? input.mimeType : null),
    dimensions: {
      width: Number.isSafeInteger(input.dimensions?.width) ? input.dimensions.width : null,
      height: Number.isSafeInteger(input.dimensions?.height) ? input.dimensions.height : null,
      durationMs: modality === 'video' && Number.isFinite(input.dimensions?.durationMs) ? input.dimensions.durationMs : null,
      frameRate: modality === 'video' && Number.isFinite(input.dimensions?.frameRate) ? input.dimensions.frameRate : null,
    },
    license: {
      id: cleanText(license.id, 128),
      url: license.url,
      documentSha256: license.documentSha256.toLowerCase(),
      reviewStatus: license.reviewStatus === 'approved' ? 'approved' : 'pending',
      reviewer: cleanText(license.reviewer, 128),
      reviewedAt: validDate(license.reviewedAt) ? license.reviewedAt : null,
    },
    rights,
    consent: {
      status: input.consent?.status === 'granted' ? 'granted' : 'not_applicable_or_unverified',
      evidenceRef: cleanText(input.consent?.evidenceRef, 256),
    },
    annotations,
    labels,
    split: KVAI_SPLITS.includes(input.split) ? input.split : null,
    duplicateOf: SHA256.test(input.duplicateOf ?? '') ? input.duplicateOf.toLowerCase() : null,
    contentSafetyReview: input.contentSafetyReview === 'passed' ? 'passed' : 'pending',
  };
  return Object.freeze({ ...body, sourceRecordSha256: canonicalVisualDigest(body) });
}

export function assessVisualAsset(asset) {
  const blockers = [];
  if (!isRecord(asset) || asset.schema !== KVAI_SCHEMA) return { status: 'blocked', eligible: false, blockers: ['invalid asset record'] };
  if (!asset.mimeType) blockers.push('media container/type was not validated');
  if (!asset.byteLength) blockers.push('staged byte length is missing');
  if (asset.dimensions.width === null || asset.dimensions.height === null) blockers.push('media dimensions were not inspected');
  if (asset.license.reviewStatus !== 'approved' || !asset.license.reviewer || !asset.license.reviewedAt) blockers.push('licence review is not approved and attributable');
  for (const right of RIGHTS) if (asset.rights[right] !== true) blockers.push('rights review missing: ' + right);
  if (asset.consent.status !== 'granted' && asset.sourceType === 'user_contributed') blockers.push('explicit contributor consent is missing');
  if (asset.contentSafetyReview !== 'passed') blockers.push('content safety review is pending');
  if (asset.duplicateOf) blockers.push('duplicate must be excluded from this dataset version');
  if (!asset.annotations.caption) blockers.push('caption annotation is missing');
  if (asset.modality === 'video' && !asset.annotations.temporalNotes && !asset.annotations.motion) blockers.push('video temporal/motion annotation is missing');
  return { status: blockers.length ? 'blocked' : 'eligible_for_manifest_review', eligible: blockers.length === 0, blockers };
}

export function buildVisualDatasetManifest({ datasetId, version, createdAt, assets, reviews, splits } = {}) {
  const blockers = [];
  if (!ID.test(datasetId ?? '')) blockers.push('datasetId is invalid');
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) blockers.push('version must be semver x.y.z');
  if (!validDate(createdAt)) blockers.push('createdAt must be YYYY-MM-DD');
  if (!Array.isArray(assets) || assets.length === 0 || assets.length > 100000) blockers.push('dataset must contain 1..100000 candidate records');
  const list = Array.isArray(assets) ? assets : [];
  const ids = list.map((asset) => asset?.assetId);
  if (new Set(ids).size !== ids.length) blockers.push('asset identifiers are not unique');
  const eligibility = list.map(assessVisualAsset);
  if (eligibility.some((result) => !result.eligible)) blockers.push('one or more assets are not eligible');
  if (!isRecord(reviews) || reviews.privacy !== 'passed' || reviews.contamination !== 'passed' || reviews.duplicateAudit !== 'passed') {
    blockers.push('privacy, contamination and duplicate audits must all pass');
  }
  const normalisedSplits = {};
  for (const name of KVAI_SPLITS) {
    const values = Array.isArray(splits?.[name]) ? splits[name] : [];
    if (!values.length) blockers.push('split must be non-empty: ' + name);
    if (new Set(values).size !== values.length) blockers.push('duplicate IDs in split: ' + name);
    normalisedSplits[name] = values;
  }
  const all = KVAI_SPLITS.flatMap((name) => normalisedSplits[name]);
  if (new Set(all).size !== all.length) blockers.push('train/validation/held-out/out-of-domain splits overlap');
  if (all.length !== ids.length || all.some((id) => !ids.includes(id))) blockers.push('split assignments must cover every asset exactly once');
  const modalities = [...new Set(list.map((asset) => asset?.modality))].sort();
  if (modalities.some((m) => !KVAI_MODALITIES.includes(m))) blockers.push('unknown modality in manifest');
  const body = {
    schema: KVAI_MANIFEST_SCHEMA,
    datasetId,
    version,
    createdAt,
    modalities,
    assetCount: list.length,
    assets: list.map((asset) => ({
      assetId: asset.assetId,
      modality: asset.modality,
      assetSha256: asset.assetSha256,
      sourceRecordSha256: asset.sourceRecordSha256,
      split: asset.split,
      licenseId: asset.license?.id,
      licenseDocumentSha256: asset.license?.documentSha256,
      annotationsSha256: canonicalVisualDigest(asset.annotations ?? {}),
    })),
    splits: normalisedSplits,
    reviewStatus: { privacy: reviews?.privacy ?? 'pending', contamination: reviews?.contamination ?? 'pending', duplicateAudit: reviews?.duplicateAudit ?? 'pending' },
    blockers,
  };
  const manifestSha256 = canonicalVisualDigest(body);
  const status = blockers.length ? 'blocked' : 'proposed_not_training_ready';
  return { ...body, status, trainingReady: false, manifestSha256 };
}

/** Explicitly re-check that held-out material is disjoint and all assets in a training split are eligible. */
export function verifyVisualTrainingAdmission(manifest, assetsById, evaluation) {
  const blockers = [];
  if (!isRecord(manifest) || manifest.schema !== KVAI_MANIFEST_SCHEMA || manifest.status !== 'proposed_not_training_ready') {
    blockers.push('a valid visual dataset proposal is required');
  }
  if (!manifest?.splits?.train?.length || !manifest?.splits?.heldOut?.length || !manifest?.splits?.outOfDomain?.length) {
    blockers.push('train, held-out and out-of-domain splits are required');
  }
  if (manifest?.manifestSha256 !== canonicalVisualDigest(Object.fromEntries(Object.entries(manifest ?? {}).filter(([key]) => !['manifestSha256', 'status', 'trainingReady'].includes(key))))) {
    blockers.push('manifest digest does not match its canonical body');
  }
  if (!isRecord(assetsById)) blockers.push('asset metadata map is required');
  else {
    for (const id of (manifest?.splits?.train ?? [])) {
      const verdict = assessVisualAsset(assetsById[id]);
      if (!verdict.eligible) blockers.push('training asset blocked: ' + id);
    }
    for (const split of ['validation', 'heldOut', 'outOfDomain']) {
      for (const id of (manifest?.splits?.[split] ?? [])) {
        const record = assetsById[id];
        if (!record || record.assetId !== id || record.sourceRecordSha256 !== canonicalVisualDigest(Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'sourceRecordSha256')))) {
          blockers.push(split + ' asset metadata is missing or has an invalid record digest: ' + id);
        }
      }
    }
  }
  if (evaluation?.status !== 'passed' || evaluation?.heldOutSeparated !== true || evaluation?.outOfDomainEvaluated !== true || evaluation?.contaminationReview !== 'passed') {
    blockers.push('independent held-out and out-of-domain evaluation has not passed');
  }
  return { admitted: blockers.length === 0, status: blockers.length ? 'blocked' : 'admitted_for_user_authorized_training', blockers };
}

export const KVAI_RIGHTS_CHECKLIST = RIGHTS;
