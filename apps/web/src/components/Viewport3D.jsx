// Interactive 3D viewport (directive §11).
//
// A real canvas renderer with orbit/pan/zoom, object selection, transform
// gizmos (move/rotate/scale), a grid + axes, and a transform panel. The
// math lives in ../viewport.js so it stays testable; this component owns the
// scene state and the DOM/canvas interaction.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cameraFromSpherical,
  projectPoint,
  pickObject,
  transformVertices,
  applyGizmo,
  worldGrid,
  worldAxes,
  boxGeometry,
  add,
  scale,
} from '../viewport.js'

let idCounter = 0
const nextId = () => `object-${++idCounter}`

const DEFAULT_SCENE = [
  {
    id: nextId(),
    name: 'Cube',
    transform: { position: [0, 1, 0], rotation: [20, 30, 0], scale: [1, 1, 1] },
    geometry: boxGeometry(1),
    visible: true,
    locked: false,
  },
]

const GIZMO_MODES = ['move', 'rotate', 'scale']

export function Viewport3D({ scene, onSceneChange, onCommit, mode, onModeChange, showGrid = true, showAxes = true }) {
  const canvasRef = useRef(null)
  const sceneRef = useRef(scene)
  const cameraRef = useRef({ yaw: 0.6, pitch: 0.45, distance: 10, target: [0, 1, 0] })
  const modeRef = useRef(mode)
  const [selected, setSelected] = useState(scene[0]?.id ?? null)
  const [showGridState, setShowGridState] = useState(showGrid)
  const [showAxesState, setShowAxesState] = useState(showAxes)
  const dragRef = useRef(null) // { type, lastX, lastY, gizmo, axis }
  const dirtyRef = useRef(false) // true when a gizmo drag modified the scene
  const sizeRef = useRef({ width: 640, height: 420 })

  useEffect(() => { sceneRef.current = scene }, [scene])
  useEffect(() => { modeRef.current = mode }, [mode])
  useEffect(() => { setShowGridState(showGrid) }, [showGrid])
  useEffect(() => { setShowAxesState(showAxes) }, [showAxes])

  const camera = cameraRef.current
  const cam = () => cameraFromSpherical(cameraRef.current)

  const render = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const { width, height } = sizeRef.current
    canvas.width = width
    canvas.height = height
    ctx.clearRect(0, 0, width, height)

    const view = cam()
    const light = [0.4, 0.9, 0.6]

    const projectScene = (object) => {
      const world = transformVertices(object.geometry.vertices, object.transform)
      const center = transformVertices([0, 0, 0], object.transform)
      // Simple shading by facing: use the object's up-facing normal vs light.
      const up = [0, 1, 0]
      const dotp = up[0] * light[0] + up[1] * light[1] + up[2] * light[2]
      const shade = 0.45 + Math.max(0, dotp) * 0.55
      const screen = projectPoint(center, view, width, height)
      return { screen, shade, world }
    }

    // Grid and axes first.
    if (showGridState) {
      ctx.strokeStyle = 'rgba(127,127,127,0.22)'
      ctx.lineWidth = 1
      for (const line of worldGrid(24, 24)) {
        const a = projectPoint(line.a, view, width, height)
        const b = projectPoint(line.b, view, width, height)
        if (!a || !b) continue
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
    }
    if (showAxesState) {
      for (const axis of worldAxes(6)) {
        const a = projectPoint(axis.a, view, width, height)
        const b = projectPoint(axis.b, view, width, height)
        if (!a || !b) continue
        ctx.strokeStyle = axis.color
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
    }

    // Draw each object, back-to-front by camera depth.
    const drawn = sceneRef.current
      .filter((o) => o.visible)
      .map((o) => {
        const { screen, shade } = projectScene(o)
        return { object: o, screen, shade }
      })
      .filter((o) => o.screen)
      .sort((a, b) => b.screen.depth - a.screen.depth)

    for (const { object, screen, shade } of drawn) {
      const isSelected = object.id === selected
      drawObjectGeometry(ctx, object, view, width, height, light, isSelected)
      ctx.fillStyle = isSelected ? 'rgba(255,255,255,0.95)' : 'rgba(235,238,245,0.85)'
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif'
      ctx.fillText(object.name, screen.x - 20, screen.y - 28)
    }

    // Gizmo for the selected object: one handle per world axis (X/Y/Z) so a
    // drag can be constrained to a single axis.
    const selectedObject = sceneRef.current.find((o) => o.id === selected)
    if (selectedObject && selectedObject.visible && selectedObject.locked === false) {
      const { screen, world } = projectScene(selectedObject)
      if (screen) {
        const { tips } = gizmoHandleTips(selectedObject, view, width, height)
        const axes = { x: '#e98066', y: '#62bde8', z: '#73dfb4' }
        for (const tip of tips) {
          ctx.strokeStyle = axes[tip.axis]
          ctx.lineWidth = 3
          ctx.beginPath()
          ctx.moveTo(screen.x, screen.y)
          ctx.lineTo(tip.x, tip.y)
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(tip.x, tip.y, 5, 0, Math.PI * 2)
          ctx.fillStyle = axes[tip.axis]
          ctx.fill()
        }
        const mode = modeRef.current
        const gizmoColor = mode === 'move' ? '#62bde8' : mode === 'rotate' ? '#e98066' : '#73dfb4'
        ctx.beginPath()
        ctx.arc(screen.x, screen.y, 8, 0, Math.PI * 2)
        ctx.strokeStyle = gizmoColor
        ctx.lineWidth = 2
        ctx.stroke()
      }
    }
  }, [selected, showGridState, showAxesState])

  // Redraw on state changes and during drag.
  useEffect(() => { render() }, [render, scene, camera])
  useEffect(() => { render() }, [scene])

  const updateCamera = useCallback((next) => {
    Object.assign(cameraRef.current, next)
    render()
  }, [render])

  const handlePointerDown = useCallback((event) => {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const scene = sceneRef.current
    const cam = cam()
    // If an object is already selected, a click on one of its gizmo axis
    // handles starts an axis-constrained transform drag.
    const currentSelected = scene.find((o) => o.id === selected)
    if (currentSelected && currentSelected.visible && !currentSelected.locked) {
      const { screen, tips } = gizmoHandleTips(currentSelected, cam, sizeRef.current.width, sizeRef.current.height)
      if (screen) {
        for (const tip of tips) {
          if (Math.hypot(tip.x - x, tip.y - y) <= 9) {
            dirtyRef.current = false
            dragRef.current = { type: 'gizmo', lastX: x, lastY: y, object: currentSelected, axis: tip.axis }
            return
          }
        }
      }
    }
    const hit = pickObject(scene, { x, y }, cam, sizeRef.current.width, sizeRef.current.height, 28)
    if (hit >= 0) {
      const object = scene[hit]
      setSelected(object.id)
      dirtyRef.current = false
      dragRef.current = { type: 'gizmo', lastX: x, lastY: y, object, axis: null }
    } else {
      setSelected(null)
      dragRef.current = { type: 'orbit', lastX: x, lastY: y }
    }
  }, [cam, selected])

  const handlePointerMove = useCallback((event) => {
    const drag = dragRef.current
    if (!drag) return
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    if (drag.type === 'orbit') {
      const dx = x - drag.lastX
      const dy = y - drag.lastY
      drag.lastX = x
      drag.lastY = y
      updateCamera({ yaw: cameraRef.current.yaw - dx * 0.01, pitch: cameraRef.current.pitch - dy * 0.01 })
    } else if (drag.type === 'gizmo') {
      const dx = x - drag.lastX
      const dy = y - drag.lastY
      drag.lastX = x
      drag.lastY = y
      const mode = modeRef.current
      const scene = sceneRef.current.map((o) =>
        o.id === drag.object.id ? { ...o, transform: applyGizmo(o.transform, mode, [dx * 0.02, dy * 0.02, 0], drag.axis) } : o,
      )
      sceneRef.current = scene
      onSceneChange?.(scene)
      dirtyRef.current = true
      render()
    }
  }, [updateCamera, onSceneChange, render])

  const handlePointerUp = useCallback(() => {
    if (dirtyRef.current) {
      dirtyRef.current = false
      onCommit?.()
    }
    dragRef.current = null
  }, [onCommit])

  const handleWheel = useCallback((event) => {
    event.preventDefault()
    const factor = event.deltaY < 0 ? 0.9 : 1.1
    updateCamera({ distance: Math.max(2, Math.min(60, cameraRef.current.distance * factor)) })
  }, [updateCamera])

  // Export the current render as a PNG. The canvas holds the real rendered
  // scene, so the downloaded file is the actual viewport output.
  const exportRender = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    render()
    const dataUrl = canvas.toDataURL('image/png')
    const link = document.createElement('a')
    link.href = dataUrl
    link.download = `klyvaron-scene-${Date.now()}.png`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }, [render])

  // Resize observer keeps the projection in sync with the canvas.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect
      sizeRef.current = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) }
      render()
    })
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [render])

  // Keyboard shortcuts for camera control.
  useEffect(() => {
    const onKey = (event) => {
      if (event.target.tagName === 'TEXTAREA' || event.target.tagName === 'INPUT') return
      const step = event.shiftKey ? 0.15 : 1
      if (event.key === 'ArrowLeft') updateCamera({ yaw: cameraRef.current.yaw - 0.05 * step })
      if (event.key === 'ArrowRight') updateCamera({ yaw: cameraRef.current.yaw + 0.05 * step })
      if (event.key === 'ArrowUp') updateCamera({ pitch: cameraRef.current.pitch - 0.05 * step })
      if (event.key === 'ArrowDown') updateCamera({ pitch: cameraRef.current.pitch + 0.05 * step })
      if (event.key === '0' || event.key === 'Home') updateCamera({ yaw: 0.6, pitch: 0.45, distance: 10 })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [updateCamera])

  const selectedObject = scene.find((o) => o.id === selected)

  return (
    <div className="viewport3d">
      <canvas
        ref={canvasRef}
        className="viewport3d-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onWheel={handleWheel}
        aria-label="3D viewport — drag to orbit, scroll to zoom"
      />
      <div className="viewport3d-toolbar">
        <div className="viewport3d-tools" role="group" aria-label="Transform tools">
          {GIZMO_MODES.map((m) => (
            <button
              key={m}
              type="button"
              className={`btn view-tool ${mode === m ? 'is-active' : ''}`}
              aria-pressed={mode === m}
              title={`${m[0].toUpperCase()}${m.slice(1)} transform`}
              onClick={() => onModeChange?.(m)}
            >
              <span aria-hidden="true">{m[0].toUpperCase()}</span>
            </button>
          ))}
        </div>
        <div className="viewport3d-view" role="group" aria-label="View controls">
          <button type="button" className="btn view-tool" title="Reset camera" onClick={() => updateCamera({ yaw: 0.6, pitch: 0.45, distance: 10 })}>Reset</button>
          <button type="button" className="btn view-tool" aria-pressed={showGridState} onClick={() => setShowGridState((v) => !v)}>Grid</button>
          <button type="button" className="btn view-tool" aria-pressed={showAxesState} onClick={() => setShowAxesState((v) => !v)}>Axes</button>
          <button type="button" className="btn view-tool" title="Export the current render as a PNG" onClick={exportRender}>Export</button>
        </div>
      </div>
      {selectedObject ? (
        <div className="viewport3d-inspector">
          <div className="viewport3d-name">{selectedObject.name}</div>
          <div className="viewport3d-transforms">
            <label>
              <span>Position</span>
              {selectedObject.transform.position.map((v, i) => (
                <input
                  key={i}
                  type="number"
                  className="viewport3d-input"
                  value={Number(v.toFixed(2))}
                  step="0.1"
                  aria-label={`${selectedObject.name} position ${['x', 'y', 'z'][i]}`}
                  onChange={(event) => updateObjectTransform(selectedObject, { position: setComponent(selectedObject.transform.position, i, event.target.value) })}
                />
              ))}
            </label>
            <label>
              <span>Rotation</span>
              {selectedObject.transform.rotation.map((v, i) => (
                <input
                  key={i}
                  type="number"
                  className="viewport3d-input"
                  value={Number(v.toFixed(1))}
                  step="1"
                  aria-label={`${selectedObject.name} rotation ${['x', 'y', 'z'][i]}`}
                  onChange={(event) => updateObjectTransform(selectedObject, { rotation: setComponent(selectedObject.transform.rotation, i, event.target.value) })}
                />
              ))}
            </label>
            <label>
              <span>Scale</span>
              {selectedObject.transform.scale.map((v, i) => (
                <input
                  key={i}
                  type="number"
                  className="viewport3d-input"
                  value={Number(v.toFixed(2))}
                  step="0.1"
                  min="0.01"
                  aria-label={`${selectedObject.name} scale ${['x', 'y', 'z'][i]}`}
                  onChange={(event) => updateObjectTransform(selectedObject, { scale: setComponent(selectedObject.transform.scale, i, Math.max(0.01, Number(event.target.value))) })}
                />
              ))}
            </label>
          </div>
        </div>
      ) : (
        <div className="viewport3d-empty">Drag the scene to orbit · scroll to zoom · click an object to select</div>
      )}
    </div>
  )

  function updateObjectTransform(object, patch) {
    const next = scene.map((o) => (o.id === object.id ? { ...o, transform: { ...o.transform, ...patch } } : o))
    onSceneChange?.(next)
    onCommit?.(next)
  }
}

/**
 * Rasterise one object's geometry onto a 2D canvas using the same projection
 * math as the viewport. Each triangle is shaded by its world normal, so the
 * render is real geometry rather than a placeholder square.
 */
function drawObjectGeometry(ctx, object, view, width, height, light, selected) {
  const vertices = object.geometry?.vertices
  if (!vertices || vertices.length === 0) return
  const world = transformVertices(vertices, object.transform)
  const projected = []
  for (let i = 0; i < world.length; i += 3) {
    projected.push(projectPoint([world[i], world[i + 1], world[i + 2]], view, width, height))
  }
  const indices = object.geometry.indices ?? range(world.length / 3)
  const base = selected ? [120, 200, 240] : [150, 158, 176]
  // Back-to-front within the object for correct overlap.
  const order = []
  for (let t = 0; t < indices.length; t += 3) order.push(t)
  order.sort((a, b) => faceDepth(world, indices, b) - faceDepth(world, indices, a))
  ctx.strokeStyle = selected ? 'rgba(255,255,255,0.85)' : 'rgba(30,32,40,0.55)'
  ctx.lineWidth = selected ? 1.5 : 0.75
  for (const t of order) {
    const ia = indices[t]
    const ib = indices[t + 1]
    const ic = indices[t + 2]
    const pa = projected[ia]
    const pb = projected[ib]
    const pc = projected[ic]
    if (!pa || !pb || !pc) continue
    const n = normalWorld(world, ia, ib, ic)
    const lambert = Math.abs(n[0] * light[0] + n[1] * light[1] + n[2] * light[2])
    const shade = 0.35 + 0.65 * Math.max(0, lambert)
    ctx.fillStyle = `rgb(${Math.round(base[0] * shade)},${Math.round(base[1] * shade)},${Math.round(base[2] * shade)})`
    ctx.beginPath()
    ctx.moveTo(pa.x, pa.y)
    ctx.lineTo(pb.x, pb.y)
    ctx.lineTo(pc.x, pc.y)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
}

function range(n) {
  return Array.from({ length: n }, (_, i) => i)
}

/**
 * Screen-space positions of the three gizmo handles (X/Y/Z axes) for an
 * object, plus the object's centre. Shared by the renderer and the pointer
 * hit-test so a drag can be constrained to whichever axis handle was grabbed.
 */
function gizmoHandleTips(object, view, width, height) {
  const center = transformVertices([0, 0, 0], object.transform ?? {})
  const screen = projectPoint(center, view, width, height)
  if (!screen) return { screen: null, tips: [] }
  const handleLen = 34
  const axes = ['x', 'y', 'z']
  const tips = []
  for (const axis of axes) {
    const dir = axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1]
    const tip = projectPoint(add(center, scale(dir, handleLen / 10)), view, width, height)
    if (tip) tips.push({ axis, x: tip.x, y: tip.y })
  }
  return { screen, tips }
}

function vecSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
function vecCross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }

function normalWorld(world, ia, ib, ic) {
  const a = [world[ia * 3], world[ia * 3 + 1], world[ia * 3 + 2]]
  const b = [world[ib * 3], world[ib * 3 + 1], world[ib * 3 + 2]]
  const c = [world[ic * 3], world[ic * 3 + 1], world[ic * 3 + 2]]
  const n = vecCross(vecSub(b, a), vecSub(c, a))
  const len = Math.hypot(n[0], n[1], n[2]) || 1
  return [n[0] / len, n[1] / len, n[2] / len]
}

function faceDepth(world, indices, t) {
  const ia = indices[t]
  return (world[ia * 3 + 2] + world[indices[t + 1] * 3 + 2] + world[indices[t + 2] * 3 + 2]) / 3
}

function setComponent(vec, index, value) {
  const n = Number(value)
  const clamped = Number.isFinite(n) ? n : vec[index]
  return [vec[0], vec[1], vec[2]].map((v, i) => (i === index ? clamped : v))
}
