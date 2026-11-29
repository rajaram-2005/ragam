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
 * @returns {object} a new transform
 */
export function applyGizmo(transform, mode, delta) {
  const next = {
    position: [...(transform.position ?? [0, 0, 0])],
    rotation: [...(transform.rotation ?? [0, 0, 0])],
    scale: [...(transform.scale ?? [1, 1, 1])],
  }
  if (mode === 'move') {
    next.position = add(next.position, delta)
  } else if (mode === 'rotate') {
    // Rotate around Y by the horizontal delta, X by the vertical delta (degrees).
    next.rotation[1] = (next.rotation[1] ?? 0) + (delta[0] * 180) / Math.PI
    next.rotation[0] = (next.rotation[0] ?? 0) - (delta[1] * 180) / Math.PI
  } else if (mode === 'scale') {
    // Scale by 1 + the magnitude of the delta along each axis.
    next.scale = next.scale.map((s, i) => Math.max(0.01, s * (1 + delta[i])))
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
 * A unit box geometry centred at the origin. Six faces, two triangles each —
 * 36 vertices in a flat WebGL-style buffer ([x0,y0,z0, x1,y1,z1, ...]).
 */
export function boxGeometry(half = 1) {
  const h = half
  const v = []
  const face = (a, b, c, d) => { v.push(...a, ...b, ...c, ...a, ...c, ...d) }
  // Front (+Z), Back (-Z), Left (-X), Right (+X), Top (+Y), Bottom (-Y).
  face([-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h])
  face([-h, -h, -h], [-h, h, -h], [h, h, -h], [h, -h, -h])
  face([-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h])
  face([h, -h, -h], [h, h, -h], [h, h, h], [h, -h, h])
  face([-h, h, -h], [-h, h, h], [h, h, h], [h, h, -h])
  face([-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h])
  const indices = Array.from({ length: 36 }, (_, i) => i)
  return { vertices: v, indices }
}
