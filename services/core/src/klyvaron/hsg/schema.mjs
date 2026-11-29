// Hybrid Scene Generation — scene schema (Directive §3.2, Phase 1).
//
// The versioned, serializable world representation shared by the Klyvaron
// Image and Video engines. A scene document describes a world, its
// environment, objects (with geometry, material, transform, physics and
// animation), lighting, camera, timeline and render settings.
//
// This is pure data with validation — no rendering, no weights, no provider.
// It is deterministic and fail-closed: a malformed scene is refused with the
// offending field named, and a scene is always serializable to plain JSON.

export const SCENE_SCHEMA_VERSION = 1

export class SceneSchemaError extends Error {
  constructor(message, { code = 'scene_schema_error', status = 400, field = null } = {}) {
    super(message)
    this.name = 'SceneSchemaError'
    this.code = code
    this.status = status
    this.field = field
  }
}

const clampNumber = (value, min, max) => {
  const n = Number(value)
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}

/** Object kinds the schema knows how to describe. */
export const OBJECT_KINDS = Object.freeze(['primitive', 'mesh', 'terrain', 'structure', 'vegetation', 'light', 'camera'])

const TRANSFORM_LIMITS = { MIN: -1e6, MAX: 1e6, ROT_MIN: -360, ROT_MAX: 360 }

function component(transform, arrayKey, axisKeys, fallback, [min, max]) {
  // Accept either the input form (x/y/z) or the normalized array form
  // (position/rotation/scale) so a serialized scene re-validates identically.
  const fromArray = Array.isArray(transform[arrayKey]) ? transform[arrayKey] : null
  const raw = fromArray ? fromArray : axisKeys.map((key) => transform[key])
  return raw.map((value, i) => clampNumber(value ?? fallback[i], min, max))
}

function normaliseTransform(transform, field) {
  if (!transform || typeof transform !== 'object') {
    throw new SceneSchemaError(`${field} must be an object`, { field })
  }
  const position = component(transform, 'position', ['x', 'y', 'z'], [0, 0, 0], [TRANSFORM_LIMITS.MIN, TRANSFORM_LIMITS.MAX])
  const rotation = component(transform, 'rotation', ['rx', 'ry', 'rz'], [0, 0, 0], [TRANSFORM_LIMITS.ROT_MIN, TRANSFORM_LIMITS.ROT_MAX])
  const scale = component(transform, 'scale', ['sx', 'sy', 'sz'], [1, 1, 1], [0.0001, 1e4])
  if (position.some((v) => v === null) || rotation.some((v) => v === null) || scale.some((v) => v === null)) {
    throw new SceneSchemaError(`${field} has a non-finite component`, { field })
  }
  return Object.freeze({ position: Object.freeze(position), rotation: Object.freeze(rotation), scale: Object.freeze(scale) })
}

function normaliseObject(object, index) {
  const field = `objects[${index}]`
  if (!object || typeof object !== 'object') {
    throw new SceneSchemaError(`${field} must be an object`, { field })
  }
  const id = typeof object.id === 'string' && object.id.trim() ? object.id.trim() : `obj-${index}`
  const kind = OBJECT_KINDS.includes(object.kind) ? object.kind : null
  if (!kind) {
    throw new SceneSchemaError(`${field}.kind must be one of ${OBJECT_KINDS.join(', ')}`, { field: `${field}.kind` })
  }
  const geometry = object.geometry && typeof object.geometry === 'object'
    ? { type: typeof object.geometry.type === 'string' ? object.geometry.type : 'primitive', params: object.geometry.params ?? {} }
    : { type: 'primitive', params: {} }
  const material = object.material && typeof object.material === 'object' ? { ...object.material } : {}
  const physics = object.physics && typeof object.physics === 'object' ? { ...object.physics } : null
  const animation = object.animation && typeof object.animation === 'object' ? { ...object.animation } : null
  return Object.freeze({
    id,
    kind,
    name: typeof object.name === 'string' ? object.name.slice(0, 200) : '',
    geometry,
    material,
    transform: normaliseTransform(object.transform ?? {}, `${field}.transform`),
    physics,
    animation,
    visible: object.visible !== false,
  })
}

/**
 * Validate and normalise a scene document. Fail-closed: any invalid field
 * throws with the field path named, so a caller never renders a partial scene.
 *
 * @param {object} input raw scene document
 * @returns {object} the frozen, normalised scene
 */
export function validateScene(input = {}) {
  if (!input || typeof input !== 'object') {
    throw new SceneSchemaError('a scene document is required', { field: 'scene' })
  }
  const version = input.version ?? SCENE_SCHEMA_VERSION
  if (version !== SCENE_SCHEMA_VERSION) {
    throw new SceneSchemaError(`unsupported scene schema version '${version}'`, { code: 'unsupported_schema', field: 'version' })
  }

  const world = input.world && typeof input.world === 'object' ? {
    name: typeof input.world.name === 'string' ? input.world.name.slice(0, 200) : 'untitled',
    seed: clampNumber(input.world.seed ?? 0, 0, 2 ** 31 - 1),
    ...(input.world.environment ? { environment: { ...input.world.environment } } : {}),
  } : { name: 'untitled', seed: 0 }
  if (world.seed === null) throw new SceneSchemaError('world.seed must be a non-negative integer', { field: 'world.seed' })

  const objects = Array.isArray(input.objects) ? input.objects : null
  if (!objects) throw new SceneSchemaError('a scene needs an objects array', { field: 'objects' })
  if (objects.length > 1024) throw new SceneSchemaError('a scene supports at most 1024 objects', { field: 'objects' })
  const normalisedObjects = objects.map(normaliseObject)
  const ids = new Set(normalisedObjects.map((o) => o.id))
  if (ids.size !== normalisedObjects.length) throw new SceneSchemaError('object ids must be unique', { field: 'objects' })

  const lighting = input.lighting && typeof input.lighting === 'object' ? { ...input.lighting } : {}
  const camera = input.camera && typeof input.camera === 'object'
    ? { ...input.camera, transform: normaliseTransform(input.camera.transform ?? {}, 'camera.transform') }
    : null

  const timeline = input.timeline && typeof input.timeline === 'object' ? { ...input.timeline } : { durationMs: 0, tracks: [] }
  const render = input.render && typeof input.render === 'object' ? { ...input.render } : {}

  return Object.freeze({
    version: SCENE_SCHEMA_VERSION,
    world,
    objects: Object.freeze(normalisedObjects),
    lighting,
    camera,
    timeline,
    render,
  })
}

/**
 * Serialize a scene to a plain JSON string. The scene is already normalised,
 * so serialization never throws on a valid scene.
 */
export function serializeScene(scene) {
  return JSON.stringify(scene, null, 2)
}

/**
 * Deserialize and validate a scene string. Round-trips through
 * `serializeScene` → `parseScene` unchanged for a valid scene.
 */
export function parseScene(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch (error) {
    throw new SceneSchemaError(`scene is not valid JSON: ${error.message}`, { code: 'invalid_json' })
  }
  return validateScene(data)
}

/**
 * Migration registry. Version 1 is the current schema; `migrate` applies each
 * registered step in order so older documents can be brought up to the current
 * version. Adding a step for a future version is the only change needed.
 */
const MIGRATIONS = new Map([[1, (scene) => scene]])

/**
 * Migrate a scene document to the current schema version, validating after.
 * Fail-closed: an unsupported version or an invalid result is refused.
 */
export function migrateScene(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input
  let version = data?.version ?? SCENE_SCHEMA_VERSION
  let scene = data
  while (version < SCENE_SCHEMA_VERSION) {
    const step = MIGRATIONS.get(version)
    if (!step) throw new SceneSchemaError(`no migration from scene version ${version}`, { code: 'unsupported_schema', field: 'version' })
    scene = step(scene)
    version = (scene.version ?? version) + 1
  }
  if (version > SCENE_SCHEMA_VERSION) {
    throw new SceneSchemaError(`scene version ${version} is newer than this build supports`, { code: 'unsupported_schema', field: 'version' })
  }
  return validateScene(scene)
}
