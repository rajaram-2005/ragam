// Hybrid Scene Generation — job orchestrator (Directive §8, Phase 8).
//
// Job orchestration, resource management and persistence for the Klyvaron
// Image and Video Studios (Phase 7). The orchestrator turns the studios from
// synchronous callables into a managed job pipeline:
//
//   - a bounded job queue (admission control: a request is refused when the
//     queue is full, rather than silently dropping it)
//   - bounded concurrency (at most N jobs run at once; the rest wait)
//   - a job lifecycle: queued → running → completed/failed, with timestamps
//   - persistence: every job transition is written to the JobStore (Phase 8)
//     so the history survives a restart
//   - a per-job time budget: a job that runs past its timeout is failed
//
// The orchestrator is deterministic and native-only: it dispatches to the
// studios' native engines through injectable runners. There is no external
// provider, no weights, and no per-job randomness. The same submitted job
// always produces the same result.

import { randomUUID } from 'node:crypto'

import { JobStore, JobStoreError } from './job-store.mjs'

/** Error for orchestrator failures (admission, invalid jobs, etc.). */
export class OrchestratorError extends Error {
  constructor(message, { code = 'orchestrator_error', status = 400, field = null } = {}) {
    super(message)
    this.name = 'OrchestratorError'
    this.code = code
    this.status = status
    this.field = field
  }
}

/** Job statuses in lifecycle order. */
export const JOB_STATUSES = Object.freeze(['queued', 'running', 'completed', 'failed'])

/** Default resource bounds for the orchestrator. */
export const ORCHESTRATOR_LIMITS = Object.freeze({
  MAX_CONCURRENT: 2,
  MAX_QUEUE: 100,
  JOB_TIMEOUT_MS: 60_000,
})

/**
 * The Klyvaron job orchestrator.
 *
 * @example
 * const orchestrator = new JobOrchestrator({
 *   store: new JobStore({ path: './jobs.json' }),
 *   maxConcurrent: 2,
 *   runners: {
 *     image: (request) => imageStudio.execute(request),
 *     video: (request) => videoStudio.execute(request),
 *   },
 * })
 * orchestrator.load()
 * const jobId = orchestrator.submit({ type: 'image', request: { prompt, tier, seed } })
 * orchestrator.start()
 */
export class JobOrchestrator {
  /**
   * @param {object} options
   * @param {object} [options.store] a JobStore (created with a path for durability)
   * @param {number} [options.maxConcurrent] max jobs running at once
   * @param {number} [options.maxQueue] max jobs waiting in the queue
   * @param {number} [options.jobTimeoutMs] per-job time budget in ms (0 = no timeout)
   * @param {object} [options.runners] map of job type -> runner(request) => result
   */
  constructor({
    store = new JobStore(),
    maxConcurrent = ORCHESTRATOR_LIMITS.MAX_CONCURRENT,
    maxQueue = ORCHESTRATOR_LIMITS.MAX_QUEUE,
    jobTimeoutMs = ORCHESTRATOR_LIMITS.JOB_TIMEOUT_MS,
    runners = {},
  } = {}) {
    this.store = store
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent))
    this.maxQueue = Math.max(1, Math.floor(maxQueue))
    this.jobTimeoutMs = Math.max(0, Math.floor(jobTimeoutMs))
    this.runners = runners

    /** @type {string[]} queue of job ids awaiting execution */
    this.queue = []
    /** @type {Set<string>} ids of jobs currently running */
    this.running = new Set()
    /** @type {Map<string, object>} id -> job record (mirrors the store) */
    this.jobs = new Map()
    /** @type {boolean} whether the dispatch loop is active */
    this.started = false
  }

  /** Load persisted jobs from the store into memory. */
  load() {
    if (this.store && typeof this.store.load === 'function') {
      this.store.load()
    }
    for (const job of this.store.list()) {
      this.jobs.set(job.id, job)
      // A job that was running when the process stopped is failed on restart —
      // it never completed, and we do not pretend it did.
      if (job.status === 'running') {
        job.status = 'failed'
        job.error = 'interrupted'
        this.#persist(job)
      }
    }
    return this
  }

  /**
   * Submit a job for execution. Validates the job spec, creates a queued job
   * record, persists it, and enqueues it. Admission control: if the queue is
   * already at capacity, the submission is refused.
   *
   * @param {object} spec { type, request }
   * @returns {string} the job id
   */
  submit(spec) {
    if (!spec || typeof spec !== 'object') {
      throw new OrchestratorError('a job spec is required', { code: 'invalid_job' })
    }
    const type = spec.type
    if (type !== 'image' && type !== 'video') {
      throw new OrchestratorError(`job type must be 'image' or 'video'`, { code: 'invalid_job', field: 'type' })
    }
    if (!spec.request || typeof spec.request !== 'object') {
      throw new OrchestratorError('a job request is required', { code: 'invalid_job', field: 'request' })
    }
    if (!this.runners[type]) {
      throw new OrchestratorError(`no runner registered for job type '${type}'`, { code: 'no_runner', field: 'type' })
    }

    // Admission control: refuse when the queue is full.
    const pending = this.queue.length + this.running.size
    if (pending >= this.maxQueue + this.maxConcurrent) {
      throw new OrchestratorError(
        `job queue is at capacity (${pending} pending, max ${this.maxQueue + this.maxConcurrent})`,
        { code: 'queue_full', status: 503 },
      )
    }

    const now = Date.now()
    const job = {
      id: `job-${randomUUID()}`,
      type,
      request: spec.request,
      status: 'queued',
      modelId: null,
      digest: null,
      result: null,
      error: null,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
    }
    this.jobs.set(job.id, job)
    this.#persist(job)
    this.queue.push(job.id)
    this.#drain()
    return job.id
  }

  /** Start the dispatch loop. Jobs are processed as the event loop turns. */
  start() {
    if (this.started) return
    this.started = true
    this.#drain()
  }

  /** Stop accepting new dispatches. In-flight jobs finish; queued jobs stay. */
  stop() {
    this.started = false
  }

  /**
   * Drain the queue: dispatch queued jobs while concurrency permits. Called
   * after every submit and start, and again when a job finishes.
   */
  #drain() {
    if (!this.started) return
    while (this.running.size < this.maxConcurrent && this.queue.length > 0) {
      const id = this.queue.shift()
      if (!id || this.jobs.get(id)?.status !== 'queued') continue
      this.#dispatch(id)
    }
  }

  /** Dispatch a single job to its runner asynchronously. */
  #dispatch(id) {
    const job = this.jobs.get(id)
    if (!job || job.status !== 'queued') return
    job.status = 'running'
    job.startedAt = Date.now()
    this.running.add(id)
    this.#persist(job)

    const runner = this.runners[job.type]
    const started = job.startedAt
    // Run the job; the runner is synchronous, so wrap it and check the time
    // budget after it returns. A job that exceeds its budget is failed even
    // if the work completed, so the time budget is honoured honestly.
    Promise.resolve()
      .then(() => runner(job.request))
      .then(
        (result) => {
          const elapsed = Date.now() - started
          const timedOut = this.jobTimeoutMs > 0 && elapsed > this.jobTimeoutMs
          job.finishedAt = Date.now()
          job.durationMs = job.finishedAt - started
          if (timedOut) {
            job.status = 'failed'
            job.error = 'timeout'
            job.result = null
          } else {
            job.status = 'completed'
            job.modelId = result?.modelId ?? null
            job.digest = result?.digest ?? null
            job.result = result ?? null
          }
          this.running.delete(id)
          this.#persist(job)
          this.#drain()
        },
        (error) => {
          job.finishedAt = Date.now()
          job.durationMs = job.finishedAt - started
          job.status = 'failed'
          job.error = error?.code || 'generation_error'
          job.result = null
          this.running.delete(id)
          this.#persist(job)
          this.#drain()
        },
      )
  }

  /** Persist a job to the store (best-effort: store errors are surfaced). */
  #persist(job) {
    if (this.store && typeof this.store.save === 'function') {
      this.store.save(job)
    }
  }

  /** Get a job record by id, or null if unknown. */
  getJob(id) {
    return this.jobs.get(id) ?? null
  }

  /** List all job records, newest first. */
  listJobs() {
    return [...this.jobs.values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  }

  /** Number of queued jobs. */
  get queuedCount() {
    return this.queue.length
  }

  /** Number of running jobs. */
  get runningCount() {
    return this.running.size
  }
}

export { JobStore, JobStoreError }
