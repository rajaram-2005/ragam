import React from 'react'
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
    <p className="small">External services may charge.</p>
    {enabled ? <div className="industry-ops-actions">
      {INDUSTRY_TASKS.map((task) => <button key={task.id} className="btn block" type="button" onClick={() => onStartTask?.(task.prompt)}>{task.label}</button>)}
    </div> : <p className="small">Turn on to apply advisory guidance to supported text, image and video requests.</p>}
    <p className="industry-ops-note">Advice only · optional local model server · verify against approved site procedures. {mediaAvailable ? 'Generated media is illustrative, not site evidence. ' : ''}Company Knowledge is used only when available and explicitly approved per Chat request.</p>
  </section>
}
