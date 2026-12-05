import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { normaliseContactPhone, safeWhatsAppContact } from '../payment-contact.js'
import { Banner, Button, Field } from './ui.jsx'

export default function PaymentContact({ account, initialContact = null }) {
  const owner = account?.role === 'owner'
  const [contact, setContact] = useState(initialContact), [busy, setBusy] = useState(false)
  const [error, setError] = useState(null), [notice, setNotice] = useState('')
  useEffect(() => {
    let active = true
    api.paymentContact().then((value) => { if (active) setContact(value) }).catch((e) => { if (active) setError(e) })
    return () => { active = false }
  }, [])
  const href = contact?.enabled ? safeWhatsAppContact(contact.href) : null
  return <section aria-label="WhatsApp contact">
    <h3>Contact about payment</h3>
    <p>Arrange payment directly with the owner on WhatsApp. This is contact only—not WhatsApp Pay integration, checkout or payment verification. Pricing and usage drafts below remain estimates, not payment demands.</p>
    {error ? <Banner tone="bad" title={error.message} /> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {href ? <a className="btn" href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Contact on WhatsApp ↗</a> : <p>No WhatsApp contact is currently shared.</p>}
    <p className="small">Opens an external service only when you click. No message, account details, usage or payment information are automatically included.</p>
    {owner && contact ? <details><summary>Owner: private contact settings</summary>
      <form key={contact.revision} className="cc-form" onSubmit={async (e) => {
        e.preventDefault(); const data = new FormData(e.currentTarget)
        setBusy(true); setError(null); setNotice('')
        try {
          const enabled = data.get('enabled') === 'on', raw = String(data.get('phone') ?? '')
          const phone = !enabled && !raw.trim() ? '' : normaliseContactPhone(raw)
          const next = await api.savePaymentContact({ expectedRevision: contact.revision, enabled, phone })
          setContact(next); setNotice('Contact settings saved. No message was sent and no payment was enabled.')
        } catch (err) { setError(err) } finally { setBusy(false) }
      }}>
        <Field label="WhatsApp number with country code"><input className="input" name="phone" type="tel" inputMode="tel" maxLength="16" autoComplete="off" defaultValue={contact.phone ?? ''} disabled={busy} /></Field>
        <label><input type="checkbox" name="enabled" defaultChecked={contact.enabled} disabled={busy} /> Share this number with signed-in customers through the contact button</label>
        <p className="small">Use international digits, optionally prefixed by +, without spaces or extensions. The number is private server configuration, not source code; sharing makes it visible to signed-in customers. This does not verify ownership or availability on WhatsApp.</p>
        <Button type="submit" disabled={busy}>Save contact settings</Button>
      </form>
    </details> : null}
  </section>
}
