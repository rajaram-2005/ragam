import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
// Lite, Pro and Max are capability/resource profiles of the same deterministic engine.
// They do not select, download, train, or require model weights.
//
// Quiet by default: the tier table is the useful part, so that is what opens. The
// engine wording below it is complete but folded away behind "How this works".
export default function KlyvaronTiers() {
  const [view, setView] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let active = true
    api.klyvaron()
      .then((result) => { if (active) setView(result) })
      .catch((cause) => { if (active) setError(cause.message) })
    return () => { active = false }
  }, [])

  if (error && !view) return <p className="small" role="status">Klyvaron profiles: {error}</p>
  if (!view) return <p className="small" role="status">Klyvaron capability profiles — loading.</p>

  const profiles = view.modelIndependentProcessor?.profiles ?? {}
  return <details className="klyvaron-tiers context-section">
    <summary>Klyvaron tiers</summary>
    {error ? <p className="small" role="alert">{error}</p> : null}
    <div className="table-wrap">
      <table className="small" aria-label="Klyvaron tier capability profiles">
        <thead><tr>
          <th scope="col">Tier</th><th scope="col">Context capacity</th>
          <th scope="col">Processing depth</th><th scope="col">Memory budget</th>
          <th scope="col">Task orchestration</th><th scope="col">Resource class</th>
        </tr></thead>
        <tbody>{['lite', 'pro', 'max'].map((id) => {
          const profile = profiles[id]
          if (!profile) return null
          const depth = profile.processingDepth ?? profile.maxTasks
          return <tr key={id}>
            <th scope="row">{profile.label ?? id}</th>
            <td>{Number(profile.contextChars).toLocaleString()} chars</td>
            <td>≤ {depth}</td>
            <td>{profile.maxMemoryItems} items</td>
            <td>{profile.parallelTasks}</td>
            <td>{profile.resourceClass}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
    <p className="small">Same engine at every tier · model used: no · weights used: no · network used: no.</p>
    <p className="small">Memory changes only when you save or remember.</p>
  </details>
}
