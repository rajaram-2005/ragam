import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { manualAmountPaise, manualPaymentState } from '../manual-upi.js'
import { Banner, Button, Field } from './ui.jsx'

function pngBase64(file) {
  if (!file || !file.size) return Promise.resolve(undefined)
  if (file.type !== 'image/png' || file.size > 512 * 1024) return Promise.reject(new Error('Upload a PNG QR image at most 512 KiB.'))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('Could not read the QR image.'))
    reader.readAsDataURL(file)
  })
}
export default function ManualUpiPayments({ account, initialSettings = null, initialClaims = null }) {
  const owner = account?.role === 'owner'
  const [settings, setSettings] = useState(initialSettings), [page, setPage] = useState(initialClaims)
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [notice, setNotice] = useState('')
  const refresh = async () => { const [s, p] = await Promise.all([api.manualUpi(), api.manualUpiClaims()]); setSettings(s); setPage(p) }
  useEffect(() => {
    let active = true
    Promise.all([api.manualUpi(), api.manualUpiClaims()]).then(([s, p]) => { if (active) { setSettings(s); setPage(p) } }).catch((e) => { if (active) setError(e) })
    return () => { active = false }
  }, [])
  const act = async (fn, message) => {
    setBusy(true); setError(null); setNotice('')
    try { await fn(); await refresh(); setNotice(message) }
    catch (e) { setError(e) }
    finally { setBusy(false) }
  }
  return <section aria-label="Manual UPI payments">
    <h3>Manual UPI payments</h3>
    <Banner tone="warn" title="No automatic payment confirmation">A transaction reference or screenshot is only a claim. The owner must independently check the bank account. No invoice is automatically settled and no balance or model access is credited.</Banner>
    {error ? <Banner tone="bad" title={error.message} /> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {settings?.enabled ? <>
      <p>Configured recipient: <strong>{settings.recipientName}</strong>. Verify the actual recipient shown by your bank/UPI app before paying. The app has not verified this QR or recipient.</p>
      <img src={`/api/billing/manual-upi/qr?revision=${settings.revision}`} alt="Owner-configured UPI payment QR; verify the recipient in your banking app" width="280" style={{ maxWidth: '100%', height: 'auto' }} />
      <p className="small">Pay only a separately agreed amount. The token-usage draft below is not a payment demand. Then submit the bank reference for manual review.</p>
      <form className="cc-form" onSubmit={(e) => {
        e.preventDefault(); const form = e.currentTarget, data = new FormData(form)
        void act(async () => { await api.claimManualUpi({ amountPaise: manualAmountPaise(data.get('amount')), reference: data.get('reference'), expectedRevision: settings.revision }); form.reset() }, 'Payment claim submitted — pending owner bank verification, not marked paid.')
      }}>
        <Field label="Amount already paid (INR)"><input className="input" name="amount" type="text" inputMode="decimal" placeholder="0.00" maxLength="10" required disabled={busy} /></Field>
        <Field label="Bank transaction reference / UTR"><input className="input" name="reference" required minLength="8" maxLength="40" pattern="[A-Za-z0-9]{8,40}" autoComplete="off" disabled={busy} /></Field>
        <Button type="submit" disabled={busy}>Submit payment claim (not confirmation)</Button>
      </form>
    </> : <p>Manual UPI instructions are not enabled. Do not send a payment based on this application yet.</p>}
    {owner && settings ? <details><summary>Owner: private UPI QR settings</summary>
      <form className="cc-form" key={settings.revision} onSubmit={(e) => {
        e.preventDefault(); const data = new FormData(e.currentTarget)
        void act(async () => api.configureManualUpi({ expectedRevision: settings.revision, enabled: data.get('enabled') === 'on', recipientName: data.get('recipient'), qrBase64: await pngBase64(data.get('qr')) }), 'Manual UPI settings saved privately. No bank or gateway connection was created.')
      }}>
        <Field label="Recipient display name"><input className="input" name="recipient" defaultValue={settings.recipientName} required maxLength="120" disabled={busy} /></Field>
        <Field label="Private payment QR PNG (maximum 512 KiB)"><input className="input" name="qr" type="file" accept="image/png" disabled={busy} /></Field>
        <label><input type="checkbox" name="enabled" defaultChecked={settings.enabled} disabled={busy} /> Share this QR with signed-in customers for manual UPI payments</label>
        <p className="small">Leaving the file empty preserves the stored QR. Unchecking sharing disables QR retrieval and new claims; previous claims remain reviewable. This does not establish bank ownership.</p>
        <Button type="submit" disabled={busy}>Save private QR settings</Button>
      </form>
    </details> : null}
    <h4>{owner ? 'Payment claim review queue' : 'Your payment claims'}</h4>
    {page?.claims?.length ? page.claims.map((claim) => <article key={claim.id} className="panel-body">
      <p>{manualPaymentState(claim.status)} · INR {(claim.amountPaise / 100).toFixed(2)} · Reference <code>{claim.reference}</code></p>
      <p className="small">Recipient {claim.recipientName} · instruction revision {claim.recipientRevision}{owner ? ` · account ${claim.accountId}` : ''}</p>
      {owner && claim.status === 'pending_owner_review' ? <form className="cc-form" onSubmit={(e) => {
        e.preventDefault(); const form = e.currentTarget, data = new FormData(form)
        void act(async () => api.reviewManualUpi(claim.id, { expectedRevision: claim.revision, decision: 'confirm', bankReceiptChecked: data.get('checked') === 'on', verifiedAmountPaise: manualAmountPaise(data.get('verifiedAmount')), verifiedReference: data.get('verifiedReference') }), 'Receipt confirmed by owner attestation only. No automatic credit or invoice settlement occurred.')
      }}>
        <Field label="Amount received in bank (INR)"><input className="input" name="verifiedAmount" type="text" inputMode="decimal" maxLength="10" required disabled={busy} /></Field>
        <Field label="Reference shown in bank statement"><input className="input" name="verifiedReference" required minLength="8" maxLength="40" pattern="[A-Za-z0-9]{8,40}" autoComplete="off" disabled={busy} /></Field>
        <label><input name="checked" type="checkbox" required disabled={busy} /> I checked receipt in my bank account, not just a screenshot or customer message.</label>
        <Button type="submit" disabled={busy}>Confirm receipt after bank check</Button>
        <Button type="button" disabled={busy} onClick={() => { if (window.confirm('Reject this payment claim? This does not issue a refund.')) void act(() => api.reviewManualUpi(claim.id, { expectedRevision: claim.revision, decision: 'reject' }), 'Claim rejected. No refund was issued.') }}>Reject claim</Button>
      </form> : null}
    </article>) : <p>No payment claims to show.</p>}
    {page?.nextCursor ? <Button disabled={busy} onClick={async () => { setBusy(true); setError(null); try { const next = await api.manualUpiClaims(page.nextCursor); setPage((previous) => ({ ...next, claims: [...previous.claims, ...next.claims] })) } catch (e) { setError(e) } finally { setBusy(false) } }}>Load older claims</Button> : null}
    <Button disabled={busy} onClick={() => void act(async () => {}, 'Manual payment status refreshed. No bank request was made.')}>Refresh payment status</Button>
  </section>
}
