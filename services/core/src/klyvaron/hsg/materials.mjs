// Hybrid Scene Generation — materials (Directive §3, Phase 3).
//
// The material model applied to procedural geometry during rendering. A
// material describes how a surface interacts with light: a base colour, a
// roughness, a metalness, an emissive term and a shading model. This is pure
// data — no weights, no neural appearance model, no external texture library.
//
// Materials are deterministic and bounded: a malformed material is refused, and
// every parameter is clamped to a sane physical range so a scene cannot ask for
// an impossible surface.

export const MATERIAL_SHADING_MODELS = Object.freeze(['lambert', 'phong'])

/** Clamp a number to [min, max], returning the fallback if not finite. */
function clamp(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** Parse a hex colour ('#rrggbb' or '#rgb') to [r, g, b] in [0, 1]. */
export function parseColor(input, fallback = [0.5, 0.5, 0.5]) {
  if (typeof input !== 'string') return fallback.slice()
  const hex = input.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    const r = parseInt(hex[0] + hex[0], 16) / 255
    const g = parseInt(hex[1] + hex[1], 16) / 255
    const b = parseInt(hex[2] + hex[2], 16) / 255
    return [r, g, b]
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return [
      parseInt(hex.slice(0, 2), 16) / 255,
      parseInt(hex.slice(2, 4), 16) / 255,
      parseInt(hex.slice(4, 6), 16) / 255,
    ]
  }
  return fallback.slice()
}

/**
 * Normalise a raw material descriptor into a validated, frozen material.
 *
 * @param {object} material a raw material descriptor
 * @returns {object} the validated material
 */
export function normalizeMaterial(material = {}) {
  if (!material || typeof material !== 'object') {
    return defaultMaterial()
  }
  const shading = MATERIAL_SHADING_MODELS.includes(material.shading) ? material.shading : 'lambert'
  return Object.freeze({
    shading,
    color: Object.freeze(parseColor(material.color, [0.5, 0.5, 0.5])),
    roughness: clamp(material.roughness, 0, 1, 0.7),
    metalness: clamp(material.metalness, 0, 1, 0.0),
    emissive: clamp(material.emissive, 0, 1, 0.0),
    emissiveColor: Object.freeze(parseColor(material.emissiveColor ?? material.color, [0, 0, 0])),
    opacity: clamp(material.opacity, 0, 1, 1.0),
  })
}

/** The default material: a matte, mid-grey, non-emissive surface. */
export function defaultMaterial() {
  return Object.freeze({
    shading: 'lambert',
    color: Object.freeze([0.5, 0.5, 0.5]),
    roughness: 0.7,
    metalness: 0.0,
    emissive: 0.0,
    emissiveColor: Object.freeze([0, 0, 0]),
    opacity: 1.0,
  })
}

/**
 * Combine a material with a light contribution to produce a shaded colour.
 *
 * Uses a Lambert diffuse model with a simple ambient term and an emissive
 * contribution. This is a deliberately small, deterministic shading model — not
 * a neural appearance model — and it is the whole of the image engine's shading
 * at the Lite tier. The Pro/Max tiers add more terms in Phase 4; the model here
 * is the shared foundation they build on.
 *
 * @param {object} material a normalised material
 * @param {object} light { color: [r,g,b], intensity, ambient, direction: [x,y,z] }
 * @param {object} surface { normal: [x,y,z], view: [x,y,z] }
 * @returns {[number, number, number]} the shaded colour in [0, 1]
 */
export function shade(material, light, surface) {
  const normal = normalizeVec(surface.normal)
  const view = normalizeVec(surface.view ?? [0, 0, 1])
  const direction = normalizeVec(light.direction ?? [0, -1, 0])

  // Diffuse: max(dot(normal, -lightDir), 0).
  const ndotl = Math.max(0, -dot(normal, direction))
  const diffuse = ndotl * light.intensity

  // Ambient term.
  const ambient = light.ambient ?? 0.2

  // Specular (Phong) term, only for the phong shading model and glossy surfaces.
  let specular = [0, 0, 0]
  if (material.shading === 'phong' && material.roughness < 0.5) {
    const reflect = [2 * dot(normal, direction) * normal[0] - direction[0],
      2 * dot(normal, direction) * normal[1] - direction[1],
      2 * dot(normal, direction) * normal[2] - direction[2]]
    const rdotv = Math.max(0, dot(reflect, view))
    const shininess = 32 * (1 - material.roughness)
    const spec = Math.pow(rdotv, shininess) * light.intensity * (1 - material.roughness)
    specular = [spec, spec, spec]
  }

  const base = material.color
  const result = [
    Math.min(1, base[0] * (ambient + diffuse) + specular[0] + material.emissive * material.emissiveColor[0]),
    Math.min(1, base[1] * (ambient + diffuse) + specular[1] + material.emissive * material.emissiveColor[1]),
    Math.min(1, base[2] * (ambient + diffuse) + specular[2] + material.emissive * material.emissiveColor[2]),
  ]
  return result
}

/** Normalise a vector to unit length (zero vectors are left as-is). */
export function normalizeVec(vec) {
  if (!Array.isArray(vec) || vec.length < 3) return [0, 0, 0]
  const [x, y, z] = vec
  const len = Math.sqrt(x * x + y * y + z * z)
  if (len === 0) return [0, 0, 0]
  return [x / len, y / len, z / len]
}

/** Dot product of two 3-vectors. */
export function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/**
 * A small, deterministic fog model that fades distant surfaces toward a
 * horizon colour. Used by the renderer for atmospheric depth.
 */
export function applyFog(color, distance, maxDistance, fogColor) {
  if (maxDistance <= 0) return color
  const factor = Math.min(1, Math.max(0, distance / maxDistance))
  return [
    color[0] * (1 - factor) + fogColor[0] * factor,
    color[1] * (1 - factor) + fogColor[1] * factor,
    color[2] * (1 - factor) + fogColor[2] * factor,
  ]
}
