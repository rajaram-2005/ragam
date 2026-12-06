import React, { useEffect, useState } from 'react'
import { api } from '../api.js'

export default function TeamGovernance({ onChanged }) {
  const [policy, setPolicy] = useState(null), [events, setEvents] = useState([]), [cursor, setCursor] = useState(null)
  const [days, setDays] = useState(90), [review, setReview] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const run = async fn => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  useEffect(() => {
    let live = true
    Promise.all([api.teamPolicy(), api.teamAudit()]).then(([p, a]) => { if (typeof p.enabled !== 'boolean' || !Array.isArray(a.events)) throw Error('Company returned invalid governance data.'); if (live) { setPolicy(p); setEvents(a.events); setCursor(a.nextBefore) } }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [])
  return <details className="team-admin"><summary>Owner · AI policy, audit & retention</summary>
    {error ? <p role="alert">{error}</p> : null}{notice ? <p role="status">{notice}</p> : null}
    {policy ? <form onSubmit={e => { e.preventDefault(); run(async () => {
      setPolicy(await api.teamSavePolicy({ expectedRevision: policy.revision, enabled: policy.enabled, dailyAiLimit: policy.dailyAiLimit, workspaceDailyLimit: policy.workspaceDailyLimit })); await onChanged(); setNotice('AI policy saved. Previous AI approvals are invalidated.')
    }) }}><h3>Company AI controls</h3><p>Attempt limits are not monetary budgets. Provider-side spending caps are still required. Disabling AI does not undo paid requests already sent.</p>
      <label className="team-check"><input type="checkbox" checked={policy.enabled} disabled={busy} onChange={e => setPolicy({ ...policy, enabled: e.target.checked })} />Enable company AI</label>
      <label>Daily attempts per member<input type="number" min="1" max="100" required value={policy.dailyAiLimit} onChange={e => setPolicy({ ...policy, dailyAiLimit: Number(e.target.value) })} /></label>
      <label>Daily attempts across company<input type="number" min="1" max="10000" required value={policy.workspaceDailyLimit} onChange={e => setPolicy({ ...policy, workspaceDailyLimit: Number(e.target.value) })} /></label>
      <button disabled={busy}>Save company AI policy</button>
    </form> : <p role="status">Loading owner controls…</p>}
    <h3>Audit trail</h3><p>Administrative event metadata only, not message contents or invitation/session secrets. Database operators can modify this log; it is not an immutable compliance archive.</p>
    <ol>{events.map(event => <li key={event.id}>{new Date(event.at).toLocaleString()} · {event.action} · {event.subject ?? 'workspace'}</li>)}</ol>
    <button type="button" disabled={busy || !cursor} onClick={() => run(async () => { const page = await api.teamAudit({ before: cursor }); setEvents(rows => [...rows, ...page.events]); setCursor(page.events.length ? page.nextBefore : null) })}>Older audit events</button>
    <h3>Reviewed history retention</h3><p>This permanently deletes eligible company messages across all channels and DMs. Company owners have administrative access. A thread with a newer reply is retained in full. Previously read/copied messages and backups cannot be recalled.</p>
    <form onSubmit={e => { e.preventDefault(); run(async () => setReview(await api.teamRetentionPreview(days))) }}>
      <label>Retain messages from the last days<input type="number" min="1" max="3650" required value={days} onChange={e => { setDays(Number(e.target.value)); setReview(null) }} /></label>
      <button disabled={busy}>Preview retention deletion</button>
    </form>
    {review ? <section aria-label="Approve retention deletion"><p>Delete <strong>{review.count}</strong> messages older than {new Date(review.cutoff).toLocaleString()}? Review expires {new Date(review.expiresAt).toLocaleTimeString()}. Any new message requires a fresh preview.</p>
      <button type="button" disabled={busy || !review.count} onClick={() => run(async () => { const approved = review; setReview(null); const result = await api.teamRetentionExecute({ approvalId: approved.id, digest: approved.digest, approved: true }); setNotice(`Deleted ${result.deleted} messages.`); await onChanged() })}>Approve permanent message deletion</button>
      <button type="button" disabled={busy} onClick={() => setReview(null)}>Cancel deletion</button>
    </section> : null}
  </details>
}
