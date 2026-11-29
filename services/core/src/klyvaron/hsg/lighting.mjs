// Hybrid Scene Generation — lighting (Directive §3, Phase 3).
//
// The lighting model for the HSG renderer. A scene's lighting descriptor is
// normalised into a set of light sources (an ambient term and one or more
// directional lights), and the renderer asks this module for the combined light
// contribution at a surface. Pure data and deterministic arithmetic — no
// neural light model, no external library.

import { normalizeVec, dot } from './materials.mjs'

/**
 * Normalise a raw lighting descriptor into a validated lighting setup.
 *
 * Accepts the scene-schema lighting shape:
 *   { ambient: number, sun: { intensity, direction: [x,y,z] }, ... }
 * and any number of additional directional lights. Missing values fall back to
 * a neutral daylight ambient. Every value is clamped to a sane range.
 *
 * @param {object} lighting a raw lighting descriptor
 * @returns {object} the validated lighting setup
 */
export function normalizeLighting(lighting = {}) {
  if (!lighting || typeof lighting !== 'object') {
    return defaultLighting()
  }
  const ambient = clamp01(lighting.ambient, 0.2)
  const lights = []

  const addDirectional = (source) => {
    if (!source || typeof source !== 'object') return
    const intensity = clamp01(source.intensity, 1.0)
    const direction = normalizeVec(source.direction ?? [0, -1, 0])
    if (intensity > 0) {
      lights.push({ kind: 'directional', intensity, direction, color: parseLightColor(source.color) })
    }
  }

  addDirectional(lighting.sun)
  if (Array.isArray(lighting.lights)) {
    for (const light of lighting.lights) addDirectional(light)
  } else if (lighting.light && typeof lighting.light === 'object') {
    addDirectional(lighting.light)
  }

  return Object.freeze({
    ambient,
    lights: Object.freeze(lights),
    fogColor: parseLightColor(lighting.fogColor ?? lighting.fog ?? '#c8d4e0'),
    fogMaxDistance: Number.isFinite(lighting.fogMaxDistance) ? Math.max(0, lighting.fogMaxDistance) : 60,
  })
}

/** A neutral, single-sun daylight setup. */
export function defaultLighting() {
  return Object.freeze({
    ambient: 0.4,
    lights: Object.freeze([
      { kind: 'directional', intensity: 1.0, direction: [0.4, -1, 0.3], color: [1, 1, 1] },
    ]),
    fogColor: [0.78, 0.83, 0.88],
    fogMaxDistance: 60,
  })
}

/**
 * Compute the total light contribution at a surface point.
 *
 * Sums the ambient term and every directional light's diffuse contribution
 * (clamped so a surface facing away from a light gets no contribution from it).
 * Returns the combined colour and the total intensity so the renderer can
 * shade with it.
 *
 * @param {object} lighting a normalised lighting setup
 * @param {[number,number,number]} normal the surface normal
 * @returns {{ color: [number,number,number], intensity: number }}
 */
export function lightAt(lighting, normal) {
  const n = normalizeVec(normal)
  let color = [lighting.ambient, lighting.ambient, lighting.ambient]
  let intensity = lighting.ambient
  for (const light of lighting.lights) {
    const ndotl = Math.max(0, -dot(n, light.direction))
    if (ndotl === 0) continue
    const contribution = ndotl * light.intensity
    color = [
      color[0] + contribution * light.color[0],
      color[1] + contribution * light.color[1],
      color[2] + contribution * light.color[2],
    ]
    intensity += contribution
  }
  return { color, intensity }
}

/**
 * A very small deterministic shadow test: a point is in shadow if the ray from
 * the point toward a directional light intersects any occluder's triangle
 * (via the ray-triangle intersection in `intersectsTriangle`). This is a
 * sampled, conservative shadow — the renderer uses it per-pixel against the
 * scene's geometry. It is deliberately simple and deterministic.
 *
 * @param {object} lighting a normalised lighting setup
 * @param {object} scene geometry world representation from `buildWorldGeometry`
 * @param {[number,number,number]} point the surface point
 * @param {[number,number,number]} normal the surface normal
 * @returns {boolean} whether the point is shadowed
 */
export function isShadowed(lighting, scene, point, normal) {
  for (const light of lighting.lights) {
    const origin = point
    const dir = light.direction
    const maxT = 1e6
    for (const object of scene.geometries) {
      const geo = object.geometry
      const verts = geo.vertices
      const indices = geo.indices
      for (let i = 0; i < indices.length; i += 3) {
        const a = [verts[indices[i] * 3], verts[indices[i] * 3 + 1], verts[indices[i] * 3 + 2]]
        const b = [verts[indices[i + 1] * 3], verts[indices[i + 1] * 3 + 1], verts[indices[i + 1] * 3 + 2]]
        const c = [verts[indices[i + 2] * 3], verts[indices[i + 2] * 3 + 1], verts[indices[i + 2] * 3 + 2]]
        const hit = rayTriangle(origin, dir, a, b, c, maxT)
        if (hit > 0) return true
      }
    }
  }
  return false
}

/** Möller–Trumbore ray-triangle intersection. Returns t>0 on a hit. */
export function rayTriangle(origin, dir, a, b, c, maxT = Infinity) {
  const eps = 1e-9
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  const p = [
    dir[1] * e2[2] - dir[2] * e2[1],
    dir[2] * e2[0] - dir[0] * e2[2],
    dir[0] * e2[1] - dir[1] * e2[0],
  ]
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2]
  if (Math.abs(det) < eps) return -1
  const inv = 1 / det
  const tvec = [origin[0] - a[0], origin[1] - a[1], origin[2] - a[2]]
  const u = (tvec[0] * p[0] + tvec[1] * p[1] + tvec[2] * p[2]) * inv
  if (u < 0 || u > 1) return -1
  const q = [
    tvec[1] * e1[2] - tvec[2] * e1[1],
    tvec[2] * e1[0] - tvec[0] * e1[2],
    tvec[0] * e1[1] - tvec[1] * e1[0],
  ]
  const v = (dir[0] * q[0] + dir[1] * q[1] + dir[2] * q[2]) * inv
  if (v < 0 || u + v > 1) return -1
  const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv
  if (t > eps && t < maxT) return t
  return -1
}

function clamp01(value, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(1, Math.max(0, n))
}

function parseLightColor(input) {
  if (Array.isArray(input) && input.length >= 3) {
    return [Math.min(1, Math.max(0, input[0])), Math.min(1, Math.max(0, input[1])), Math.min(1, Math.max(0, input[2]))]
  }
  if (typeof input === 'string' && /^#[0-9a-fA-F]{6}$/.test(input)) {
    const hex = input.replace(/^#/, '')
    return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255]
  }
  return [1, 1, 1]
}
