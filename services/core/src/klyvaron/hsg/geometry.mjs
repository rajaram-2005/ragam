// Hybrid Scene Generation — procedural geometry (Directive §2, Phase 2).
//
// The PROCEDURAL CONSTRUCTION stage of the HSG pipeline:
//
//   SCENE SPECIFICATION → WORLD REPRESENTATION → PROCEDURAL CONSTRUCTION
//
// Given a validated scene specification (from the Phase 1 scene schema and the
// Phase 2 semantic compiler), this module deterministically constructs the
// geometric primitives that make up each object: a sphere, box, cylinder, plane
// or terrain heightfield. No neural weights, no external geometry library, no
// randomness outside the scene seed — the same scene spec always yields the same
// geometry.
//
// The output is a structured geometry description (vertices + indices + a
// bounding box + a digest) that the Phase 3 materials/lighting/rendering stage
// will rasterize. Each object's transform is applied so the vertices are in
// world space. It is pure data, deterministic, and bounded.

import { createHash } from 'node:crypto'

/** The primitive geometry types this engine constructs. */
export const GEOMETRY_TYPES = Object.freeze(['sphere', 'box', 'cylinder', 'plane', 'terrain'])

/** Bounds on the sampled resolution, so a malformed or huge spec cannot blow up. */
const MAX_SEGMENTS = 64
const MAX_TERRAIN_GRID = 128

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function digest(parts) {
  return createHash('sha256').update(parts.join('|')).digest('hex')
}

/**
 * Build a UV sphere. Vertices are generated on latitude/longitude rings; the
 * triangulation follows the standard quad-fan pattern. Deterministic given the
 * segment counts.
 */
function buildSphere(segments, radius) {
  const seg = clamp(Math.floor(segments) || 24, 4, MAX_SEGMENTS)
  const r = Math.max(0.0001, Number(radius) || 1)
  const vertices = []
  const indices = []
  for (let lat = 0; lat <= seg; lat++) {
    const theta = (lat * Math.PI) / seg
    const sinT = Math.sin(theta)
    const cosT = Math.cos(theta)
    for (let lon = 0; lon <= seg; lon++) {
      const phi = (lon * 2 * Math.PI) / seg
      const sinP = Math.sin(phi)
      const cosP = Math.cos(phi)
      vertices.push(r * sinT * cosP, r * cosT, r * sinT * sinP)
    }
  }
  for (let lat = 0; lat < seg; lat++) {
    for (let lon = 0; lon < seg; lon++) {
      const a = lat * (seg + 1) + lon
      const b = a + seg + 1
      indices.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  return { type: 'sphere', vertices, indices, params: { segments: seg, radius: r } }
}

/** Build an axis-aligned box from a half-extent. */
function buildBox(halfExtent) {
  const [hx, hy, hz] = [Math.max(0.0001, Number(halfExtent?.x ?? halfExtent?.hx ?? 1)),
    Math.max(0.0001, Number(halfExtent?.y ?? halfExtent?.hy ?? 1)),
    Math.max(0.0001, Number(halfExtent?.z ?? halfExtent?.hz ?? 1))]
  const vertices = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ].flat()
  const indices = [
    0, 1, 2, 0, 2, 3, // front
    5, 4, 7, 5, 7, 6, // back
    4, 0, 3, 4, 3, 7, // left
    1, 5, 6, 1, 6, 2, // right
    3, 2, 6, 3, 6, 7, // top
    4, 5, 1, 4, 1, 0, // bottom
  ]
  return { type: 'box', vertices, indices, params: { halfExtent: [hx, hy, hz] } }
}

/** Build a cylinder (defaults to a unit-radius, unit-height tube). */
function buildCylinder(segments, radius, height) {
  const seg = clamp(Math.floor(segments) || 24, 4, MAX_SEGMENTS)
  const r = Math.max(0.0001, Number(radius) || 1)
  const h = Math.max(0.0001, Number(height) || 2)
  const vertices = []
  const indices = []
  const ring = (y, out) => {
    for (let i = 0; i <= seg; i++) {
      const a = (i * 2 * Math.PI) / seg
      out.push(r * Math.cos(a), y, r * Math.sin(a))
    }
  }
  const topStart = vertices.length / 3
  ring(h / 2, vertices)
  const bottomStart = vertices.length / 3
  ring(-h / 2, vertices)
  for (let i = 0; i < seg; i++) {
    indices.push(topStart + i, topStart + i + 1, bottomStart + i + 1)
    indices.push(topStart + i, bottomStart + i + 1, bottomStart + i)
  }
  // Caps
  const topCenter = vertices.length / 3
  vertices.push(0, h / 2, 0)
  const bottomCenter = vertices.length / 3
  vertices.push(0, -h / 2, 0)
  for (let i = 0; i < seg; i++) {
    indices.push(topStart + i, topStart + i + 1, topCenter)
    indices.push(bottomStart + i, bottomCenter, bottomStart + i + 1)
  }
  return { type: 'cylinder', vertices, indices, params: { segments: seg, radius: r, height: h } }
}

/** Build a flat plane (ground). */
function buildPlane(size) {
  const s = Math.max(0.0001, Number(size) || 10)
  const vertices = [-s, 0, -s, s, 0, -s, s, 0, s, -s, 0, s]
  const indices = [0, 2, 1, 0, 3, 2]
  return { type: 'plane', vertices, indices, params: { size: s } }
}

/**
 * Build a deterministic terrain heightfield from a seed. The height is a sum of
 * band-limited sine terms so it is smooth and reproducible; it is not a random
 * noise image, so the same seed always yields the same terrain.
 */
function buildTerrain(grid, size, seed, params = {}) {
  const g = clamp(Math.floor(grid) || 32, 4, MAX_TERRAIN_GRID)
  const s = Math.max(0.0001, Number(size) || 40)
  const amplitude = Math.max(0, Number(params.amplitude ?? 4))
  const octaves = clamp(Math.floor(params.octaves ?? 3), 1, 6)
  const vertices = []
  const indices = []
  for (let z = 0; z <= g; z++) {
    for (let x = 0; x <= g; x++) {
      const u = x / g
      const v = z / g
      let height = 0
      for (let o = 0; o < octaves; o++) {
        const f = 2 ** o
        const freq = f * 2
        height += (amplitude / f) * Math.sin(u * freq * Math.PI + seed) * Math.cos(v * freq * Math.PI + seed * 0.5)
      }
      vertices.push((u - 0.5) * s, height, (v - 0.5) * s)
    }
  }
  for (let z = 0; z < g; z++) {
    for (let x = 0; x < g; x++) {
      const a = z * (g + 1) + x
      const b = a + 1
      const c = a + g + 1
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  return { type: 'terrain', vertices, indices, params: { grid: g, size: s, amplitude, octaves, seed } }
}

/**
 * Construct the geometry for one object of a validated scene specification.
 * The geometry is built in local space; `buildWorldGeometry` applies the
 * object's transform to place it in world space.
 *
 * @param {object} object a scene object with a geometry descriptor
 * @param {object} [context] { seed } for terrain
 * @returns {object} a geometry description { type, vertices, indices, params, boundingBox, digest }
 */
export function buildGeometry(object, context = {}) {
  if (!object || !object.geometry) {
    throw new Error('an object with a geometry descriptor is required')
  }
  const type = object.geometry.type
  const params = object.geometry.params ?? {}
  if (!GEOMETRY_TYPES.includes(type)) {
    throw new Error('unknown geometry type ' + type)
  }
  let geometry
  switch (type) {
    case 'sphere':
      geometry = buildSphere(params.segments, params.radius)
      break
    case 'box':
      geometry = buildBox(params.halfExtent ?? params)
      break
    case 'cylinder':
      geometry = buildCylinder(params.segments, params.radius, params.height)
      break
    case 'plane':
      geometry = buildPlane(params.size)
      break
    case 'terrain':
      geometry = buildTerrain(params.grid, params.size, context.seed ?? 0, params)
      break
    default:
      throw new Error('unknown geometry type ' + type)
  }

  const boundingBox = computeBoundingBox(geometry.vertices)
  geometry.boundingBox = boundingBox
  geometry.digest = digest([
    geometry.type,
    geometry.vertices.map((v) => v.toFixed(4)).join(','),
    geometry.indices.join(','),
    JSON.stringify(geometry.params),
  ])
  return geometry
}

/** Compute an axis-aligned bounding box from a flat vertex list. */
export function computeBoundingBox(vertices) {
  if (!Array.isArray(vertices) || vertices.length === 0) {
    return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], size: [0, 0, 0] }
  }
  let min = [Infinity, Infinity, Infinity]
  let max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < vertices.length; i += 3) {
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], vertices[i + c])
      max[c] = Math.max(max[c], vertices[i + c])
    }
  }
  const center = min.map((v, i) => (v + max[i]) / 2)
  const size = min.map((v, i) => max[i] - v)
  return { min, max, center, size }
}

/**
 * Apply a scene transform (position, rotation in degrees, scale) to a flat
 * vertex list, producing world-space vertices. Rotation is applied as a YXZ
 * Euler sequence so objects can be oriented deterministically.
 */
export function applyTransform(vertices, transform) {
  const position = Array.isArray(transform.position) ? transform.position : [0, 0, 0]
  const rotation = Array.isArray(transform.rotation) ? transform.rotation : [0, 0, 0]
  const scale = Array.isArray(transform.scale) ? transform.scale : [1, 1, 1]
  const [rx, ry, rz] = rotation.map((d) => (d * Math.PI) / 180)

  const crx = Math.cos(rx)
  const srx = Math.sin(rx)
  const cry = Math.cos(ry)
  const sry = Math.sin(ry)
  const crz = Math.cos(rz)
  const srz = Math.sin(rz)

  const out = new Array(vertices.length)
  for (let i = 0; i < vertices.length; i += 3) {
    let x = vertices[i] * scale[0]
    let y = vertices[i + 1] * scale[1]
    let z = vertices[i + 2] * scale[2]
    // Rz
    const x1 = x * crz - y * srz
    const y1 = x * srz + y * crz
    const z1 = z
    // Rx
    const x2 = x1
    const y2 = y1 * crx - z1 * srx
    const z2 = y1 * srx + z1 * crx
    // Ry
    const x3 = x2 * cry + z2 * sry
    const y3 = y2
    const z3 = -x2 * sry + z2 * cry
    out[i] = x3 + position[0]
    out[i + 1] = y3 + position[1]
    out[i + 2] = z3 + position[2]
  }
  return out
}

/**
 * Construct the geometry for every object in a validated scene. Returns a
 * world representation: a list of geometry descriptions in scene-object order,
 * with each object's transform applied so vertices are in world space, plus a
 * whole-world bounding box and a content digest.
 *
 * @param {object} scene a validated scene document
 * @returns {object} the procedural world representation
 */
export function buildWorldGeometry(scene) {
  if (!scene || !Array.isArray(scene.objects)) {
    throw new Error('a scene with an objects array is required')
  }
  const seed = scene.world?.seed ?? 0
  const geometries = scene.objects
    .filter((object) => object.visible !== false)
    .map((object) => {
      const geometry = buildGeometry(object, { seed })
      const transform = object.transform
      const transformed = transform ? applyTransform(geometry.vertices, transform) : geometry.vertices
      return {
        id: object.id,
        kind: object.kind,
        geometry: { ...geometry, vertices: transformed },
      }
    })

  const allVertices = geometries.flatMap((g) => g.geometry.vertices)
  const worldBox = computeBoundingBox(allVertices)
  const worldDigest = digest(geometries.map((g) => g.id + ':' + g.geometry.digest))
  return {
    version: 1,
    seed,
    geometries,
    boundingBox: worldBox,
    digest: worldDigest,
  }
}
