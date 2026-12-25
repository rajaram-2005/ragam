import React from 'react'
import { Note } from './ui.jsx'
import { INDUSTRY_TASKS } from '../industry-operations.js'

export default function IndustryOperationsPanel({ enabled, onEnabledChange, onStartTask, mediaAvailable = true }) {
  return <section className="industry-ops-card" aria-label="Industry operations copilot">
    <div className="industry-ops-heading">
      <div>
        <strong>Operations Copilot</strong>
        <small>Manufacturing</small>
      </div>
      <label className="industry-ops-toggle">
        <input
          type="checkbox"
          aria-label="Enable manufacturing operations mode"
          checked={Boolean(enabled)}
          onChange={(event) => onEnabledChange?.(event.target.checked)}
        />
        <span>{enabled ? 'On' : 'Off'}</span>
      </label>
    </div>
    <Note terse="External services may charge." label="Details" detail="Use your chosen cloud provider or an optional local model server. External services may charge; approve each transfer and check their terms." />
    {enabled ? <div className="industry-ops-actions">
      {INDUSTRY_TASKS.map((task) => <button key={task.id} className="btn block" type="button" onClick={() => onStartTask?.(task.prompt)}>{task.label}</button>)}
    </div> : <p className="small">Turn on to apply advisory guidance to supported text, image and video requests.</p>}
    <p className="industry-ops-note">Advice only · verify against approved site procedures. {mediaAvailable ? 'Generated media is illustrative, not site evidence. ' : ''}Company Knowledge is used only when available and explicitly approved per Chat request.</p>
  </section>
}
