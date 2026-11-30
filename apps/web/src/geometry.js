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
