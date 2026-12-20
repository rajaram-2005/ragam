// Scene hierarchy / layers panel (directive §5).
//
// A controlled inspector for the 3D scene's objects: visibility, lock,
// rename, duplicate, delete and selection, driven by the scene model in
// ../scene.js. It shares the scene source of truth with the viewport, so
// a change here is reflected in the viewport and vice versa.

import React, { useState } from 'react'
import {
  toggleVisibility,
  toggleLock,
  duplicateObject,
  deleteObject,
  reorderObject,
  resetTransform,
  addPrimitive,
  sceneStats,
} from '../scene.js'

const PRIMITIVE_KINDS = ['cube', 'sphere', 'cylinder', 'lathe']

export function LayersPanel({ scene, onSceneChange, selectedId, onSelect }) {
  const stats = sceneStats(scene)
  const [newKind, setNewKind] = useState('cube')

  const handleVisibility = (object) => {
    onSceneChange(toggleVisibility(scene, object.id))
  }
  const handleLock = (object) => {
    onSceneChange(toggleLock(scene, object.id))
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
  const handleReset = (object) => {
    onSceneChange(scene.map((o) => (o.id === object.id ? resetTransform(o) : o)))
  }
  const handleReorder = (object, direction) => {
    const idx = scene.findIndex((o) => o.id === object.id)
    onSceneChange(reorderObject(scene, object.id, idx + direction))
  }
  const handleAddPrimitive = (kind) => {
    const next = addPrimitive(scene, { kind })
    onSceneChange(next)
    onSelect?.(next[next.length - 1].id)
  }

  return (
    <div className="layers-panel">
      <div className="layers-header">
        <span className="layers-title">Objects</span>
        <span className="layers-stats">{stats.visible}/{stats.total} visible · {stats.locked} locked</span>
      </div>
      <div className="layers-add">
        <select
          className="layers-add-kind"
          value={newKind}
          onChange={(event) => setNewKind(event.target.value)}
          aria-label="Primitive type to add"
        >
          {PRIMITIVE_KINDS.map((kind) => (
            <option key={kind} value={kind}>{kind[0].toUpperCase() + kind.slice(1)}</option>
          ))}
        </select>
        <button type="button" className="btn small primary" onClick={() => handleAddPrimitive(newKind)}>+ Add</button>
      </div>
      <ul className="layers-list" role="list">
        {scene.map((object, index) => (
          <li
            key={object.id}
            className={`layers-item ${selectedId === object.id ? 'is-selected' : ''} ${object.visible ? '' : 'is-hidden'}`}
          >
            <div className="layers-reorder">
              <button type="button" className="btn tiny ghost" aria-label={`Move ${object.name} up`} disabled={index === 0} onClick={() => handleReorder(object, -1)}>↑</button>
              <button type="button" className="btn tiny ghost" aria-label={`Move ${object.name} down`} disabled={index === scene.length - 1} onClick={() => handleReorder(object, 1)}>↓</button>
            </div>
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
              <button type="button" className="btn small ghost" onClick={() => handleReset(object)} disabled={object.locked} title={`Reset ${object.name} transform`}>Reset</button>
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

