// Hybrid Scene Generation — job store (Directive §8, Phase 8).
//
// Persistence for Klyvaron generation jobs. A job store keeps the record of
// every generation request the orchestrator (Phase 8) runs — its id, type,
// request, status, result digest and timestamps — and persists them to a JSON
// file so the job history survives a restart.
//
// The store is dependency-free (Node's `node:fs`) and writes atomically: it
// writes to a temporary file in the same directory and renames it over the
// target, so a crash mid-write never leaves a corrupt store. The store is
// fail-closed: a malformed store file is refused rather than silently
// partially loaded, and an unwritable path is reported honestly.

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'

/** Error for job-store failures. */
export class JobStoreError extends Error {
  constructor(message, { code = 'job_store_error', field = null } = {}) {
    super(message)
    this.name = 'JobStoreError'
    this.code = code
    this.field = field
  }
}

/**
 * A JSON-file-backed job store. Jobs are held in memory and persisted to a
 * single JSON file. If no path is given, the store is in-memory only (still
 * fully functional, just not durable).
 */
export class JobStore {
  /**
   * @param {object} [options]
   * @param {string} [options.path] file path for durable storage (optional)
   */
  constructor({ path = null } = {}) {
    this.path = path
    /** @type {Map<string, object>} job id -> job record */
    this.jobs = new Map()
    this.loaded = false
  }

  /**
   * Load the store from disk. If no path is configured or the file does not
   * exist, the store starts empty. A malformed file is refused.
   */
  load() {
    this.jobs.clear()
    if (!this.path) {
      this.loaded = true
      return this
    }
    if (!existsSync(this.path)) {
      this.loaded = true
      return this
    }
    let data
    try {
      data = JSON.parse(readFileSync(this.path, 'utf8'))
    } catch (error) {
      throw new JobStoreError(`job store is not valid JSON: ${error.message}`, { code: 'invalid_store' })
    }
    if (!Array.isArray(data)) {
      throw new JobStoreError('job store file must contain a JSON array of jobs', { code: 'invalid_store' })
    }
    for (const job of data) {
      if (job && typeof job.id === 'string') {
        this.jobs.set(job.id, job)
      }
    }
    this.loaded = true
    return this
  }

  /**
   * Persist a job record. Updates the in-memory record and writes the whole
   * store to disk atomically (temp file + rename). In-memory-only stores skip
   * the disk write.
   *
   * @param {object} job a job record with at least an `id`
   */
  save(job) {
    if (!job || typeof job.id !== 'string') {
      throw new JobStoreError('a job with an id is required', { code: 'invalid_job', field: 'id' })
    }
    this.jobs.set(job.id, job)
    if (!this.path) return
    this.#flush()
  }

  /** Get a job record by id, or null if unknown. */
  get(id) {
    return this.jobs.get(id) ?? null
  }

  /** List all job records, newest first by startedAt. */
  list() {
    return [...this.jobs.values()].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
  }

  /** Remove a job by id. Returns true if a job was removed. */
  delete(id) {
    const removed = this.jobs.delete(id)
    if (removed && this.path) this.#flush()
    return removed
  }

  /** Number of stored jobs. */
  get size() {
    return this.jobs.size
  }

  /** Write the entire store to disk atomically. */
  #flush() {
    const dir = dirname(this.path)
    if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true })
    const data = JSON.stringify([...this.jobs.values()], null, 2)
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, data)
    renameSync(tmp, this.path)
  }
}

/**
 * Remove a job store file (helper for tests and cleanup). No-op if the file
 * does not exist.
 */
export function removeJobStore(path) {
  if (path && existsSync(path)) unlinkSync(path)
}
