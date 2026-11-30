// Scene hierarchy / layers panel (directive §5).
//
// A controlled inspector for the 3D scene's objects: visibility, lock,
// rename, duplicate, delete and selection, driven by the scene model in
// ../scene.js. It shares the scene source of truth with the viewport, so
// a change here is reflected in the viewport and vice versa.

import React from 'react'
import {
  toggleVisibility,
  toggleLock,
  renameObject,
  duplicateObject,
  deleteObject,
  sceneStats,
} from '../scene.js'

export function LayersPanel({ scene, onSceneChange, selectedId, onSelect }) {
  const stats = sceneStats(scene)

  const handleVisibility = (object) => {
    onSceneChange(toggleVisibility(scene, object.id))
  }
  const handleLock = (object) => {
    onSceneChange(toggleLock(scene, object.id))
  }
  const handleRename = (object, name) => {
    onSceneChange(renameObject(scene, object.id, name))
  }
  const handleDuplicate = (object) => {
    onSceneChange([...scene, duplicateObject(object)])
  }
  const handleDelete = (object) => {
    const { scene: next, error } = deleteObject(scene, object.id)
    if (error) return error
    if (selectedId === object.id) onSelect?.(null)
    onSceneChange(next)
    return null
  }

  return (
    <div className="layers-panel">
      <div className="layers-header">
        <span className="layers-title">Objects</span>
        <span className="layers-stats">{stats.visible}/{stats.total} visible · {stats.locked} locked</span>
      </div>
      <ul className="layers-list" role="list">
        {scene.map((object) => (
          <li
            key={object.id}
            className={`layers-item ${selectedId === object.id ? 'is-selected' : ''} ${object.visible ? '' : 'is-hidden'}`}
          >
            <button
              type="button"
              className="layers-eye"
              aria-label={object.visible ? `Hide ${object.name}` : `Show ${object.name}`}
              aria-pressed={!object.visible}
              onClick={() => handleVisibility(object)}
            >
              {object.visible ? '👁' : '—'}
            </button>
            <button
              type="button"
              className="layers-lock"
              aria-label={object.locked ? `Unlock ${object.name}` : `Lock ${object.name}`}
              aria-pressed={object.locked}
              onClick={() => handleLock(object)}
            >
              {object.locked ? '🔒' : '🔓'}
            </button>
            <button
              type="button"
              className="layers-name"
              onClick={() => onSelect?.(object.id)}
              title={object.name}
            >
              {object.name}
            </button>
            <div className="layers-actions">
              <button type="button" className="btn small ghost" onClick={() => handleDuplicate(object)} title={`Duplicate ${object.name}`}>Duplicate</button>
              <button type="button" className="btn small ghost" onClick={() => handleDelete(object)} disabled={object.locked} title={object.locked ? 'Locked — cannot delete' : `Delete ${object.name}`}>Delete</button>
            </div>
          </li>
        ))}
        {scene.length === 0 ? <li className="layers-empty">No objects in the scene.</li> : null}
      </ul>
    </div>
  )
}
