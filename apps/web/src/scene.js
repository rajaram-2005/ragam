// 3D scene hierarchy model — pure, testable (directive §5).
//
// The Image Studio workspace needs layers and a scene hierarchy: the objects
// in the 3D scene must be visible, selectable, renameable, lockable and
// reorderable, and the hierarchy must be inspectable. The scene is a flat
// list of objects (the viewport's model); these functions operate on it
// immutably so the layers panel and the viewport share one source of truth.

import { boxGeometry } from './geometry.js'

let uid = 0
const nextObjectId = () => `object-${++uid}`

/**
 * Create a scene object.
 *
 * @param {object} opts
 * @param {string} opts.name
 * @param {[number,number,number]} [opts.position]
 * @param {[number,number,number]} [opts.rotation] degrees
 * @param {[number,number,number]} [opts.scale]
 * @param {object} [opts.geometry]
 */
export function createObject({ name = 'Object', position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1], geometry = null }) {
  return {
    id: nextObjectId(),
    name,
    transform: { position, rotation, scale },
    geometry,
    visible: true,
    locked: false,
  }
}

/**
 * Add an object to a scene, optionally at a given index.
 */
export function addObject(scene, object, index = null) {
  const next = [...scene]
  if (index == null || index < 0 || index > next.length) next.push(object)
  else next.splice(index, 0, object)
  return next
}

/**
 * Remove an object from a scene by id.
 */
export function removeObject(scene, objectId) {
  return scene.filter((object) => object.id !== objectId)
}

/**
 * Rename an object by id. Returns the scene unchanged if the object is
 * not found.
 */
export function renameObject(scene, objectId, name) {
  return scene.map((object) => (object.id === objectId ? { ...object, name: String(name) || object.name } : object))
}

/**
 * Toggle an object's visibility. A hidden object is not rendered or picked.
 */
export function toggleVisibility(scene, objectId) {
  return scene.map((object) => (object.id === objectId ? { ...object, visible: !object.visible } : object))
}

/**
 * Toggle an object's lock. A locked object cannot be transformed or deleted.
 */
export function toggleLock(scene, objectId) {
  return scene.map((object) => (object.id === objectId ? { ...object, locked: !object.locked } : object))
}

/**
 * Find the selected object's id in a scene, given a current selection.
 */
export function findSelectedIndex(scene, objectId) {
  return scene.findIndex((object) => object.id === objectId)
}

/**
 * Move an object to a new position in the hierarchy (layer order).
 */
export function reorderObject(scene, objectId, newIndex) {
  const from = findSelectedIndex(scene, objectId)
  if (from === -1) return scene
  const next = [...scene]
  const [moved] = next.splice(from, 1)
  const clamped = Math.max(0, Math.min(next.length, newIndex))
  next.splice(clamped, 0, moved)
  return next
}

/**
 * Duplicate an object with a new id and a small offset, returning the new
 * object. Used by the "Duplicate" secondary action.
 */
export function duplicateObject(object, offset = [1, 0, 0]) {
  return {
    ...object,
    id: nextObjectId(),
    name: `${object.name} copy`,
    transform: {
      position: [object.transform.position[0] + offset[0], object.transform.position[1] + offset[1], object.transform.position[2] + offset[2]],
      rotation: [...object.transform.rotation],
      scale: [...object.transform.scale],
    },
    visible: true,
    locked: false,
  }
}

/**
 * Delete an object, refusing if it is locked. Returns { scene, error }.
 */
export function deleteObject(scene, objectId) {
  const object = scene.find((o) => o.id === objectId)
  if (object?.locked) {
    return { scene, error: `"${object.name}" is locked and cannot be deleted.` }
  }
  return { scene: removeObject(scene, objectId), error: null }
}

/**
 * Given a scene and a currently-selected id, return the id of the next object
 * so callers can keep a useful active selection after a delete. Wraps around
 * the list; returns null when the scene is empty.
 */
export function selectNext(scene, id) {
  if (!scene.length) return null
  const idx = scene.findIndex((o) => o.id === id)
  const next = scene[(idx + 1) % scene.length]
  return next.id
}

/**
 * Summary statistics for a scene, used by the layers panel header.
 */
export function sceneStats(scene) {
  return {
    total: scene.length,
    visible: scene.filter((o) => o.visible).length,
    locked: scene.filter((o) => o.locked).length,
  }
}

/**
 * Reset an object's transform to the identity (no position/rotation/scale).
 * Used by the viewport "Reset transform" control; the original object is
 * returned unchanged if it is missing.
 */
export function resetTransform(object) {
  if (!object) return object
  return { ...object, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } }
}

/**
 * Append a new primitive to the scene. Native HSG only renders box primitives,
 * so every primitive here carries box geometry; `kind` is used only to name the
 * object. Returns a new scene array (never mutates the input).
 */
export function addPrimitive(scene, { kind = 'cube', name, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1], geometry } = {}) {
  const object = createObject({
    name: name ?? `${kind[0].toUpperCase()}${kind.slice(1)}`,
    position,
    rotation,
    scale,
    geometry: geometry ?? boxGeometry(1),
  })
  return addObject(scene, object)
}
