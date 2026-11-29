// Hybrid Scene Generation — studio app base (Directive §7, Phase 7).
//
// The shared foundation for the Klyvaron Image Studio and Video Studio apps.
// A studio is an application service that wraps a Klyvaron generation engine
// (the Image engine from Phase 4, the Video engine from Phase 6) with the
// things an app needs around it:
//
//   - fail-closed request validation (a malformed request is refused before
//     any generation happens, with the offending field named)
//   - a bounded job store (each generation is a recorded job with an id, a
//     status and a duration)
//   - auditing (every request is recorded to an optional ledger)
//   - deterministic, native-only generation (no external provider, no weights)
//
// The studios are native Klyvaron applications: they call the deterministic
// HSG engines directly. Optional external model integration is disabled by
// default and, if ever added, must be separately identified, explicitly
// authorized, and clearly distinguished from native Klyvaron — none of that
// lives here.

/** Base error for studio request/validation failures. */
export class StudioError extends Error {
  constructor(message, { code = 'studio_error', status = 400, field = null } = {}) {
    super(message)
    this.name = 'StudioError'
    this.code = code
    this.status = status
    this.field = field
  }
}

/** Bounds on a studio request, to keep generation bounded. */
export const STUDIO_LIMITS = Object.freeze({
  PROMPT_MAX: 2000,
  SEED_MAX: 2 ** 31 - 1,
  JOBS_MAX: 10_000,
})

/**
 * Validate a generation request fail-closed. Returns the normalized request
 * object. Throws StudioError with the field path named on any invalid field.
 *
 * @param {object} request raw request
 * @param {string[]} tierIds the tier ids this studio accepts
 * @param {object} [extra] extra field validators keyed by field name
 * @returns {object} the normalized request
 */
export function validateStudioRequest(request, tierIds, extra = {}) {
  if (!request || typeof request !== 'object') {
    throw new StudioError('a generation request is required', { code: 'invalid_request', field: 'request' })
  }

  const prompt = request.prompt
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new StudioError('a non-empty prompt is required', { code: 'invalid_request', field: 'prompt' })
  }
  if (prompt.length > STUDIO_LIMITS.PROMPT_MAX) {
    throw new StudioError(`prompt must be at most ${STUDIO_LIMITS.PROMPT_MAX} characters`, { code: 'invalid_request', field: 'prompt' })
  }

  const tier = request.tier ?? 'pro'
  if (typeof tier !== 'string' || !tierIds.includes(tier)) {
    throw new StudioError(`tier must be one of ${tierIds.join(', ')}`, { code: 'invalid_request', field: 'tier' })
  }

  const seed = request.seed ?? 0
  if (!Number.isInteger(seed) || seed < 0 || seed > STUDIO_LIMITS.SEED_MAX) {
    throw new StudioError(`seed must be a non-negative integer up to ${STUDIO_LIMITS.SEED_MAX}`, { code: 'invalid_request', field: 'seed' })
  }

  const normalized = { prompt: prompt.trim(), tier, seed }

  for (const [field, validate] of Object.entries(extra)) {
    if (request[field] !== undefined) {
      normalized[field] = validate(request[field], field)
    }
  }
  return normalized
}

/**
 * Studio base class: holds the job store and the audit ledger, and provides
 * the shared request-validation, job-recording and auditing helpers. A
 * subclass sets `tierIds` (and optionally `extraValidators`) and implements
 * `generate(request)` to call its specific engine; `execute(request)` runs the
 * full validate → generate → record → audit flow and returns the result with
 * job metadata.
 */
export class StudioBase {
  /**
   * @param {object} [options]
   * @param {object} [options.ledger] audit ledger with a `record` method
   */
  constructor({ ledger = null } = {}) {
    /** @type {Map<string, object>} job id -> job record */
    this.jobs = new Map()
    this.ledger = ledger
    /** Tier ids this studio accepts. Subclasses set this. */
    this.tierIds = []
    /** Extra field validators keyed by field name. Subclasses may set this. */
    this.extraValidators = {}
  }

  /** Record an audit entry if a ledger is present. */
  #audit(action, outcome, detail, subject) {
    if (this.ledger && typeof this.ledger.record === 'function') {
      this.ledger.record({ category: 'hsg-studio', action, outcome, subject, detail })
    }
  }

  /** Store a job, evicting the oldest when the store exceeds its bound. */
  #storeJob(job) {
    if (this.jobs.size >= STUDIO_LIMITS.JOBS_MAX) {
      // Evict the oldest job by startedAt to keep the store bounded.
      const oldest = [...this.jobs.values()].sort((a, b) => a.startedAt - b.startedAt)[0]
      if (oldest) this.jobs.delete(oldest.id)
    }
    this.jobs.set(job.id, job)
  }

  /**
   * Run a generation request end to end: validate, generate, record the job,
   * audit, and return the result. The result always carries the job id, the
   * status and the engine digest so a caller can verify reproducibility.
   *
   * @param {object} request raw generation request
   * @returns {object} the generation result with job metadata
   */
  execute(request) {
    const normalized = validateStudioRequest(request, this.tierIds, this.extraValidators)
    const started = Date.now()
    const engineName = this.engineName
    const jobId = `${engineName}-${started.toString(36)}-${this.jobs.size.toString(36)}`

    try {
      const result = this.generate(normalized)
      const job = {
        id: jobId,
        engine: engineName,
        status: 'completed',
        request: normalized,
        modelId: result.modelId,
        digest: result.digest,
        startedAt: started,
        durationMs: Date.now() - started,
      }
      this.#storeJob(job)
      this.#audit('generate', 'completed', { jobId, tier: normalized.tier, digest: result.digest }, jobId)
      return { ...result, jobId, status: 'completed', durationMs: job.durationMs }
    } catch (error) {
      const job = {
        id: jobId,
        engine: engineName,
        status: 'failed',
        request: normalized,
        error: error instanceof StudioError ? error.code : 'generation_error',
        startedAt: started,
        durationMs: Date.now() - started,
      }
      this.#storeJob(job)
      this.#audit('generate', 'failed', { jobId, tier: normalized.tier, error: job.error }, jobId)
      throw error
    }
  }

  /** Get a job record by id, or null if unknown. */
  getJob(id) {
    return this.jobs.get(id) ?? null
  }

  /** List all job records, newest first. */
  listJobs() {
    return [...this.jobs.values()].sort((a, b) => b.startedAt - a.startedAt)
  }

  /** The engine name used in job ids. Subclasses set this. */
  get engineName() {
    return 'studio'
  }

  /**
   * Generate a result from a normalized request. Subclasses override this to
   * call their specific engine. The returned object must carry at least
   * `modelId` and `digest`.
   */
  generate(request) {
    throw new StudioError('subclass must implement generate', { code: 'not_implemented' })
  }
}
