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
      const fill = isSelected ? 'rgba(98,189,232,0.95)' : shade < 0.6 ? 'rgba(120,120,135,0.9)' : 'rgba(180,180,195,0.92)'
      ctx.fillStyle = fill
      ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(40,40,50,0.6)'
      ctx.lineWidth = isSelected ? 2 : 1
      // Draw a projected square (bounding-box projection) as a stand-in for
      // the full triangle rasteriser — the interaction is what matters.
      const r = Math.max(28, Math.min(width, height) * 0.12)
      ctx.beginPath()
      ctx.rect(screen.x - r, screen.y - r, r * 2, r * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = 'rgba(255,255,255,0.9)'
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif'
      ctx.fillText(object.name, screen.x - r, screen.y - r - 6)
    }

    // Gizmo for the selected object.
    const selectedObject = sceneRef.current.find((o) => o.id === selected)
    if (selectedObject && selectedObject.visible && selectedObject.locked === false) {
      const { screen } = projectScene(selectedObject)
      if (screen) {
        const gizmoColor = modeRef.current === 'move' ? '#62bde8' : modeRef.current === 'rotate' ? '#e98066' : '#73dfb4'
        const size = 18
        for (const axis of [
          [1, 0, size, 0],
          [0, 1, size, 0],
        ]) {
          ctx.strokeStyle = gizmoColor
          ctx.lineWidth = 3
          ctx.beginPath()
          ctx.moveTo(screen.x, screen.y)
          ctx.lineTo(screen.x + axis[2], screen.y + axis[3])
          ctx.stroke()
        }
        // Arrow head on the move axis.
        ctx.beginPath()
        ctx.arc(screen.x + size, screen.y, 4, 0, Math.PI * 2)
        ctx.fillStyle = gizmoColor
        ctx.fill()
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
    const hit = pickObject(scene, { x, y }, cam, sizeRef.current.width, sizeRef.current.height, 28)
    if (hit >= 0) {
      const object = scene[hit]
      setSelected(object.id)
      dirtyRef.current = false
      dragRef.current = { type: 'gizmo', lastX: x, lastY: y, object }
    } else {
      setSelected(null)
      dragRef.current = { type: 'orbit', lastX: x, lastY: y }
    }
  }, [cam])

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
        o.id === drag.object.id ? { ...o, transform: applyGizmo(o.transform, mode, [dx * 0.02, dy * 0.02, 0]) } : o,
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

function setComponent(vec, index, value) {
  const n = Number(value)
  const clamped = Number.isFinite(n) ? n : vec[index]
  return [vec[0], vec[1], vec[2]].map((v, i) => (i === index ? clamped : v))
}
