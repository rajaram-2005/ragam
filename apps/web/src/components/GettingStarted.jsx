import React from 'react'
import { Button, Note } from './ui.jsx'

/** A no-network first-run guide. Its actions open settings or fill a draft only. */
export default function GettingStarted({ providerReady, modelReady, onSettings, onUseExample, onDismiss, hidden = false, modelIndependent = false }) {
  if (modelIndependent) return (
    <section className="getting-started" id="chat-getting-started" aria-labelledby="getting-started-title" hidden={hidden}>
      <header className="getting-started-head">
        <div>
          <p className="getting-started-eyebrow">KLYVARON · MODEL-INDEPENDENT</p>
          <h2 id="getting-started-title">Process information locally</h2>
        </div>
        <Button className="ghost small" type="button" onClick={onDismiss} aria-label="Hide the setup guide">Hide guide</Button>
      </header>
      <Note className="getting-started-intro" terse="Runs on this device. No model, account or network needed." label="Details" detail="Klyvaron’s built-in engine uses deterministic parsing, local retrieval and bounded workflows. No AI model, weights, training, download, provider account or network call is required." />
      <ol className="getting-started-steps">
        <li className="getting-started-step complete"><span className="getting-started-index">01</span><span className="getting-started-copy"><strong>Choose a task and tier</strong><small>Context and workflow limits.</small></span><span className="getting-started-state">LOCAL</span></li>
        <li className="getting-started-step complete"><span className="getting-started-index">02</span><span className="getting-started-copy"><strong>Supply text</strong><small>Text and PDF text.</small></span><span className="getting-started-state">YOUR DATA</span></li>
        <li className="getting-started-step complete"><span className="getting-started-index">03</span><span className="getting-started-copy"><strong>Choose what persists</strong><small>Saved only when you choose.</small></span><span className="getting-started-state">OPT IN</span></li>
      </ol>
      <div className="getting-started-footer"><div><strong>Try an extractive workflow</strong><small>Local text, never sent.</small></div><Button className="ghost" type="button" onClick={onUseExample}>Fill sample text</Button></div>
      <Note className="getting-started-disclosure" terse="Extractive, not generative." label="Details" detail="This engine does not provide learned open-ended language reasoning. It shows its limits and returns source evidence for retrieval tasks." />
    </section>
  )
  return (
    <section className="getting-started" id="chat-getting-started" aria-labelledby="getting-started-title" hidden={hidden}>
      <header className="getting-started-head">
        <div>
          <p className="getting-started-eyebrow">AETHERIS OMNI · QUICK START</p>
          <h2 id="getting-started-title">Your workspace, in three steps</h2>
        </div>
        <Button className="ghost small" type="button" onClick={onDismiss} aria-label="Hide the setup guide">Hide guide</Button>
      </header>
      <Note className="getting-started-intro" terse="Your workspace is local. A cloud model is separate, and billable." label="Details" detail="The app and saved workspace run in your personal installation on this computer. A cloud model is separate: when you send a prompt, the selected provider receives it. Provider API use may incur charges." />
      <ol className="getting-started-steps">
        <li className="getting-started-step complete">
          <span className="getting-started-index">01</span>
          <span className="getting-started-copy"><strong>Understand where things run</strong><small>Nothing is sent or downloaded here.</small></span>
          <span className="getting-started-state">LOCAL APP</span>
        </li>
        <li className={`getting-started-step${providerReady ? ' complete' : ''}`}>
          <span className="getting-started-index">02</span>
          <span className="getting-started-copy"><strong>{providerReady ? 'Provider connection saved' : 'Connect a provider you choose'}</strong><small>{providerReady ? 'Review or re-test it.' : 'Pick a provider or your own endpoint.'}</small></span>
          {!providerReady ? <Button type="button" onClick={onSettings}>Choose a provider</Button> : <span className="getting-started-state">SAVED</span>}
        </li>
        <li className={`getting-started-step${modelReady ? ' complete' : ''}`}>
          <span className="getting-started-index">03</span>
          <span className="getting-started-copy"><strong>{modelReady ? 'Model selected explicitly' : 'Choose an available model'}</strong><small>{modelReady ? 'No automatic fallback.' : 'Choose one after testing.'}</small></span>
          <span className="getting-started-state">{modelReady ? 'SELECTED' : 'YOUR CHOICE'}</span>
        </li>
      </ol>
      <div className="getting-started-footer">
        <div><strong>Want to try the composer?</strong><small>Nothing is sent until you press Send.</small></div>
        <Button className="ghost" type="button" onClick={onUseExample}>Fill a sample prompt</Button>
      </div>
      <Note className="getting-started-disclosure" terse="Nothing here is sent or billed automatically." label="Details" detail="Connection tests contact the provider you select; check its pricing first. Nothing in this guide automatically tests, sends, or bills." />
    </section>
  )
}
