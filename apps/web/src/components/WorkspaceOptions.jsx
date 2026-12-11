import React, { useState } from 'react'
import { TELEGRAM_SUPPORT } from '../support-identity.js'
import { Banner, Button, Field } from './ui.jsx'
import { normalizeWorkspaceOptions, telegramContactHref } from '../workspace-options.js'

export default function WorkspaceOptions({ value, onSave }) {
  const [telegram, setTelegram] = useState(value.telegram)
  const [companyEnabled, setCompanyEnabled] = useState(value.companyEnabled)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const href = telegramContactHref(value.telegram)
  return <section className="panel" aria-label="Private workspace and owner contact">
    <div className="panel-body">
      <p><strong>Private workspace on your device.</strong> No company server, enrollment or VPN is required. Contacting the app owner does not give them access to your workspace.</p>
      <a className="btn" href={TELEGRAM_SUPPORT.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Ask Ragam bot on Telegram ↗</a>
      <p className="small">Ragam · @{TELEGRAM_SUPPORT.username}. Optional external bot; replies require its owner-operated service to be running. No enquiry text or workspace data is attached to this link. Availability has not been live-verified here.</p>
      {href ? <>
        <a className="btn" href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Contact owner on Telegram ↗</a>
        <p className="small">Destination: @{value.telegram}. Opens Telegram only when clicked. No chats, files, credentials, usage data or message text are attached. Telegram and the recipient receive what you choose to send there; Ragam does not read their replies.</p>
      </> : <p className="small">Owner contact is not configured. Add the owner's public Telegram username below; no bot token is needed.</p>}
      <details><summary>Workspace preferences</summary>
        <form aria-label="Workspace preferences" onSubmit={event => {
          event.preventDefault(); setError(''); setNotice('')
          try {
            onSave(normalizeWorkspaceOptions({ telegram, companyEnabled }))
            setNotice('Workspace preferences saved in this browser. No message was sent.')
          } catch (failure) { setError(failure?.message ?? 'Workspace preferences could not be saved.') }
        }}>
          <Field label="Owner's public Telegram username" hint="Use the address supplied by the app owner. A bot username or personal username is supported. Leave blank to remove the link. Never enter a bot token.">
            <input aria-label="Owner's public Telegram username" className="input" type="text" maxLength={33} autoComplete="off" spellCheck={false} value={telegram} onChange={event => { setTelegram(event.target.value); setNotice('') }} placeholder="@owner_username" />
          </Field>
          <label><input type="checkbox" checked={companyEnabled} onChange={event => { setCompanyEnabled(event.target.checked); setNotice('') }} /> Show optional shared-company connector (advanced)</label>
          <p className="small">Off by default. This is separate from your private workspace and owner contact. Showing it does not connect or enroll you. Hiding it does not delete an existing connection; disconnect within the shared-company screen first if needed.</p>
          <p className="small">These preferences stay in this browser, are not synced to other devices and are not part of workspace backups. The username is public contact information, not a verified identity.</p>
          {error ? <Banner tone="bad" title={error} /> : null}
          {notice ? <p role="status">{notice}</p> : null}
          <Button type="submit">Save workspace preferences</Button>
        </form>
      </details>
    </div>
  </section>
}
