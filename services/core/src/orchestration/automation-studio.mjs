// Automation Studio (Directive §11, Phase 8).
//
// A persisted workspace for owner-defined automation workflows. A saved
// workflow is a validated task envelope (the same one the deterministic
// orchestration engine plans and executes): the studio stores the plan,
// validates it fail-closed on save, and runs it through the existing engine
// without ever fabricating a result. Provider capabilities are refused unless
// the workflow explicitly requests external execution with consent — the
// studio never auto-approves a provider call.
//
// Workflows are owner-scoped and every create/update/delete/run is audited.

import { randomUUID } from 'node:crypto'
import {
  ORCHESTRATION_SCHEMA_VERSION,
  TASK_KINDS,
  validateTaskEnvelope,
  planWorkflow,
  executeWorkflow,
  WorkflowError,
} from './full.mjs'

export class AutomationStudioError extends Error {
  constructor(message, { code = 'automation_error', status = 400, field = null } = {}) {
    super(message)
    this.name = 'AutomationStudioError'
    this.code = code
    this.status = status
    this.field = field
  }
}

const NAME_MAX = 200
const DESCRIPTION_MAX = 1_000

/**
 * @param {object} options
 * @param {object} [options.ledger] audit ledger
 */
export class AutomationStudio {
  constructor({ ledger = null } = {}) {
    /** @type {Map<string, object>} workflow id -> record */
    this.workflows = new Map()
    this.ledger = ledger
  }

  #audit(action, outcome, detail, subject) {
    if (this.ledger && typeof this.ledger.record === 'function') {
      this.ledger.record({ category: 'automation', action, outcome, subject, detail })
    }
  }

  /**
   * Validate a workflow definition fail-closed. Returns the normalized
   * envelope; throws AutomationStudioError (wrapping a WorkflowError) when
   * the definition is not executable.
   */
  #validate(definition) {
    if (!definition || typeof definition !== 'object') {
      throw new AutomationStudioError('a workflow definition is required', { code: 'invalid_workflow', field: 'workflow' })
    }
    const name = typeof definition.name === 'string' ? definition.name.trim().slice(0, NAME_MAX) : ''
    if (!name) throw new AutomationStudioError('a workflow needs a name', { code: 'invalid_workflow', field: 'name' })
    const envelopeInput = {
      schemaVersion: ORCHESTRATION_SCHEMA_VERSION,
      taskId: definition.taskId ?? `${name}-${randomUUID().slice(0, 8)}`,
      kind: definition.kind ?? 'document',
      profile: definition.profile ?? 'lite',
      privacyMode: definition.privacyMode ?? 'local-only',
      remoteExecutionConsent: definition.remoteExecutionConsent ?? false,
      requiredCapabilities: definition.requiredCapabilities ?? [],
      steps: definition.steps ?? [],
      ...(definition.assets ? { assets: definition.assets } : {}),
      ...(definition.outputPolicy ? { outputPolicy: definition.outputPolicy } : {}),
      ...(definition.retentionPolicy ? { retentionPolicy: definition.retentionPolicy } : {}),
    }
    try {
      return { name, description: typeof definition.description === 'string' ? definition.description.slice(0, DESCRIPTION_MAX) : '', envelope: validateTaskEnvelope(envelopeInput) }
    } catch (error) {
      if (error instanceof WorkflowError) {
        throw new AutomationStudioError(`this workflow cannot be saved: ${error.message}`, { code: error.code, status: 400, field: error.field })
      }
      throw error
    }
  }

  /**
   * Save a new workflow. The definition is validated before it is stored, so
   * a stored workflow is always one the engine can plan.
   */
  create(definition, { ownerId = null } = {}) {
    const { name, description, envelope } = this.#validate(definition)
    const id = randomUUID()
    const record = {
      id,
      name,
      description,
      kind: envelope.kind,
      profile: envelope.profile,
      privacyMode: envelope.privacyMode,
      stepCount: envelope.steps.length,
      requiredCapabilities: envelope.requiredCapabilities,
      ownerId: ownerId ? String(ownerId) : null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      envelope,
    }
    this.workflows.set(id, record)
    this.#audit('automation_create', 'success', { id, name, steps: record.stepCount }, ownerId)
    return this.#public(record)
  }

  /** List workflows (public shape, no envelopes). */
  list({ ownerId = null } = {}) {
    return [...this.workflows.values()]
      .filter((record) => !ownerId || !record.ownerId || record.ownerId === String(ownerId))
      .map((record) => this.#public(record))
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  /** Get one workflow's public shape. */
  get(id) {
    const record = this.workflows.get(id)
    if (!record) throw new AutomationStudioError('no such workflow', { code: 'workflow_not_found', status: 404 })
    return this.#public(record)
  }

  /** Replace a workflow's definition, re-validating fail-closed. */
  update(id, definition, { ownerId = null } = {}) {
    const record = this.workflows.get(id)
    if (!record) throw new AutomationStudioError('no such workflow', { code: 'workflow_not_found', status: 404 })
    if (ownerId && record.ownerId && record.ownerId !== String(ownerId)) {
      throw new AutomationStudioError('this workflow belongs to another account', { code: 'owner_mismatch', status: 403 })
    }
    const { name, description, envelope } = this.#validate({ ...definition, taskId: record.envelope.taskId })
    record.name = name
    record.description = description
    record.kind = envelope.kind
    record.profile = envelope.profile
    record.privacyMode = envelope.privacyMode
    record.stepCount = envelope.steps.length
    record.requiredCapabilities = envelope.requiredCapabilities
    record.envelope = envelope
    record.updatedAt = Date.now()
    this.#audit('automation_update', 'success', { id, name }, ownerId)
    return this.#public(record)
  }

  /** Delete a workflow. */
  remove(id, { ownerId = null } = {}) {
    const record = this.workflows.get(id)
    if (!record) throw new AutomationStudioError('no such workflow', { code: 'workflow_not_found', status: 404 })
    if (ownerId && record.ownerId && record.ownerId !== String(ownerId)) {
      throw new AutomationStudioError('this workflow belongs to another account', { code: 'owner_mismatch', status: 403 })
    }
    this.workflows.delete(id)
    this.#audit('automation_delete', 'success', { id }, ownerId)
    return { deleted: true, id }
  }

  /**
   * Plan a workflow without running it. Returns the deterministic plan,
   * including which steps pass locally and which are blocked.
   */
  plan(id, { ownerId = null } = {}) {
    const record = this.workflows.get(id)
    if (!record) throw new AutomationStudioError('no such workflow', { code: 'workflow_not_found', status: 404 })
    if (ownerId && record.ownerId && record.ownerId !== String(ownerId)) {
      throw new AutomationStudioError('this workflow belongs to another account', { code: 'owner_mismatch', status: 403 })
    }
    const plan = planWorkflow(record.envelope)
    this.#audit('automation_plan', plan.blocked.length ? 'blocked' : 'success', { id, blocked: plan.blocked.length }, ownerId)
    return plan
  }

  /**
   * Run a workflow through the deterministic engine. Provider capabilities
   * are refused unless the workflow explicitly consented to external execution.
   */
  run(id, { ownerId = null, context = {} } = {}) {
    const record = this.workflows.get(id)
    if (!record) throw new AutomationStudioError('no such workflow', { code: 'workflow_not_found', status: 404 })
    if (ownerId && record.ownerId && record.ownerId !== String(ownerId)) {
      throw new AutomationStudioError('this workflow belongs to another account', { code: 'owner_mismatch', status: 403 })
    }
    const result = executeWorkflow(record.envelope, context)
    this.#audit('automation_run', result.status === 'BLOCKED' ? 'blocked' : 'success', { id, status: result.status, providerCalls: result.providerCalls ?? 0 }, ownerId)
    return result
  }

  count() {
    return this.workflows.size
  }

  #public(record) {
    return {
      id: record.id,
      name: record.name,
      description: record.description,
      kind: record.kind,
      profile: record.profile,
      privacyMode: record.privacyMode,
      stepCount: record.stepCount,
      requiredCapabilities: record.requiredCapabilities,
      ownerId: record.ownerId,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }
}

export { TASK_KINDS }
