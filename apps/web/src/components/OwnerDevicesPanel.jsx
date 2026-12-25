import React, { useEffect, useMemo, useState } from 'react'
import { Note } from './ui.jsx'
import { api } from '../api.js'
import { buildOwnerPresence } from '../devices.js'
import { readThread, appendMessage } from '../owner-chat.js'

// Local-first owner + connected-devices presence and chat scaffold for ChatArea.
// The owner identity is anchored to the Universal API key (identification only).
// No new endpoints are used (the existing /api/api-keys route is read-only here);
// messages are stored locally and text-only. Live cross-device transport is out
// of scope for this increment.
export default function OwnerDevicesPanel({ account, apiClient = api }) {
  const [apiKeys, setApiKeys] = useState([])
  const [selectedPeerId, setSelectedPeerId] = useState(null)
  const [draft, setDraft] = useState('')
  const [thread, setThread] = useState([])
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    apiClient.apiKeys()
      .then((data) => { if (active) setApiKeys(Array.isArray(data?.keys) ? data.keys : []) })
      .catch(() => { if (active) setApiKeys([]) })
    return () => { active = false }
  }, [apiClient])

  const presence = useMemo(() => buildOwnerPresence({ account, apiKeys }), [account, apiKeys])
  const { owner, device, universalKey, peers } = presence ?? {}
  const selectedPeer = peers?.find((p) => p.id === selectedPeerId) ?? peers?.[0]

  useEffect(() => {
    if (!owner || !selectedPeer) { setThread([]); return }
    setThread(readThread({ ownerId: owner.id, peerId: selectedPeer.id }))
  }, [selectedPeer, owner?.id])

  if (!presence) return null

  const send = (event) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text || !selectedPeer) return
    const stored = appendMessage({
      ownerId: owner.id,
      peerId: selectedPeer.id,
      text,
      fromLabel: device ? 'This device' : owner.label,
    })
    if (!stored) {
      setNotice('Could not save this message locally.')
      return
    }
    setDraft('')
    setNotice('')
    setThread(readThread({ ownerId: owner.id, peerId: selectedPeer.id }))
  }

  return (
    <section className="chat-sidebar-card" aria-label="Owner and connected devices">
      <h3 className="chat-sidebar-title">Owner &amp; devices</h3>
      <dl className="owner-device-meta">
        <div><dt>Owner</dt><dd>{owner.label} <span className="muted">({owner.role} · {owner.mode})</span></dd></div>
        <div><dt>Device</dt><dd>{device ? device.subtitle : <span className="muted">unknown</span>}</dd></div>
        <div><dt>Universal key</dt><dd>{universalKey ? <code>{universalKey.prefix}</code> : <span className="muted">none issued</span>}</dd></div>
      </dl>
      <Note terse="Stored on this device. Key is not for billing." label="Details" detail="Local-first owner chat. Messages are stored only on this device (text only). The Universal API key identifies the owner; it is not used for billing." />
      <div className="owner-peer-list" role="tablist" aria-label="Chat peers">
        {peers.map((peer) => (
          <button
            key={peer.id}
            type="button"
            role="tab"
            aria-selected={peer.id === selectedPeer.id}
            className={`owner-peer${peer.id === selectedPeer.id ? ' selected' : ''}`}
            onClick={() => setSelectedPeerId(peer.id)}
          >
            {peer.label} <span className="muted">{peer.kind}</span>
          </button>
        ))}
      </div>
      <div className="owner-thread" aria-label={`Chat with ${selectedPeer?.label ?? 'peer'}`}>
        {thread.length === 0
          ? <p className="small muted">No messages yet with {selectedPeer?.label}.</p>
          : thread.map((m) => (
            <div key={m.id} className="owner-message">
              <span className="owner-message-from">{m.fromLabel}</span>
              <p>{m.text}</p>
            </div>
          ))}
      </div>
      <form className="owner-chat-form" onSubmit={send}>
        <textarea
          className="owner-chat-input"
          value={draft}
          placeholder={`Message ${selectedPeer?.label ?? 'peer'}…`}
          onChange={(e) => setDraft(e.target.value)}
          rows={2}
        />
        <button type="submit" className="button small" disabled={!draft.trim()}>Send</button>
      </form>
      {notice ? <p className="small" role="status">{notice}</p> : null}
    </section>
  )
}
