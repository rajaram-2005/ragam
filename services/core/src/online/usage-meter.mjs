// Usage metering and billing-readiness foundation (Directive §14, §9).
//
// Records every metered inference/generation event in the shared append-only
// audit ledger under a dedicated `usage` category, and aggregates it into
// account-scoped summaries. It does NOT charge anyone: `costEstimateUsd` is an
// operator- or provider-supplied estimate recorded for readiness, never a
// bill. No credential is ever stored here — only provider id, model id,
// modality, measured units and an optional estimate.
//
// Reuses the existing AuditLedger (zero-dependency, append-only, SQLite) so
// usage is tamper-evident and shares the retention/purge path with every other
// audited action. Aggregation is bounded (newest 500 usage events) and never
// loads credentials or executes billing.

import { AUDIT_OUTCOMES } from '../audit/ledger.mjs'

export const USAGE_CATEGORY = 'usage'
export const USAGE_MODALITIES = Object.freeze(['text', 'image', 'video', 'audio'])
export const USAGE_KINDS = Object.freeze(['inference', 'verification', 'generation', 'processing'])

const round6 = (value) => Math.round(Number(value) * 1e6) / 1e6

export class UsageMeter {
  /**
   * @param {object} options
   * @param {object} options.ledger an AuditLedger (must expose record/query)
   * @param {function|null} [options.costEstimator] optional (modality, model) => estimateUsd;
   *   provider-reported or operator-configured. Never a charge.
   */
  constructor({ ledger, costEstimator = null } = {}) {
    if (!ledger || typeof ledger.record !== 'function' || typeof ledger.query !== 'function') {
      throw new TypeError('UsageMeter requires an AuditLedger')
    }
    this.ledger = ledger
    this.costEstimator = typeof costEstimator === 'function' ? costEstimator : null
  }

  /**
   * Record one metered usage event.
   * @param {object} e
   * @param {string} e.accountId owning account id (required)
   * @param {string|null} [e.provider] provider/connection id
   * @param {string|null} [e.model] model id
   * @param {string} e.modality one of USAGE_MODALITIES
   * @param {string} [e.kind] one of USAGE_KINDS
   * @param {number} [e.units] measured units (tokens, bytes, jobs)
   * @param {number|null} [e.costEstimateUsd] optional estimate, never a charge
   * @param {object|null} [e.detail] extra non-secret context
   * @param {string} [e.outcome] one of AUDIT_OUTCOMES
   */
  record({ accountId, provider = null, model = null, modality, kind = 'inference', units = 0, costEstimateUsd = null, detail = null, outcome = AUDIT_OUTCOMES.SUCCESS } = {}) {
    if (!accountId) throw new TypeError('usage event requires accountId')
    if (!modality || !USAGE_MODALITIES.includes(modality)) {
      throw new TypeError(`usage modality must be one of ${USAGE_MODALITIES.join(', ')}, not '${modality}'`)
    }
    if (kind && !USAGE_KINDS.includes(kind)) {
      throw new TypeError(`usage kind must be one of ${USAGE_KINDS.join(', ')}, not '${kind}'`)
    }
    let estimate = costEstimateUsd
    if (estimate == null && this.costEstimator && provider) {
      try { estimate = this.costEstimator({ modality, model, provider }) ?? null } catch { estimate = null }
    }
    const usage = {
      provider,
      model,
      modality,
      kind,
      units: Number(units) || 0,
      costEstimateUsd: estimate == null ? null : Number(estimate),
      ...(detail ? { detail } : {}),
    }
    const recorded = this.ledger.record({
      category: USAGE_CATEGORY,
      action: 'usage',
      outcome,
      subject: String(accountId),
      detail: usage,
    })
    return { ...recorded, usage }
  }

  /** Recent usage events for an account, newest first (bounded). */
  list({ accountId = null, limit = 50 } = {}) {
    const events = this.ledger.query({ limit: Math.max(1, Math.min(500, Number(limit) || 50)), category: USAGE_CATEGORY })
    return events
      .filter((event) => !accountId || event.subject === String(accountId))
      .map((event) => ({ ...event, usage: event.detail }))
  }

  /**
   * Aggregate usage for an account by provider, model and modality.
   * Bounded to the newest 500 usage events; returns totals and per-key unit
   * sums plus a total cost estimate. Explicitly not a billing record.
   */
  summary({ accountId = null } = {}) {
    const events = this.list({ accountId, limit: 500 })
    const byProvider = {}
    const byModel = {}
    const byModality = {}
    let totalUnits = 0
    let totalCostEstimateUsd = 0
    let estimatedEvents = 0
    for (const event of events) {
      const usage = event.usage ?? {}
      const units = Number(usage.units) || 0
      totalUnits += units
      if (usage.costEstimateUsd != null) {
        totalCostEstimateUsd += Number(usage.costEstimateUsd)
        estimatedEvents += 1
      }
      const bump = (map, key) => {
        if (!key) return
        map[key] = (map[key] ?? 0) + units
      }
      bump(byProvider, usage.provider)
      bump(byModel, usage.model)
      bump(byModality, usage.modality)
    }
    return {
      accountId: accountId ? String(accountId) : null,
      events: events.length,
      totalUnits,
      totalCostEstimateUsd: round6(totalCostEstimateUsd),
      estimatedEvents,
      byProvider,
      byModel,
      byModality,
      note: 'costEstimateUsd is an operator/provider estimate recorded for readiness; no billing or charge is executed.',
    }
  }
}
