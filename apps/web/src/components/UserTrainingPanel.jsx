import React from 'react'
import { Panel } from './ui.jsx'

/** Legacy export kept for older integrations; the active product has no model-training panel. */
export default function UserTrainingPanel() {
  return <Panel title="Model training is not part of Klyvaron tiers">
    <p className="small">Profiles, not trained models.</p>
    <p className="small">Knowledge and memory are account-local.</p>
    <p className="small">Memory is never used to train weights.</p>
  </Panel>
}
