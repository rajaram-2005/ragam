// Hybrid Scene Generation — renderer (Directive §3, Phase 3).
//
// The RENDERING stage of the HSG pipeline:
//
//   PROCEDURAL CONSTRUCTION → RENDERING → QUALITY EVALUATION → OUTPUT
//
// A deterministic software rasterizer. It takes a validated scene (geometry from
// geometry.mjs, materials from materials.mjs, lighting from lighting.mjs) and
// a camera, projects the geometry through a perspective camera, rasterizes the
// triangles into a z-buffer, shades each pixel with the lighting model, and
// returns a real pixel buffer (RGBA).
//
// Shadows use a shadow map: the scene is rasterized once from each light's
// viewpoint into a depth texture, and each shaded pixel samples that texture.
// This is O(pixels + triangles) rather than O(pixels × triangles), which keeps
// high-resolution renders with many objects practical.
//
// There are no neural weights, no external rendering library, no GPU, and no
// hardcoded demo image. The same scene + seed always renders to the same
// pixels. Output resolution is bounded so a scene cannot demand an unbounded
// render. This is the shared rendering foundation both the Image engine (Phase
// 4) and the Video engine (Phase 6) build on.

import { createHash } from 'node:crypto'

import { normalizeMaterial, shade, applyFog } from './materials.mjs'
import { normalizeLighting, lightAt } from './lighting.mjs'
import { buildWorldGeometry } from './geometry.mjs'

// Bounds on the render output, so a scene cannot demand an unbounded render.
export const MAX_WIDTH = 1024
export const MAX_HEIGHT = 1024
const DEFAULT_WIDTH = 256
const DEFAULT_HEIGHT = 256
// Bounds on the shadow-map resolution.
const SHADOW_MAP_SIZE = 512

function clampResolution(width, height) {
  const w = Math.max(1, Math.min(MAX_WIDTH, Math.floor(Number(width) || DEFAULT_WIDTH)))
  const h = Math.max(1, Math.min(MAX_HEIGHT, Math.floor(Number(height) || DEFAULT_HEIGHT)))
  return { width: w, height: h }
}

function normalize(v) {
  const len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
  if (len === 0) return [0, 0, 0]
  return [v[0] / len, v[1] / len, v[2] / len]
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/** Rotate a 3-vector by degrees using the same Rz→Rx→Ry order as applyTransform. */
function rotateVecDeg(vec, rotation) {
  const [rx, ry, rz] = rotation.map((d) => (d * Math.PI) / 180)
  const crx = Math.cos(rx), srx = Math.sin(rx)
  const cry = Math.cos(ry), sry = Math.sin(ry)
  const crz = Math.cos(rz), srz = Math.sin(rz)
  let [x, y, z] = vec
  const x1 = x * crz - y * srz
  const y1 = x * srz + y * crz
  const z1 = z
  const x2 = x1
  const y2 = y1 * crx - z1 * srx
  const z2 = y1 * srx + z1 * crx
  return [x2 * cry + z2 * sry, y2, -x2 * sry + z2 * cry]
}

/** Build a perspective camera from a transform and a field of view. */
function buildCamera(transform, fovDeg = 55) {
  const pos = Array.isArray(transform?.position) ? transform.position : [transform?.x ?? 0, transform?.y ?? 0, transform?.z ?? 0]
  const target = Array.isArray(transform?.target) ? transform.target : [0, 0, 0]
  const up = [0, 1, 0]
  const fov = (fovDeg * Math.PI) / 180
  const focal = 1 / Math.tan(fov / 2)

  // zAxis points from the camera toward the target (forward). Points in front
  // of the camera then have a positive camera-space depth (cz > 0). The
  // camera's rotation (e.g. a yaw from a seeded motion) is applied to the
  // forward vector so motion actually changes the rendered view.
  let forward = [target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]]
  if (forward[0] === 0 && forward[1] === 0 && forward[2] === 0) forward = [0, 0, -1]
  const rotation = Array.isArray(transform?.rotation) ? transform.rotation : [0, 0, 0]
  if (rotation[0] !== 0 || rotation[1] !== 0 || rotation[2] !== 0) {
    forward = rotateVecDeg(forward, rotation)
  }
  const zAxis = normalize(forward)
  const xAxis = normalize(cross(up, zAxis))
  const yAxis = cross(zAxis, xAxis)
  return { position: pos, target, xAxis, yAxis, zAxis, focal }
}

/**
 * Build an orthographic-ish light camera for shadow mapping: an orthographic
 * projection looking along the light direction, covering a bounded scene extent.
 */
function buildLightCamera(light, sceneExtent) {
  const dir = normalize(light.direction)
  const pos = [dir[0] * 100, dir[1] * 100, dir[2] * 100] // far along the light direction
  const target = [0, 0, 0]
  const up = [0, 1, 0]
  const zAxis = normalize([target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]])
  const xAxis = normalize(cross(up, zAxis))
  const yAxis = cross(zAxis, xAxis)
  const half = Math.max(20, sceneExtent)
  return { position: pos, target, xAxis, yAxis, zAxis, focal: 1, orthoHalf: half }
}

/**
 * Project a world-space point into screen space. Returns x/y in pixel space,
 * z as the camera-space depth (positive = in front of the camera), and w equal
 * to that depth (points with w <= 0 are behind the camera and are culled).
 */
function project(camera, point, width, height) {
  const rel = [point[0] - camera.position[0], point[1] - camera.position[1], point[2] - camera.position[2]]
  const cx = rel[0] * camera.xAxis[0] + rel[1] * camera.xAxis[1] + rel[2] * camera.xAxis[2]
  const cy = rel[0] * camera.yAxis[0] + rel[1] * camera.yAxis[1] + rel[2] * camera.yAxis[2]
  const cz = rel[0] * camera.zAxis[0] + rel[1] * camera.zAxis[1] + rel[2] * camera.zAxis[2]
  const w = cz
  const ndcX = (cx * camera.focal) / Math.max(cz, 1e-6)
  const ndcY = (cy * camera.focal) / Math.max(cz, 1e-6)
  // Convert NDC [-1,1] to pixel space. Y is flipped (NDC y up, pixel y down).
  const x = (ndcX + 1) * (width / 2)
  const y = (1 - ndcY) * (height / 2)
  return { x, y, z: cz, w }
}

/** Project a point into a light camera's orthographic shadow-map space. */
function projectToLight(lightCamera, point, size) {
  const rel = [point[0] - lightCamera.position[0], point[1] - lightCamera.position[1], point[2] - lightCamera.position[2]]
  const cx = rel[0] * lightCamera.xAxis[0] + rel[1] * lightCamera.xAxis[1] + rel[2] * lightCamera.xAxis[2]
  const cy = rel[0] * lightCamera.yAxis[0] + rel[1] * lightCamera.yAxis[1] + rel[2] * lightCamera.yAxis[2]
  const cz = rel[0] * lightCamera.zAxis[0] + rel[1] * lightCamera.zAxis[1] + rel[2] * lightCamera.zAxis[2]
  // Orthographic: map [-orthoHalf, orthoHalf] to [0, size], keep cz as depth.
  const half = lightCamera.orthoHalf
  const sx = (cx / half + 1) * (size / 2)
  const sy = (1 - cy / half) * (size / 2)
  return { x: sx, y: sy, z: cz }
}

/**
 * Build a shadow map for a light: rasterize the scene's depth from the light's
 * viewpoint into a depth texture. Returns the depth buffer and the light camera.
 */
function buildShadowMap(world, light, sceneExtent) {
  const lightCamera = buildLightCamera(light, sceneExtent)
  const size = SHADOW_MAP_SIZE
  const depth = new Float64Array(size * size).fill(Infinity)

  for (const object of world.geometries) {
    const verts = object.geometry.vertices
    const indices = object.geometry.indices
    for (let i = 0; i < indices.length; i += 3) {
      const a = projectToLight(lightCamera, [verts[indices[i] * 3], verts[indices[i] * 3 + 1], verts[indices[i] * 3 + 2]], size)
      const b = projectToLight(lightCamera, [verts[indices[i + 1] * 3], verts[indices[i + 1] * 3 + 1], verts[indices[i + 1] * 3 + 2]], size)
      const c = projectToLight(lightCamera, [verts[indices[i + 2] * 3], verts[indices[i + 2] * 3 + 1], verts[indices[i + 2] * 3 + 2]], size)
      if (a.z <= 0 || b.z <= 0 || c.z <= 0) continue
      const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)))
      const maxX = Math.min(size - 1, Math.ceil(Math.max(a.x, b.x, c.x)))
      const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)))
      const maxY = Math.min(size - 1, Math.ceil(Math.max(a.y, b.y, c.y)))
      if (minX > maxX || minY > maxY) continue
      const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
      if (Math.abs(area) < 1e-12) continue
      const edge = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
      const areaSign = area > 0 ? 1 : -1
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const px = { x: x + 0.5, y: y + 0.5 }
          const w0b = edge(b, c, px) * areaSign
          const w1b = edge(c, a, px) * areaSign
          const w2b = edge(a, b, px) * areaSign
          if (w0b < 0 || w1b < 0 || w2b < 0) continue
          const w = w0b + w1b + w2b
          const bary = [w0b / w, w1b / w, w2b / w]
          const z = a.z * bary[0] + b.z * bary[1] + c.z * bary[2]
          const idx = y * size + x
          if (z < depth[idx]) depth[idx] = z
        }
      }
    }
  }
  return { lightCamera, depth, size }
}

/** Sample a shadow map at a world-space point with a depth bias. */
function sampleShadow(shadowMap, worldPos) {
  const { lightCamera, depth, size } = shadowMap
  const proj = projectToLight(lightCamera, worldPos, size)
  const x = Math.floor(proj.x)
  const y = Math.floor(proj.y)
  if (x < 0 || x >= size || y < 0 || y >= size) return false
  const bias = 0.002 * Math.max(1, Math.abs(proj.z))
  return proj.z > depth[y * size + x] + bias
}

/**
 * Rasterize a scene to a pixel buffer.
 *
 * @param {object} scene a validated scene document
 * @param {object} [options]
 * @param {number} [options.width] output width (bounded)
 * @param {number} [options.height] output height (bounded)
 * @param {number} [options.fovDeg] vertical field of view in degrees
 * @param {boolean} [options.shadows] enable shadow testing
 * @returns {{ width, height, pixels: Uint8ClampedArray, digest: string }}
 *   pixels is a Uint8ClampedArray of RGBA values, length width*height*4.
 */
export function renderScene(scene, options = {}) {
  if (!scene || !Array.isArray(scene.objects)) {
    throw new Error('a scene with an objects array is required')
  }
  const { width, height } = clampResolution(
    options.width ?? scene.render?.width ?? DEFAULT_WIDTH,
    options.height ?? scene.render?.height ?? DEFAULT_HEIGHT,
  )

  const world = buildWorldGeometry(scene)
  const lighting = normalizeLighting(scene.lighting)
  const camera = buildCamera(scene.camera?.transform ?? scene.camera, options.fovDeg ?? 55)
  const shadow = options.shadows !== false

  // Precompute shadow maps for every light (only when shadows are enabled).
  const sceneExtent = Math.max(
    Math.abs(world.boundingBox.max[0]), Math.abs(world.boundingBox.min[0]),
    Math.abs(world.boundingBox.max[2]), Math.abs(world.boundingBox.min[2]),
    20,
  )
  const shadowMaps = shadow
    ? lighting.lights.map((light) => buildShadowMap(world, light, sceneExtent))
    : []

  const pixels = new Uint8ClampedArray(width * height * 4)
  const zBuffer = new Float64Array(width * height).fill(Infinity)

  // Sky/background colour: a light blue horizon.
  const sky = [0.55, 0.7, 0.85]
  for (let i = 0; i < width * height; i++) {
    pixels[i * 4] = sky[0] * 255
    pixels[i * 4 + 1] = sky[1] * 255
    pixels[i * 4 + 2] = sky[2] * 255
    pixels[i * 4 + 3] = 255
  }

  // Collect drawable triangles with world-space vertices, projected screen
  // vertices, a world-space normal and a material.
  const drawList = []
  for (const object of world.geometries) {
    const material = normalizeMaterial(scene.objects.find((o) => o.id === object.id)?.material ?? {})
    const verts = object.geometry.vertices
    const indices = object.geometry.indices
    for (let i = 0; i < indices.length; i += 3) {
      const w0 = [verts[indices[i] * 3], verts[indices[i] * 3 + 1], verts[indices[i] * 3 + 2]]
      const w1 = [verts[indices[i + 1] * 3], verts[indices[i + 1] * 3 + 1], verts[indices[i + 1] * 3 + 2]]
      const w2 = [verts[indices[i + 2] * 3], verts[indices[i + 2] * 3 + 1], verts[indices[i + 2] * 3 + 2]]
      const a = project(camera, w0, width, height)
      const b = project(camera, w1, width, height)
      const c = project(camera, w2, width, height)
      if (a.w <= 0 || b.w <= 0 || c.w <= 0) continue
      const e1 = [w1[0] - w0[0], w1[1] - w0[1], w1[2] - w0[2]]
      const e2 = [w2[0] - w0[0], w2[1] - w0[1], w2[2] - w0[2]]
      const normal = normalize([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]])
      drawList.push({ a, b, c, w0, w1, w2, normal, material, object })
    }
  }

  for (const tri of drawList) {
    rasterizeTriangle(tri, pixels, zBuffer, width, height, camera, lighting, shadow, world, shadowMaps)
  }

  return { width, height, pixels, digest: computePixelDigest(pixels) }
}

/** Rasterize one triangle into the framebuffer with depth testing and shading. */
function rasterizeTriangle(tri, pixels, zBuffer, width, height, camera, lighting, shadow, world, shadowMaps) {
  const { a, b, c, w0, w1, w2, normal, material } = tri
  const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)))
  const maxX = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)))
  const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)))
  const maxY = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)))
  if (minX > maxX || minY > maxY) return

  const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
  if (Math.abs(area) < 1e-12) return
  // Winding-robust barycentric edge function. A point is inside the triangle
  // when all three edge cross-products share the sign of the triangle area, so
  // the test works for both clockwise and counter-clockwise screen-space
  // windings.
  const edge = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const areaSign = area > 0 ? 1 : -1

  const centroid = [(w0[0] + w1[0] + w2[0]) / 3, (w0[1] + w1[1] + w2[1]) / 3, (w0[2] + w1[2] + w2[2]) / 3]
  const viewDir = normalize([camera.position[0] - centroid[0], camera.position[1] - centroid[1], camera.position[2] - centroid[2]])
  const sunDir = lighting.lights[0]?.direction ?? [0, -1, 0]

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = { x: x + 0.5, y: y + 0.5 }
      const w0b = edge(b, c, px) * areaSign
      const w1b = edge(c, a, px) * areaSign
      const w2b = edge(a, b, px) * areaSign
      if (w0b < 0 || w1b < 0 || w2b < 0) continue
      const w = w0b + w1b + w2b
      const bary = [w0b / w, w1b / w, w2b / w]
      const z = a.z * bary[0] + b.z * bary[1] + c.z * bary[2]
      const idx = y * width + x
      if (z >= zBuffer[idx]) continue
      zBuffer[idx] = z

      // Interpolate the world-space surface point for shading and shadows.
      const worldPos = [
        w0[0] * bary[0] + w1[0] * bary[1] + w2[0] * bary[2],
        w0[1] * bary[0] + w1[1] * bary[1] + w2[1] * bary[2],
        w0[2] * bary[0] + w1[2] * bary[1] + w2[2] * bary[2],
      ]

      const light = lightAt(lighting, normal)
      let color = shade(material, {
        color: light.color,
        intensity: light.intensity,
        ambient: lighting.ambient,
        direction: sunDir,
      }, { normal, view: viewDir })

      if (shadow) {
        // A point is shadowed if any light's shadow map has a surface closer
        // to that light than the point is.
        const inShadow = shadowMaps.some((map) => sampleShadow(map, worldPos))
        if (inShadow) {
          // Shadow: drop the direct contribution, keep ambient.
          color = [
            material.color[0] * lighting.ambient,
            material.color[1] * lighting.ambient,
            material.color[2] * lighting.ambient,
          ]
        }
      }

      color = applyFog(color, z, lighting.fogMaxDistance, lighting.fogColor)

      pixels[idx * 4] = Math.min(255, Math.max(0, Math.round(color[0] * 255)))
      pixels[idx * 4 + 1] = Math.min(255, Math.max(0, Math.round(color[1] * 255)))
      pixels[idx * 4 + 2] = Math.min(255, Math.max(0, Math.round(color[2] * 255)))
      pixels[idx * 4 + 3] = Math.round(material.opacity * 255)
    }
  }
}

/** A digest over the pixel buffer for reproducibility verification. */
function computePixelDigest(pixels) {
  // Hash the full pixel buffer so the digest captures every pixel. The buffer is
  // bounded (MAX_WIDTH * MAX_HEIGHT * 4 = 4 MiB) so hashing it is fast.
  const h = createHash('sha256')
  const view = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  h.update(view)
  return h.digest('hex')
}
