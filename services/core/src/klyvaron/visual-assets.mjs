/**
 * KVAI metadata governance, incorporated from PR #64 after the Studio foundation.
 * No network, filesystem, byte inspection, training or checkpoint promotion.
 * A digest binds supplied metadata; it does not authenticate rights or evidence.
 */
import { createHash } from 'node:crypto'

export const KVAI_SCHEMA = 'klyvaron.visual-asset.v1'
export const KVAI_MANIFEST_SCHEMA = 'klyvaron.visual-dataset-manifest.v1'
export const KVAI_MODALITIES = Object.freeze(['image', 'video'])
export const KVAI_SPLITS = Object.freeze(['train', 'validation', 'heldOut', 'outOfDomain'])
export const KVAI_MAX_ASSETS = 10_000
export const KVAI_RIGHTS_CHECKLIST = Object.freeze(['training', 'commercialUse', 'derivativeWeights', 'redistribution', 'attributionSatisfied', 'privacyReviewed', 'consentVerified'])
const SHA256 = /^[a-f0-9]{64}$/
const ID = /^[a-z0-9][a-z0-9._:-]{1,127}$/i
const SOURCE_TYPES = new Set(['first_party', 'public_domain', 'licensed_dataset', 'synthetic', 'user_contributed'])
const MIME = { image: ['image/jpeg', 'image/png', 'image/webp', 'image/avif'], video: ['video/mp4', 'video/webm', 'video/quicktime'] }
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export class VisualAssetError extends Error {
  constructor(message, code = 'visual_asset_invalid') { super(message); this.name = 'VisualAssetError'; this.code = code }
}
const record = value => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
const fail = message => { throw new VisualAssetError(message) }
const digest = value => createHash('sha256').update(value).digest('hex')
function freeze(value) { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value) }; return value }

/** Bounded, accessor-free JSON canonicalization. Reject ambiguity instead of hashing a lossy conversion. */
export function canonicalVisualDigest(value) {
  const seen = new Set(); let nodes = 0, chars = 0
  const canonical = (item, depth = 0) => {
    if (++nodes > 250_000 || depth > 24) fail('Metadata exceeds canonical JSON depth/node limits.')
    if (item === null || typeof item === 'boolean') return item
    if (typeof item === 'string') { chars += item.length; if (chars > 16 * 1024 * 1024) fail('Metadata text exceeds the canonical JSON limit.'); return item }
    if (typeof item === 'number' && Number.isFinite(item)) return item
    if ((!record(item) && !Array.isArray(item)) || seen.has(item)) fail('Metadata must be acyclic plain JSON.')
    if (Object.getOwnPropertySymbols(item).length) fail('Metadata cannot contain symbol keys.')
    seen.add(item)
    const descriptors = Object.getOwnPropertyDescriptors(item)
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (Array.isArray(item) && key === 'length') continue
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail('Metadata cannot contain accessors or hidden fields.')
    }
    let result
    if (Array.isArray(item)) {
      if (Object.keys(item).length !== item.length) fail('Metadata arrays cannot contain holes or extra properties.')
      result = item.map(child => canonical(child, depth + 1))
    } else result = Object.fromEntries(Object.keys(item).sort().map(key => [key, canonical(descriptors[key].value, depth + 1)]))
    seen.delete(item)
    return result
  }
  return digest(JSON.stringify(canonical(value)))
}
function text(value, max = 2000) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail('Invalid or oversized metadata text.')
  return value.trim()
}
function https(value) {
  if (typeof value !== 'string' || value.length > 2048 || value !== value.trim()) return false
  try { const url = new URL(value); return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password && !url.hash } catch { return false }
}
function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}
function hash(value) { return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value) }
function positive(value, max, integer = true) { return Number.isFinite(value) && value > 0 && value <= max && (!integer || Number.isSafeInteger(value)) }
function optionalMeasure(value, max, integer = true) { if (value == null) return null; if (!positive(value, max, integer)) fail('Media measurements must be positive and within bounded limits.'); return value }
function list(value, max, itemMax) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > max) fail('Invalid or oversized metadata list.')
  return value.map(item => text(item, itemMax)).filter(Boolean)
}

/** Pending reviews are valid candidates, never eligible records. No licence is inferred from its ID. */
export function proposeVisualAsset(input = {}) {
  canonicalVisualDigest(input) // reject getters/cycles before accessing caller fields
  if (!record(input)) fail('Supply a plain candidate metadata record.')
  if (!KVAI_MODALITIES.includes(input.modality)) fail('Modality must be image or video.')
  if (!SOURCE_TYPES.has(input.sourceType)) fail('Unsupported source type.')
  if (!https(input.sourceUrl) || !ID.test(input.sourceId ?? '') || typeof input.sourceId !== 'string') fail('A stable source identifier and canonical HTTPS source URL are required.')
  if (!text(input.sourceRevision, 256)) fail('A pinned source revision is required.')
  if (!hash(input.assetSha256)) fail('A SHA-256 digest of the staged media is required.')
  if (!date(input.acquiredAt)) fail('Acquisition date must use YYYY-MM-DD.')
  const license = input.license ?? {}, dimensions = input.dimensions ?? {}, consent = input.consent ?? {}
  if (!record(license) || !text(license.id, 128) || !https(license.url) || !hash(license.documentSha256)) throw new VisualAssetError('A pinned licence identifier, HTTPS URL and document digest are required.', 'license_unverified')
  if (!record(dimensions) || !record(consent) || input.rights !== undefined && !record(input.rights) || input.annotations !== undefined && !record(input.annotations)) fail('Nested metadata must be plain records.')
  if (input.sourceType === 'user_contributed' && (consent.status !== 'granted' || !text(consent.evidenceRef, 256))) throw new VisualAssetError('User-contributed media requires explicit consent and an evidence reference.', 'consent_required')
  if (input.assetId !== undefined && (typeof input.assetId !== 'string' || !ID.test(input.assetId))) fail('Asset identifier is invalid.')
  if (input.duplicateOf != null && !hash(input.duplicateOf)) fail('Duplicate reference must be a SHA-256 digest.')
  if (input.split != null && !KVAI_SPLITS.includes(input.split)) fail('Unknown dataset split.')
  if (input.mimeType != null && !MIME[input.modality].includes(input.mimeType)) fail('Unsupported media MIME type.')
  const annotations = input.annotations ?? {}
  const body = {
    schema: KVAI_SCHEMA,
    assetId: input.assetId ?? digest(`${input.sourceId}:${input.assetSha256.toLowerCase()}`).slice(0, 32),
    modality: input.modality, sourceType: input.sourceType, sourceId: input.sourceId,
    sourceUrl: input.sourceUrl, sourceRevision: text(input.sourceRevision, 256), acquiredAt: input.acquiredAt,
    assetSha256: input.assetSha256.toLowerCase(), byteLength: optionalMeasure(input.byteLength, Number.MAX_SAFE_INTEGER), mimeType: input.mimeType ?? null,
    dimensions: {
      width: optionalMeasure(dimensions.width, 65535), height: optionalMeasure(dimensions.height, 65535),
      durationMs: input.modality === 'video' ? optionalMeasure(dimensions.durationMs, 86_400_000, false) : null,
      frameRate: input.modality === 'video' ? optionalMeasure(dimensions.frameRate, 240, false) : null,
    },
    license: { id: text(license.id, 128), url: license.url, documentSha256: license.documentSha256.toLowerCase(), reviewStatus: license.reviewStatus === 'approved' ? 'approved' : 'pending', reviewer: text(license.reviewer, 128), reviewedAt: date(license.reviewedAt) ? license.reviewedAt : null },
    rights: Object.fromEntries(KVAI_RIGHTS_CHECKLIST.map(name => [name, input.rights?.[name] === true])),
    consent: { status: consent.status === 'granted' ? 'granted' : 'not_applicable_or_unverified', evidenceRef: text(consent.evidenceRef, 256) },
    annotations: { caption: text(annotations.caption), objects: list(annotations.objects, 100, 96), scene: text(annotations.scene, 256), style: text(annotations.style, 128), camera: text(annotations.camera, 128), lighting: text(annotations.lighting, 128), motion: text(annotations.motion, 256), temporalNotes: text(annotations.temporalNotes, 1000) },
    labels: [...new Set(list(input.labels, 64, 64).map(item => item.toLowerCase()))].sort(),
    split: input.split ?? null, duplicateOf: input.duplicateOf?.toLowerCase() ?? null,
    contentSafetyReview: input.contentSafetyReview === 'passed' ? 'passed' : 'pending',
  }
  return freeze({ ...body, sourceRecordSha256: canonicalVisualDigest(body) })
}

export function assessVisualAsset(asset) {
  const blockers = []
  try {
    if (!record(asset) || asset.schema !== KVAI_SCHEMA) fail('Invalid asset record schema.')
    const normalized = proposeVisualAsset(asset)
    if (!SHA256.test(asset.sourceRecordSha256 ?? '') || canonicalVisualDigest(asset) !== canonicalVisualDigest(normalized)) blockers.push('asset metadata or source record digest does not match its canonical record')
    if (!asset.mimeType || !asset.byteLength) blockers.push('media MIME/byte-length metadata is missing; bytes have not been verified')
    if (!asset.dimensions.width || !asset.dimensions.height) blockers.push('media dimensions are missing')
    if (asset.modality === 'video' && (!asset.dimensions.durationMs || !asset.dimensions.frameRate)) blockers.push('video duration and frame rate are required')
    if (asset.license.reviewStatus !== 'approved' || !asset.license.reviewer || !asset.license.reviewedAt) blockers.push('licence review is not approved and attributable')
    for (const name of KVAI_RIGHTS_CHECKLIST) if (asset.rights[name] !== true) blockers.push(`rights review missing: ${name}`)
    if (asset.contentSafetyReview !== 'passed') blockers.push('content safety review is pending')
    if (asset.duplicateOf) blockers.push('duplicate must be excluded from this dataset version')
    if (!asset.annotations.caption) blockers.push('caption annotation is missing')
    if (!KVAI_SPLITS.includes(asset.split)) blockers.push('split assignment is missing')
    if (asset.modality === 'video' && !asset.annotations.temporalNotes && !asset.annotations.motion) blockers.push('video temporal/motion annotation is missing')
  } catch (error) { blockers.push(error instanceof VisualAssetError ? error.message : 'Malformed asset metadata.') }
  return { status: blockers.length ? 'blocked' : 'eligible_for_manifest_review', eligible: blockers.length === 0, blockers }
}

export function buildVisualDatasetManifest(input = {}) {
  canonicalVisualDigest(input)
  if (!record(input)) fail('Supply a plain manifest input.')
  const { datasetId, version, createdAt, assets, reviews, splits } = input
  if (Array.isArray(assets) && assets.length > KVAI_MAX_ASSETS) fail(`Dataset is limited to ${KVAI_MAX_ASSETS} records.`)
  const blockers = [], entries = Array.isArray(assets) ? assets : []
  if (typeof datasetId !== 'string' || !ID.test(datasetId)) blockers.push('datasetId is invalid')
  if (typeof version !== 'string' || !SEMVER.test(version)) blockers.push('version must be semver x.y.z')
  if (!date(createdAt)) blockers.push('createdAt must be YYYY-MM-DD')
  if (!entries.length) blockers.push('dataset must contain candidate records')
  const ids = new Set(), hashes = new Set(), splitOf = new Map(), normalizedSplits = {}
  for (const name of KVAI_SPLITS) {
    const values = Array.isArray(splits?.[name]) ? [...splits[name]] : []
    if (values.length > KVAI_MAX_ASSETS) fail('Split exceeds the asset limit.')
    if (!values.length) blockers.push(`split must be non-empty: ${name}`)
    for (const id of values) {
      if (typeof id !== 'string' || !ID.test(id)) { blockers.push(`invalid asset ID in split: ${name}`); continue }
      if (splitOf.has(id)) blockers.push('duplicate IDs or train/validation/held-out/out-of-domain splits overlap')
      splitOf.set(id, name)
    }
    normalizedSplits[name] = values.filter(id => typeof id === 'string' && ID.test(id)).sort()
  }
  for (const asset of entries) {
    if (!assessVisualAsset(asset).eligible) blockers.push('one or more assets are not eligible')
    if (!record(asset)) continue
    if (ids.has(asset.assetId)) blockers.push('asset identifiers are not unique')
    if (hashes.has(asset.assetSha256)) blockers.push('duplicate media SHA-256 across dataset records/splits')
    ids.add(asset.assetId); hashes.add(asset.assetSha256)
    if (splitOf.get(asset.assetId) !== asset.split) blockers.push('record split disagrees with manifest split assignment')
  }
  if (splitOf.size !== entries.length || [...splitOf.keys()].some(id => !ids.has(id))) blockers.push('split assignments must cover every asset exactly once')
  for (const name of ['privacy', 'contamination', 'duplicateAudit']) if (reviews?.[name] !== 'passed') blockers.push(`${name} audit must pass`)
  const scalar = value => typeof value === 'string' ? value : null
  const projected = entries.map(asset => ({
    assetId: scalar(asset?.assetId), modality: scalar(asset?.modality), assetSha256: scalar(asset?.assetSha256),
    sourceRecordSha256: scalar(asset?.sourceRecordSha256), split: scalar(asset?.split),
    licenseId: scalar(asset?.license?.id), licenseDocumentSha256: scalar(asset?.license?.documentSha256),
    annotationsSha256: canonicalVisualDigest(asset?.annotations ?? {}),
  })).sort((a, b) => String(a.assetId) < String(b.assetId) ? -1 : String(a.assetId) > String(b.assetId) ? 1 : 0)
  const uniqueBlockers = [...new Set(blockers)]
  const body = {
    schema: KVAI_MANIFEST_SCHEMA, datasetId: datasetId ?? null, version: version ?? null, createdAt: createdAt ?? null,
    modalities: [...new Set(entries.map(asset => asset?.modality).filter(value => KVAI_MODALITIES.includes(value)))].sort(),
    assetCount: entries.length, assets: projected, splits: normalizedSplits,
    reviewStatus: Object.fromEntries(['privacy', 'contamination', 'duplicateAudit'].map(name => [name, reviews?.[name] === 'passed' ? 'passed' : 'pending'])),
    blockers: uniqueBlockers, status: uniqueBlockers.length ? 'blocked' : 'proposed_not_training_ready', trainingReady: false,
  }
  return freeze({ ...body, manifestSha256: canonicalVisualDigest(body) })
}

/** Rebuild every semantic check and bind every split's records to the exact proposal.
 * Caller-supplied evaluation assertions are NOT authenticated evidence. This pure
 * module cannot inspect bytes, authorize a worker or qualify hardware: admission
 * remains false even after metadata checks pass. There is no training API here.
 */
export function verifyVisualTrainingAdmission(manifest, assetsById, evaluation) {
  const metadataBlockers = []
  try {
    canonicalVisualDigest({ manifest: manifest ?? null, assetsById: assetsById ?? null, evaluation: evaluation ?? null })
    if (!record(manifest) || manifest.schema !== KVAI_MANIFEST_SCHEMA || manifest.status !== 'proposed_not_training_ready' || manifest.trainingReady !== false) fail('A valid non-training-ready visual proposal is required.')
    if (!record(assetsById) || !Array.isArray(manifest.assets) || manifest.assets.length > KVAI_MAX_ASSETS) fail('A bounded asset metadata map and proposal are required.')
    const records = manifest.assets.map(entry => {
      const asset = Object.hasOwn(assetsById, entry?.assetId) ? assetsById[entry.assetId] : null
      if (!record(asset) || asset.assetId !== entry?.assetId) fail('Asset metadata identity is missing or mismatched.')
      return asset
    })
    if (Object.keys(assetsById).length !== records.length) metadataBlockers.push('asset map must contain exactly the proposal records')
    const rebuilt = buildVisualDatasetManifest({ datasetId: manifest.datasetId, version: manifest.version, createdAt: manifest.createdAt, assets: records, reviews: manifest.reviewStatus, splits: manifest.splits })
    if (rebuilt.status !== 'proposed_not_training_ready' || canonicalVisualDigest(manifest) !== canonicalVisualDigest(rebuilt)) metadataBlockers.push('proposal integrity, eligibility, split semantics or record bindings failed')
    if (!record(evaluation) || evaluation.status !== 'passed' || evaluation.manifestSha256 !== manifest.manifestSha256 || evaluation.heldOutSeparated !== true || evaluation.outOfDomainEvaluated !== true || evaluation.contaminationReview !== 'passed' || !text(evaluation.evidenceRef, 256)) metadataBlockers.push('manifest-bound held-out/out-of-domain evaluation metadata is required')
  } catch (error) { metadataBlockers.push(error instanceof VisualAssetError ? error.message : 'Malformed governance input.') }
  const trainingBlockers = ['byte verification and evaluation authenticity are not established by this metadata module', 'user-authorized visual worker, architecture/hardware qualification and promotion integration are not implemented']
  return freeze({ admitted: false, trainingReady: false, metadataEligible: metadataBlockers.length === 0, status: metadataBlockers.length ? 'blocked' : 'metadata_verified_training_blocked', evidenceState: 'caller_asserted_not_authenticated', metadataBlockers, blockers: [...metadataBlockers, ...trainingBlockers] })
}
