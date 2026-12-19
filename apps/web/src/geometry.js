// Primitive 3D geometry generators — tiny, dependency-free.
//
// boxGeometry lives in its own module so that code which only needs a
// default shape (the scene seed) does not pull the whole viewport math
// module (camera, projection, picking, gizmos) into the initial bundle.
// The viewport's own math stays in its lazy chunk; this module is small
// enough to load eagerly.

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

/**
 * A UV sphere of the given radius, centred at the origin. Returns the same
 * flat [x,y,z, ...] vertex layout as boxGeometry so the viewport can render
 * both with one code path. `segments` controls latitude/longitude density.
 */
export function sphereGeometry(radius = 1, segments = 16) {
  const v = []
  const indices = []
  for (let y = 0; y <= segments; y++) {
    const theta = (y / segments) * Math.PI
    const sinT = Math.sin(theta)
    const cosT = Math.cos(theta)
    for (let x = 0; x <= segments; x++) {
      const phi = (x / segments) * Math.PI * 2
      v.push(radius * sinT * Math.cos(phi), radius * cosT, radius * sinT * Math.sin(phi))
    }
  }
  const stride = segments + 1
  for (let y = 0; y < segments; y++) {
    for (let x = 0; x < segments; x++) {
      const a = y * stride + x
      const b = a + stride
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  return { vertices: v, indices }
}

/**
 * A cylinder of the given height centred at the origin, with independent top
 * and bottom radii so a cone is `cylinderGeometry(r, 0, h)`. Includes caps.
 */
export function cylinderGeometry(radiusTop = 1, radiusBottom = 1, height = 2, segments = 24) {
  const v = []
  const indices = []
  const half = height / 2
  for (let x = 0; x <= segments; x++) {
    const phi = (x / segments) * Math.PI * 2
    const c = Math.cos(phi)
    const s = Math.sin(phi)
    v.push(radiusTop * c, half, radiusTop * s)
    v.push(radiusBottom * c, -half, radiusBottom * s)
  }
  for (let x = 0; x < segments; x++) {
    const a = x * 2
    const b = a + 1
    const c = a + 2
    const d = a + 3
    indices.push(a, b, c, c, b, d)
  }
  // Caps (a single fan of triangles sharing the centre vertex).
  const topCentre = v.length / 3
  v.push(0, half, 0)
  for (let x = 0; x < segments; x++) {
    indices.push(topCentre, x * 2, x * 2 + 2)
  }
  const bottomCentre = v.length / 3
  v.push(0, -half, 0)
  for (let x = 0; x < segments; x++) {
    indices.push(bottomCentre, x * 2 + 3, x * 2 + 1)
  }
  return { vertices: v, indices }
}

/**
 * A lathe surface: revolve a 2D profile (pairs of [x, y], revolved around the
 * Y axis) through `segments` steps. Handy for vases, bowls and tubes.
 */
export function latheGeometry(profile = [[0, -1], [1, 0], [1, 1]], segments = 24) {
  const v = []
  const indices = []
  const pts = profile.length ? profile : [[0, -1], [1, 0], [1, 1]]
  for (let s = 0; s <= segments; s++) {
    const phi = (s / segments) * Math.PI * 2
    const c = Math.cos(phi)
    const sn = Math.sin(phi)
    for (const [x, y] of pts) {
      v.push(x * c, y, x * sn)
    }
  }
  const stride = pts.length
  for (let s = 0; s < segments; s++) {
    for (let p = 0; p < stride - 1; p++) {
      const a = s * stride + p
      const b = a + stride
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  return { vertices: v, indices }
}
