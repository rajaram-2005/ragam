// 3D viewport math — pure, testable.
//
// The interactive viewport (directive §11) is a real scene editor, not a
// decorative 3D background. The math that makes it functional — orbit
// camera, perspective projection, screen-to-world picking, transform gizmos,
// grid and axes — lives here so the test suite can exercise it directly.
// The canvas renderer (Viewport3D.jsx) consumes these functions.

// --- vector helpers --------------------------------------------------------

export function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
export function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]] }
export function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s] }
export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
export function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
export function length(a) { return Math.hypot(a[0], a[1], a[2]) }
export function normalize(a) {
  const len = length(a) || 1
  return [a[0] / len, a[1] / len, a[2] / len]
}
export function distance(a, b) { return length(sub(a, b)) }

/** Rotate a vector around the Y axis by radians. */
export function rotateY(v, radians) {
  const [x, y, z] = v
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  return [x * c + z * s, y, -x * s + z * c]
}

/** Rotate a vector around the X axis by radians. */
export function rotateX(v, radians) {
  const [x, y, z] = v
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  return [x, y * c - z * s, y * s + z * c]
}

// --- orbit camera ----------------------------------------------------------

/**
 * Build an orbit camera from spherical coordinates around a target.
 *
 * @param {object} s a spherical camera state
 * @param {number} s.yaw    horizontal angle (radians)
 * @param {number} s.pitch  vertical angle (radians, clamped to avoid gimbal flip)
 * @param {number} s.distance distance from the target
 * @param {[number,number,number]} s.target the point the camera orbits
 * @returns {{position, forward, up, right, target, yaw, pitch, distance}}
 */
export function cameraFromSpherical(s) {
  const yaw = s.yaw ?? 0
  const pitch = Math.max(-Math.PI / 2 + 0.001, Math.min(Math.PI / 2 - 0.001, s.pitch ?? 0))
  const distance = Math.max(0.1, s.distance ?? 10)
  const target = s.target ?? [0, 0, 0]
  // Camera position on a sphere around the target.
  const offset = [
    Math.cos(pitch) * Math.sin(yaw) * distance,
    Math.sin(pitch) * distance,
    Math.cos(pitch) * Math.cos(yaw) * distance,
  ]
  const position = add(target, offset)
  const forward = normalize(sub(target, position)) // camera looks toward target
  const worldUp = [0, 1, 0]
  const right = normalize(cross(worldUp, forward))
  const up = cross(forward, right)
  return { position, forward, up, right, target, yaw, pitch, distance }
}

/**
 * Project a world point through a camera to screen coordinates.
 *
 * @param {[number,number,number]} point world point
 * @param {object} camera from cameraFromSpherical
 * @param {number} width viewport width in pixels
 * @param {number} height viewport height in pixels
 * @param {number} [fovDeg] vertical field of view (default 55)
 * @returns {{x, y, depth}|null} screen coords and camera-space depth, or null if behind the camera
 */
export function projectPoint(point, camera, width, height, fovDeg = 55) {
  const rel = sub(point, camera.position)
  const cz = dot(rel, camera.forward)
  if (cz <= 0.01) return null // behind the camera
  const cx = dot(rel, camera.right)
  const cy = dot(rel, camera.up)
  const focal = 1 / Math.tan((fovDeg * Math.PI) / 180 / 2)
  const ndcX = (cx * focal) / cz
  const ndcY = (cy * focal) / cz
  return { x: (ndcX * 0.5 + 0.5) * width, y: (1 - (ndcY * 0.5 + 0.5)) * height, depth: cz }
}

/**
 * Convert a screen point to a world-space ray (origin + direction). Used for
 * picking and gizmo dragging.
 *
 * @returns {{origin, direction}}
 */
export function screenToRay(screen, camera, width, height, fovDeg = 55) {
  const focal = 1 / Math.tan((fovDeg * Math.PI) / 180 / 2)
  const ndcX = (screen.x / width) * 2 - 1
  const ndcY = 1 - (screen.y / height) * 2
  // Direction in camera space, then transformed to world space.
  const dirCam = [ndcX * focal, ndcY * focal, 1]
  // Camera basis: forward, right, up form the view. World dir = right*cx + up*cy + forward*cz.
  const dir = add(add(scale(camera.right, dirCam[0]), scale(camera.up, dirCam[1])), scale(camera.forward, dirCam[2]))
  return { origin: camera.position, direction: normalize(dir) }
}

// --- picking --------------------------------------------------------------

/**
 * The axis-aligned bounding box of a set of world points.
 *
 * Accepts either an array of [x,y,z] points or a flat vertex buffer
 * ([x0,y0,z0, x1,y1,z1, ...]) as produced by the geometry generators.
 */
export function boundingBox(points) {
  if (!points || points.length === 0) return null
  const flat = typeof points[0] === 'number'
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  if (flat) {
    for (let i = 0; i < points.length; i += 3) {
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c], points[i + c])
        max[c] = Math.max(max[c], points[i + c])
      }
    }
  } else {
    for (const p of points) {
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], p[i])
        max[i] = Math.max(max[i], p[i])
      }
    }
  }
  return { min, max, center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] }
}

/**
 * Pick the nearest visible, unlocked object whose projected bounding-circle
 * centre is within `threshold` pixels of the screen point.
 *
 * @param {Array} objects scene objects [{id, transform, geometry, visible, locked}]
 * @param {{x,y}} screen
 * @param {object} camera
 * @param {number} width
 * @param {number} height
 * @param {number} [threshold] pixel radius (default 24)
 * @returns {number} the picked object index, or -1
 */
export function pickObject(objects, screen, camera, width, height, threshold = 24) {
  let best = -1
  let bestDepth = Infinity
  for (let i = 0; i < objects.length; i++) {
    const object = objects[i]
    if (object.visible === false || object.locked) continue
    const vertices = object.geometry?.vertices
    if (!vertices || vertices.length === 0) continue
    // Transform local vertices to world space, then take the bounding box.
    const world = transformVertices(vertices, object.transform ?? {})
    const box = boundingBox(world)
    if (!box) continue
    const projected = projectPoint(box.center, camera, width, height)
    if (!projected) continue
    const dx = projected.x - screen.x
    const dy = projected.y - screen.y
    if (Math.hypot(dx, dy) > threshold) continue
    if (projected.depth < bestDepth) { bestDepth = projected.depth; best = i }
  }
  return best
}

/** Apply a transform (position/rotation degrees/scale) to a flat vertex list. */
export function transformVertices(vertices, transform) {
  const position = transform.position ?? [0, 0, 0]
  const rotation = transform.rotation ?? [0, 0, 0]
  const scaleVec = transform.scale ?? [1, 1, 1]
  const [rx, ry, rz] = rotation.map((d) => (d * Math.PI) / 180)
  const crx = Math.cos(rx), srx = Math.sin(rx)
  const cry = Math.cos(ry), sry = Math.sin(ry)
  const crz = Math.cos(rz), srz = Math.sin(rz)
  const out = []
  for (let i = 0; i < vertices.length; i += 3) {
    let x = vertices[i] * scaleVec[0]
    let y = vertices[i + 1] * scaleVec[1]
    let z = vertices[i + 2] * scaleVec[2]
    // Rz
    const x1 = x * crz - y * srz
    const y1 = x * srz + y * crz
    // Rx
    const y2 = y1 * crx - z * srx
    const z2 = y1 * srx + z * crx
    // Ry
    const x3 = x1 * cry + z2 * sry
    const z3 = -x1 * sry + z2 * cry
    out.push(x3 + position[0], y2 + position[1], z3 + position[2])
  }
  return out
}

// --- transform gizmos -----------------------------------------------------

/**
 * Apply a gizmo drag to an object's transform.
 *
 * @param {object} transform the current transform {position, rotation, scale}
 * @param {'move'|'rotate'|'scale'} mode
 * @param {[number,number,number]} delta the world-space drag delta
 * @param {'x'|'y'|'z'|null} [axis] when set, the drag is constrained to this
 *   world axis (a translate/rotate/scale gizmo handle), otherwise the full
 *   delta is applied (free drag).
 * @returns {object} a new transform
 */
export function applyGizmo(transform, mode, delta, axis = null) {
  const next = {
    position: [...(transform.position ?? [0, 0, 0])],
    rotation: [...(transform.rotation ?? [0, 0, 0])],
    scale: [...(transform.scale ?? [1, 1, 1])],
  }
  if (mode === 'move') {
    if (axis) {
      const i = { x: 0, y: 1, z: 2 }[axis]
      next.position[i] = (next.position[i] ?? 0) + (delta[i] ?? 0)
    } else {
      next.position = add(next.position, delta)
    }
  } else if (mode === 'rotate') {
    const radians = (delta[0] * 180) / Math.PI
    if (axis) {
      const i = { x: 0, y: 1, z: 2 }[axis]
      next.rotation[i] = (next.rotation[i] ?? 0) - radians
    } else {
      // Free rotate: horizontal drag around Y, vertical drag around X (degrees).
      next.rotation[1] = (next.rotation[1] ?? 0) + radians
      next.rotation[0] = (next.rotation[0] ?? 0) - (delta[1] * 180) / Math.PI
    }
  } else if (mode === 'scale') {
    if (axis) {
      const i = { x: 0, y: 1, z: 2 }[axis]
      next.scale[i] = Math.max(0.01, (next.scale[i] ?? 1) * (1 + (delta[i] ?? 0)))
    } else {
      // Scale by 1 + the magnitude of the delta along each axis.
      next.scale = next.scale.map((s, i) => Math.max(0.01, s * (1 + delta[i])))
    }
  }
  return next
}

// --- scene primitives ------------------------------------------------------

/** Generate a world-space grid of lines at y=0. */
export function worldGrid(size = 20, divisions = 20) {
  const lines = []
  const step = size / divisions
  for (let i = 0; i < divisions; i++) {
    const pos = (i - (divisions - 1) / 2) * step
    lines.push({ a: [-size / 2, 0, pos], b: [size / 2, 0, pos] })
    lines.push({ a: [pos, 0, -size / 2], b: [pos, 0, size / 2] })
  }
  return lines
}

/** The three world axes as line segments. */
export function worldAxes(length = 6) {
  return [
    { a: [0, 0, 0], b: [length, 0, 0], color: '#e98066' }, // X red
    { a: [0, 0, 0], b: [0, length, 0], color: '#62bde8' }, // Y blue
    { a: [0, 0, 0], b: [0, 0, length], color: '#73dfb4' }, // Z green
  ]
}


/**
 * Rasterize a scene to an RGBA pixel buffer using the same camera and
 * transform math the interactive viewport uses. This is the basis for an
 * honest render export: the buffer contains real projected, shaded geometry,
 * not a placeholder.
 *
 * @param {Array} scene objects [{transform, geometry, visible}]
 * @param {object} camera from cameraFromSpherical
 * @param {number} width
 * @param {number} height
 * @param {object} [opts]
 * @param {boolean} [opts.showGrid]
 * @param {boolean} [opts.showAxes]
 * @param {string} [opts.selectedId]
 * @returns {Uint8ClampedArray} RGBA buffer of width*height*4
 */
export function renderScenePixels(scene, camera, width, height, opts = {}) {
  const pixels = new Uint8ClampedArray(width * height * 4)
  // Background: a dark panel tone.
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 18; pixels[i + 1] = 20; pixels[i + 2] = 28; pixels[i + 3] = 255
  }
  const light = [0.4, 0.9, 0.6]

  if (opts.showGrid) {
    for (const line of worldGrid(24, 24)) {
      const a = projectPoint(line.a, camera, width, height)
      const b = projectPoint(line.b, camera, width, height)
      if (a && b) drawLine(pixels, width, height, a, b, '#7f7f7f')
    }
  }
  if (opts.showAxes) {
    for (const axis of worldAxes(6)) {
      const a = projectPoint(axis.a, camera, width, height)
      const b = projectPoint(axis.b, camera, width, height)
      if (a && b) drawLine(pixels, width, height, a, b, axis.color)
    }
  }

  const drawn = (scene ?? [])
    .filter((o) => o.visible !== false && o.geometry?.vertices?.length)
    .map((o) => {
      // Real geometry: transform local vertices to world space, then project.
      const world = transformVertices(o.geometry.vertices, o.transform ?? {})
      const projected = []
      let visible = false
      for (let i = 0; i < world.length; i += 3) {
        const p = projectPoint([world[i], world[i + 1], world[i + 2]], camera, width, height)
        if (p) visible = true
        projected.push(p)
      }
      const box = boundingBox(world)
      return { object: o, world, projected, box, visible }
    })
    .filter((d) => d.visible)
    .sort((a, b) => b.box.center[2] - a.box.center[2])

  for (const { object, world, projected } of drawn) {
    const selected = opts.selectedId === object.id
    const indices = object.geometry.indices ?? range(world.length / 3)
    const baseColor = selected ? [120, 200, 240] : [120, 132, 154]
    for (let t = 0; t < indices.length; t += 3) {
      const ia = indices[t]
      const ib = indices[t + 1]
      const ic = indices[t + 2]
      const pa = projected[ia]
      const pb = projected[ib]
      const pc = projected[ic]
      if (!pa || !pb || !pc) continue
      // Lambert-ish shade from the triangle's world normal.
      const n = normalize(cross(sub([world[ib * 3], world[ib * 3 + 1], world[ib * 3 + 2]], [world[ia * 3], world[ia * 3 + 1], world[ia * 3 + 2]]), sub([world[ic * 3], world[ic * 3 + 1], world[ic * 3 + 2]], [world[ia * 3], world[ia * 3 + 1], world[ia * 3 + 2]])))
      const lambert = Math.abs(dot(n, normalize(light)))
      const shade = 0.35 + 0.65 * Math.max(0, lambert)
      fillTriangle(pixels, width, height, pa, pb, pc, [
        Math.round(baseColor[0] * shade),
        Math.round(baseColor[1] * shade),
        Math.round(baseColor[2] * shade),
      ])
    }
    if (selected && object.geometry.vertices?.length) {
      // Outline the projected bounding box so the active object is obvious.
      const b = boundingBox(projected.filter(Boolean).map((p) => [p.x, p.y, 0]))
      if (b) drawRect(pixels, width, height, b.min[0], b.min[1], b.max[0], b.max[1])
    }
  }
  return pixels
}

function range(n) {
  return Array.from({ length: n }, (_, i) => i)
}

function drawLine(pixels, width, height, a, b, hex) {
  const [r, g, bl] = hexToRgb(hex)
  const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(a.x + (b.x - a.x) * (i / steps))
    const y = Math.round(a.y + (b.y - a.y) * (i / steps))
    if (x < 0 || y < 0 || x >= width || y >= height) continue
    const idx = (y * width + x) * 4
    pixels[idx] = r; pixels[idx + 1] = g; pixels[idx + 2] = bl; pixels[idx + 3] = 255
  }
}

function drawRing(pixels, width, height, cx, cy, radius) {
  for (let angle = 0; angle < Math.PI * 2; angle += 0.05) {
    const x = Math.round(cx + Math.cos(angle) * radius)
    const y = Math.round(cy + Math.sin(angle) * radius)
    if (x < 0 || y < 0 || x >= width || y >= height) continue
    const idx = (y * width + x) * 4
    pixels[idx] = 255; pixels[idx + 1] = 255; pixels[idx + 2] = 255; pixels[idx + 3] = 255
  }
}

function drawRect(pixels, width, height, x0, y0, x1, y1) {
  for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
    for (const y of [Math.floor(y0), Math.floor(y1)]) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const idx = (y * width + x) * 4
      pixels[idx] = 120; pixels[idx + 1] = 200; pixels[idx + 2] = 240; pixels[idx + 3] = 255
    }
  }
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
    for (const x of [Math.floor(x0), Math.ceil(x1)]) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const idx = (y * width + x) * 4
      pixels[idx] = 120; pixels[idx + 1] = 200; pixels[idx + 2] = 240; pixels[idx + 3] = 255
    }
  }
}

// Barycentric triangle fill — adequate for the tiny export buffer.
function fillTriangle(pixels, width, height, a, b, c, color) {
  const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)))
  const maxX = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)))
  const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)))
  const maxY = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)))
  if (maxX < minX || maxY < minY) return
  const denom = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y)
  if (Math.abs(denom) < 1e-6) return
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const l1 = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / denom
      const l2 = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / denom
      const l3 = 1 - l1 - l2
      if (l1 < 0 || l2 < 0 || l3 < 0) continue
      const idx = (y * width + x) * 4
      pixels[idx] = color[0]; pixels[idx + 1] = color[1]; pixels[idx + 2] = color[2]; pixels[idx + 3] = 255
    }
  }
}

function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (m) {
    const n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  return [127, 127, 127]
}

export { boxGeometry } from './geometry.js'
