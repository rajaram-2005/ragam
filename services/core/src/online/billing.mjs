// INR postpaid SETUP ONLY. No payment processor, payable invoice, tax calculation,
// collection, or credit-limit enforcement. Drafts never authorize provider egress.
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { failure } from './failure.mjs'

const integer = (n, max = 100_000_000) => Number.isSafeInteger(n) && n >= 0 && n <= max
const identifier = (s) => typeof s === 'string' && s.length > 0 && s.length <= 240 && !/[\x00-\x1f\x7f]/.test(s)
const reject = (message) => { throw failure('invalid_billing_configuration', message, 400) }
const tokenCount = (n) => integer(n, 1_000_000_000) ? n : null
const micros = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && Number.isSafeInteger(Math.round(n * 1e6)) ? Math.round(n * 1e6) : null
// microPaise -> paise, rounded to the nearest whole paise (1 paise = 1e6 microPaise).
// A previous implementation used ceiling division, which biased every statement upward.
const amountPaise = (n) => ((BigInt(n) + 500000n) / 1000000n).toString()
const flags = Object.freeze({ currency: 'INR', mode: 'postpaid', status: 'setup_only', processor: null, paymentsEnabled: false, collectionsEnabled: false, creditLimitsEnforced: false })

export function billingPeriod(value = new Date().toISOString().slice(0, 7)) {
  if (typeof value !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(value)) throw failure('invalid_billing_period', 'Use a UTC billing period in YYYY-MM format (2000–2099).', 400)
  const [year, month] = value.split('-').map(Number)
  return { period: value, start: Date.UTC(year, month - 1, 1), end: Date.UTC(year, month, 1) }
}

export class BillingStore {
  constructor(file = ':memory:') {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    // Keep the main file private before SQLite creates WAL/SHM siblings.
    if (file !== ':memory:') chmodSync(file, 0o600)
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS billing_settings (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, config TEXT NOT NULL);
      INSERT OR IGNORE INTO billing_settings VALUES (1, 0, '{"rates":[],"customers":[]}');
      CREATE TABLE IF NOT EXISTS billing_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, account TEXT NOT NULL, at INTEGER NOT NULL, event TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS billing_account_period ON billing_events(account, at);
      CREATE INDEX IF NOT EXISTS billing_period ON billing_events(at);`)
  }
  close() { if (this.closed) return; this.db.close(); this.closed = true }
  config() {
    const row = this.db.prepare('SELECT revision, config FROM billing_settings WHERE id=1').get()
    return { ...flags, revision: row.revision, ...JSON.parse(row.config) }
  }
  configure({ expectedRevision, rates, customers } = {}) {
    if (!integer(expectedRevision, Number.MAX_SAFE_INTEGER) || !Array.isArray(rates) || rates.length > 200 || !Array.isArray(customers) || customers.length > 1000) reject('Supply expectedRevision, at most 200 model rates and 1000 customer policies.')
    const keys = new Set(), accounts = new Set()
    const cleanRates = rates.map((r) => {
      if (!r || !identifier(r.provider) || !identifier(r.model) || !integer(r.inputPaisePerMillion) || !integer(r.outputPaisePerMillion)) reject('Rates require exact provider/model IDs and integer paise per million input/output tokens (0–100000000).')
      const key = JSON.stringify([r.provider, r.model])
      if (keys.has(key)) reject('Duplicate model rate.')
      keys.add(key)
      return { provider: r.provider, model: r.model, inputPaisePerMillion: r.inputPaisePerMillion, outputPaisePerMillion: r.outputPaisePerMillion }
    })
    const cleanCustomers = customers.map((c) => {
      if (!c || !identifier(c.accountId) || !integer(c.creditLimitPaise) || accounts.has(c.accountId)) reject('Customer policies require unique account IDs and integer creditLimitPaise (0–100000000).')
      accounts.add(c.accountId)
      return { accountId: c.accountId, creditLimitPaise: c.creditLimitPaise }
    })
    const result = this.db.prepare('UPDATE billing_settings SET revision=revision+1, config=? WHERE id=1 AND revision=?').run(JSON.stringify({ rates: cleanRates, customers: cleanCustomers }), expectedRevision)
    if (!result.changes) throw failure('billing_revision_conflict', 'Billing settings changed. Reload before saving.', 409)
    return this.config()
  }
  rateFor(provider, model) {
    const config = this.config()
    const rate = config.rates.find((r) => r.provider === provider && r.model === model)
    return rate ? { ...rate, revision: config.revision } : null
  }
  // Called only by the server, never by a client-provided usage ingestion API.
  // Snapshot rates BEFORE awaiting the provider. Retries of the same recorded
  // event are idempotent; a changed payload cannot overwrite historical evidence.
  recordUsage({ eventId, accountId, provider, model, usage = null, rate = null, kind = 'inference', providerKind = null }) {
    if (![eventId, accountId, provider, model].every(identifier) || !['inference', 'verification'].includes(kind)) throw new TypeError('Invalid server billing event identity')
    const inputTokens = tokenCount(usage?.input_tokens ?? usage?.prompt_tokens ?? usage?.inputTokens)
    const outputTokens = tokenCount(usage?.output_tokens ?? usage?.completion_tokens ?? usage?.outputTokens)
    // OpenRouter documents usage.cost in USD; do not assume that currency for
    // similarly named fields from other vendors. Explicit costUsd is unambiguous.
    const providerCostMicros = micros(usage?.costUsd ?? (providerKind === 'openrouter' ? usage?.cost : undefined))
    // Customer prices are basic token-only draft rates, not provider invoices.
    // Cache, reasoning, media, tool and search surcharges are NOT inferred.
    const rated = kind === 'inference' && rate !== null && inputTokens !== null && outputTokens !== null
    const amountMicroPaise = rated ? (BigInt(inputTokens) * BigInt(rate.inputPaisePerMillion) + BigInt(outputTokens) * BigInt(rate.outputPaisePerMillion)).toString() : null
    const event = { provider, model, kind, inputTokens, outputTokens, rate, amountMicroPaise,
      rating: kind === 'verification' ? 'operator_verification' : rated ? 'draft_rated' : 'unrated',
      providerCost: providerCostMicros === null ? null : { currency: 'USD', amountMicros: providerCostMicros, source: 'provider_reported_estimate' } }
    const encoded = JSON.stringify(event)
    const old = this.db.prepare('SELECT account, event FROM billing_events WHERE id=?').get(eventId)
    if (old) {
      if (old.account !== accountId || old.event !== encoded) throw failure('billing_event_conflict', 'A usage event ID cannot be reused with different data.', 409)
      return { recorded: false }
    }
    this.db.prepare('INSERT INTO billing_events(id, account, at, event) VALUES (?, ?, ?, ?)').run(eventId, accountId, Date.now(), encoded)
    return { recorded: true }
  }
  statement(accountId, period, before = Number.MAX_SAFE_INTEGER) {
    const bounds = billingPeriod(period)
    if (!identifier(accountId) || !integer(before, Number.MAX_SAFE_INTEGER) || before === 0) throw failure('invalid_billing_cursor', 'Invalid account or statement cursor.', 400)
    let total = 0n, unratedEvents = 0, events = 0
    for (const row of this.db.prepare('SELECT event FROM billing_events WHERE account=? AND at>=? AND at<?').iterate(accountId, bounds.start, bounds.end)) {
      const e = JSON.parse(row.event)
      if (e.kind !== 'inference') continue
      events++
      if (e.amountMicroPaise === null) unratedEvents++
      else total += BigInt(e.amountMicroPaise)
    }
    const rows = this.db.prepare('SELECT seq, at, event FROM billing_events WHERE account=? AND at>=? AND at<? AND seq<? ORDER BY seq DESC LIMIT 101').all(accountId, bounds.start, bounds.end, before)
    const config = this.config()
    return { ...flags, period: bounds.period, documentStatus: 'draft_non_payable', accountId, events, unratedEvents,
      totalMicroPaise: total.toString(), totalPaise: amountPaise(total),
      creditLimitPaise: config.customers.find((c) => c.accountId === accountId)?.creditLimitPaise ?? null,
      items: rows.slice(0, 100).map((row) => ({ seq: row.seq, at: row.at, ...JSON.parse(row.event) })),
      nextCursor: rows.length > 100 ? rows[99].seq : null,
      note: 'Non-payable token-only draft. Not a tax invoice or debt. No payment collection or credit-limit enforcement. Unrated usage is not free; media, failed calls and surcharges require reconciliation. No currency conversion.' }
  }
  providerCosts(period) {
    const bounds = billingPeriod(period)
    let events = 0, unknownCostEvents = 0, usdMicros = 0n
    for (const row of this.db.prepare('SELECT event FROM billing_events WHERE at>=? AND at<?').iterate(bounds.start, bounds.end)) {
      const e = JSON.parse(row.event); events++
      if (e.providerCost) usdMicros += BigInt(e.providerCost.amountMicros)
      else unknownCostEvents++
    }
    return { ...flags, period: bounds.period, events, unknownCostEvents,
      reportedCosts: [{ currency: 'USD', amountMicros: usdMicros.toString(), source: 'provider_reported_estimate' }],
      note: 'Only explicit USD costs reported by observed text responses; missing costs are unknown, not zero. No FX, inferred provider price, or invoice reconciliation.' }
  }
}
