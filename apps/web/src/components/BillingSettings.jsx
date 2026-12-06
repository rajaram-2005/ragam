import React, { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import PaymentContact from './PaymentContact.jsx'
import { parseDraftPaise, formatDraftInr as inr } from '../billing-input.js'
import { Banner, Button, Field } from './ui.jsx'

export default function BillingSettings({ account, connections = [], initialConfig = null, initialStatement = null, initialCosts = null }) {
  const owner = account?.role === 'owner'
  const saving = useRef(false)
  const [config, setConfig] = useState(initialConfig), [statement, setStatement] = useState(initialStatement), [costs, setCosts] = useState(initialCosts)
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [notice, setNotice] = useState('')
  const [provider, setProvider] = useState(''), [model, setModel] = useState(''), [inputRate, setInputRate] = useState(''), [outputRate, setOutputRate] = useState('')
  const [customer, setCustomer] = useState(account?.id ?? ''), [limit, setLimit] = useState('')
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7))
  const models = connections.find((c) => c.id === provider)?.models ?? []
  const refresh = async () => {
    const [s, c, p] = await Promise.all([api.billingStatement(period), owner ? api.billingConfig() : null, owner ? api.billingProviderCosts(period) : null])
    setStatement(s); setConfig(c); setCosts(p)
  }
  useEffect(() => { let active = true; setBusy(true); setError(null)
    Promise.all([api.billingStatement(period), owner ? api.billingConfig() : null, owner ? api.billingProviderCosts(period) : null])
      .then(([s, c, p]) => { if (active) { setStatement(s); setConfig(c); setCosts(p) } })
      .catch((e) => { if (active) setError(e) }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [period, owner])
  const save = async (next) => {
    if (!owner || !config || saving.current || busy) return
    saving.current = true
    setBusy(true); setError(null); setNotice('')
    try { await api.saveBillingConfig({ expectedRevision: config.revision, rates: next.rates, customers: next.customers }); await refresh(); setNotice('Draft settings saved. No payment was enabled and no usage was repriced retroactively.') }
    catch (e) { setError(e) }
    finally { saving.current = false; setBusy(false) }
  }
  return <section className="panel-body" aria-label="Cloud billing setup">
    <PaymentContact account={account} />
    <h3>INR postpaid billing — setup only</h3>
    <Banner tone="warn" title="Automatic payments and collections are disabled">No payment processor is selected. Credit limits are configuration only, not enforced. Statements are non-payable drafts, not tax invoices or debts. Cloud providers may still charge your provider account.</Banner>
    {error ? <Banner tone="bad" title={error.message} /> : null}
    {notice ? <p role="status">{notice}</p> : null}
    <Field label="UTC statement month"><input className="input" type="month" min="2000-01" max="2099-12" value={period} onChange={(e) => setPeriod(e.target.value)} disabled={busy} /></Field>
    {statement ? <>
      <p><strong>Your token-only draft: {inr(statement.totalPaise)}</strong> · {statement.events} observed text requests · {statement.unratedEvents} unrated</p>
      <p className="small">{statement.note}</p>
      <p>Your configured credit limit: {statement.creditLimitPaise === null ? 'not configured' : inr(statement.creditLimitPaise)} (not enforced).</p>
      <ul>{statement.items.map((e) => <li key={e.seq}>{new Date(e.at).toLocaleString()} · {e.provider} · {e.model} · {e.rating} · input {e.inputTokens ?? 'unknown'}, output {e.outputTokens ?? 'unknown'} tokens</li>)}</ul>
      {statement.nextCursor ? <Button disabled={busy} onClick={async () => {
        setBusy(true); setError(null)
        try { const next = await api.billingStatement(period, statement.nextCursor); setStatement((previous) => ({ ...next, items: [...previous.items, ...next.items] })) }
        catch (e) { setError(e) } finally { setBusy(false) }
      }}>Load older usage</Button> : null}
    </> : null}
    {owner && config ? <>
      <h4>Customer model rates</h4>
      <p className="small">Reviewed draft configuration revision: {config.revision}. Conflicting changes are refused, never silently overwritten.</p>
      <p className="small">Enter your selling prices in integer paise per million tokens. These are not vendor prices. No guessed rates or automatic INR/USD conversion. Cache, reasoning, media, tool and search surcharges are excluded; reconcile before invoicing.</p>
      <form className="cc-form" onSubmit={(e) => { e.preventDefault(); try { if (!models.includes(model)) throw Error('Choose an exact model from the current saved connection.'); void save({ ...config, rates: [...config.rates.filter((r) => r.provider !== provider || r.model !== model), { provider, model, inputPaisePerMillion: parseDraftPaise(inputRate), outputPaisePerMillion: parseDraftPaise(outputRate) }] }) } catch (error) { setError(error) } }}>
        <Field label="Saved provider connection"><select className="select" value={provider} required disabled={busy} onChange={(e) => { setProvider(e.target.value); setModel('') }}><option value="">Choose connection</option>{connections.filter((c) => c.models?.length).map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}</select></Field>
        <Field label="Exact discovered model"><select className="select" value={model} required disabled={busy} onChange={(e) => setModel(e.target.value)}><option value="">Choose model</option>{models.map((id) => <option key={id} value={id}>{id}</option>)}</select></Field>
        <Field label="Input paise per million tokens"><input className="input" type="number" min="0" max="100000000" step="1" required value={inputRate} disabled={busy} onChange={(e) => setInputRate(e.target.value)} /></Field>
        <Field label="Output paise per million tokens"><input className="input" type="number" min="0" max="100000000" step="1" required value={outputRate} disabled={busy} onChange={(e) => setOutputRate(e.target.value)} /></Field>
        <Button type="submit" disabled={busy || !model}>Save model rate</Button>
      </form>
      <ul>{config.rates.map((r) => <li key={JSON.stringify([r.provider, r.model])}>{r.provider} / {r.model} — input {r.inputPaisePerMillion}, output {r.outputPaisePerMillion} paise/million <Button disabled={busy} onClick={() => void save({ ...config, rates: config.rates.filter((item) => item !== r) })}>Remove rate</Button></li>)}</ul>
      <h4>Customer credit policy (not enforced)</h4>
      <form className="cc-form" onSubmit={(e) => { e.preventDefault(); try { void save({ ...config, customers: [...config.customers.filter((c) => c.accountId !== customer), { accountId: customer, creditLimitPaise: parseDraftPaise(limit) }] }) } catch (error) { setError(error) } }}>
        <Field label="Existing customer account ID"><input className="input" value={customer} required maxLength="240" disabled={busy} onChange={(e) => setCustomer(e.target.value)} /></Field>
        <Field label="Credit limit in paise"><input className="input" type="number" min="0" max="100000000" step="1" required value={limit} disabled={busy} onChange={(e) => setLimit(e.target.value)} /></Field>
        <Button type="submit" disabled={busy}>Save draft credit policy</Button>
      </form>
      <ul>{config.customers.map((c) => <li key={c.accountId}>{c.accountId}: {inr(c.creditLimitPaise)} <Button disabled={busy} onClick={() => void save({ ...config, customers: config.customers.filter((item) => item !== c) })}>Remove policy</Button></li>)}</ul>
      {costs ? <><h4>Separate provider cost visibility</h4><p>{costs.events} observed responses; {costs.unknownCostEvents} without reported cost.</p><ul>{costs.reportedCosts.map((c) => <li key={c.currency}>{c.currency} {c.amountMicros} micro-units (provider estimate, not a payable invoice)</li>)}</ul><p className="small">{costs.note}</p></> : null}
    </> : null}
  </section>
}
