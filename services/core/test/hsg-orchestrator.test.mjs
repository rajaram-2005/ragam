// Hybrid Scene Generation — job orchestration / resource mgmt / persistence tests (Phase 8).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { JobStore, JobStoreError, removeJobStore } from '../src/klyvaron/hsg/job-store.mjs'
import {
  JobOrchestrator,
  OrchestratorError,
  JOB_STATUSES,
  ORCHESTRATOR_LIMITS,
} from '../src/klyvaron/hsg/orchestrator.mjs'

/** Create a temp directory for store tests. */
function tempDir() {
  return mkdtempSync(join(tmpdir(), 'hsg-orch-'))
}

/** Wait for a job to reach a terminal state (completed or failed). */
function waitForTerminal(orchestrator, id, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      const job = orchestrator.getJob(id)
      if (job && (job.status === 'completed' || job.status === 'failed')) {
        resolve(job)
        return
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`job ${id} did not reach a terminal state in ${timeoutMs}ms`))
        return
      }
      setTimeout(tick, 5)
    }
    tick()
  })
}

// --- JobStore ---------------------------------------------------------------

test('JobStore is in-memory when no path is given', () => {
  const store = new JobStore()
  store.load()
  store.save({ id: 'a', status: 'completed' })
  assert.equal(store.get('a').status, 'completed')
  assert.equal(store.size, 1)
  assert.equal(store.list()[0].id, 'a')
})

test('JobStore persists to disk and reloads', () => {
  const dir = tempDir()
  const path = join(dir, 'jobs.json')
  const store = new JobStore({ path })
  store.load()
  store.save({ id: 'a', status: 'completed', digest: 'abc' })
  store.save({ id: 'b', status: 'failed', error: 'timeout' })

  // The file exists and contains both jobs.
  assert.ok(existsSync(path))
  const data = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(data.length, 2)

  // A fresh store loads them back.
  const reloaded = new JobStore({ path })
  reloaded.load()
  assert.equal(reloaded.size, 2)
  assert.equal(reloaded.get('a').digest, 'abc')
  assert.equal(reloaded.get('b').error, 'timeout')
  removeJobStore(path)
})

test('JobStore delete removes a job and persists', () => {
  const dir = tempDir()
  const path = join(dir, 'jobs.json')
  const store = new JobStore({ path })
  store.load()
  store.save({ id: 'a', status: 'completed' })
  assert.equal(store.delete('a'), true)
  assert.equal(store.get('a'), null)
  const reloaded = new JobStore({ path })
  reloaded.load()
  assert.equal(reloaded.size, 0)
  removeJobStore(path)
})

test('JobStore refuses a malformed store file', () => {
  const dir = tempDir()
  const path = join(dir, 'jobs.json')
  // Write invalid JSON.

  writeFileSync(path, 'not json {')
  const store = new JobStore({ path })
  assert.throws(() => store.load(), JobStoreError)
  removeJobStore(path)
})

test('JobStore refuses a non-array store file', () => {
  const dir = tempDir()
  const path = join(dir, 'jobs.json')

  writeFileSync(path, '{"not":"an array"}')
  const store = new JobStore({ path })
  assert.throws(() => store.load(), /must contain a JSON array/)
  removeJobStore(path)
})

test('JobStore save rejects a job without an id', () => {
  const store = new JobStore()
  assert.throws(() => store.save({ status: 'completed' }), JobStoreError)
})

test('JobStore loads an empty/missing file as empty', () => {
  const dir = tempDir()
  const missing = join(dir, 'nope.json')
  const store = new JobStore({ path: missing })
  store.load()
  assert.equal(store.size, 0)
})

// --- Orchestrator: validation and admission --------------------------------

test('JOB_STATUSES lists the four lifecycle states', () => {
  assert.deepEqual(JOB_STATUSES, ['queued', 'running', 'completed', 'failed'])
})

test('Orchestrator.submit validates the job spec fail-closed', () => {
  const orch = new JobOrchestrator({ runners: { image: () => ({ modelId: 'm', digest: 'd' }) } })
  orch.start()
  assert.throws(() => orch.submit(null), OrchestratorError)
  assert.throws(() => orch.submit({ type: 'bogus', request: {} }), /job type must be/)
  assert.throws(() => orch.submit({ type: 'image' }), /a job request is required/)
  assert.throws(() => orch.submit({ type: 'video', request: {} }), /no runner registered/)
  orch.stop()
})

test('Orchestrator runs a job through the lifecycle to completed', async () => {
  const orch = new JobOrchestrator({
    maxConcurrent: 1,
    runners: { image: (request) => ({ modelId: 'klyvaron-lite-image', digest: 'digest-' + request.seed }) },
  })
  orch.load()
  orch.start()
  const id = orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 7 } })
  const job = await waitForTerminal(orch, id)
  assert.equal(job.status, 'completed')
  assert.equal(job.modelId, 'klyvaron-lite-image')
  assert.equal(job.digest, 'digest-7')
  assert.ok(job.startedAt)
  assert.ok(job.finishedAt)
  assert.ok(job.durationMs >= 0)
  assert.equal(orch.runningCount, 0)
  orch.stop()
})

test('Orchestrator fails a job when the runner throws', async () => {
  const orch = new JobOrchestrator({
    runners: { image: () => { throw Object.assign(new Error('boom'), { code: 'generation_error' }) } },
  })
  orch.load()
  orch.start()
  const id = orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 1 } })
  const job = await waitForTerminal(orch, id)
  assert.equal(job.status, 'failed')
  assert.equal(job.error, 'generation_error')
  assert.equal(job.result, null)
  orch.stop()
})

test('Orchestrator enforces bounded concurrency', async () => {
  let active = 0
  let peak = 0
  const orch = new JobOrchestrator({
    maxConcurrent: 2,
    runners: {
      image: () => {
        active++
        peak = Math.max(peak, active)
        // Simulate work without blocking the event loop too long.
        return new Promise((resolve) => setTimeout(() => { active--; resolve({ modelId: 'm', digest: 'd' }) }, 20))
      },
    },
  })
  orch.load()
  orch.start()
  const ids = []
  for (let i = 0; i < 6; i++) {
    ids.push(orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: i } }))
  }
  await Promise.all(ids.map((id) => waitForTerminal(orch, id)))
  assert.ok(peak <= 2, `peak concurrency ${peak} must not exceed 2`)
  orch.stop()
})

test('Orchestrator admission control refuses when the queue is full', () => {
  // A runner that never resolves keeps jobs running, exhausting capacity.
  const orch = new JobOrchestrator({
    maxConcurrent: 1,
    maxQueue: 1,
    runners: { image: () => new Promise(() => {}) },
  })
  orch.load()
  orch.start()
  const first = orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 1 } })
  assert.equal(first.startsWith('job-'), true)
  // The second job is queued (queue capacity 1).
  const second = orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 2 } })
  assert.equal(second.startsWith('job-'), true)
  // The third exceeds capacity (1 running + 1 queued = 2, max 2) → refused.
  assert.throws(
    () => orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 3 } }),
    /queue is at capacity/,
  )
  orch.stop()
})

test('Orchestrator honours the per-job time budget', async () => {
  const orch = new JobOrchestrator({
    jobTimeoutMs: 5,
    runners: { image: () => new Promise((resolve) => setTimeout(() => resolve({ modelId: 'm', digest: 'd' }), 50)) },
  })
  orch.load()
  orch.start()
  const id = orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 1 } })
  const job = await waitForTerminal(orch, id)
  assert.equal(job.status, 'failed')
  assert.equal(job.error, 'timeout')
  orch.stop()
})

test('Orchestrator persists jobs to the store', async () => {
  const dir = tempDir()
  const path = join(dir, 'jobs.json')
  const store = new JobStore({ path })
  const orch = new JobOrchestrator({
    store,
    runners: { image: (request) => ({ modelId: 'm', digest: 'd-' + request.seed }) },
  })
  orch.load()
  orch.start()
  const id = orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 9 } })
  const job = await waitForTerminal(orch, id)
  assert.equal(job.status, 'completed')

  // The store file contains the job.
  const data = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(data.length, 1)
  assert.equal(data[0].id, id)
  assert.equal(data[0].status, 'completed')
  removeJobStore(path)
  orch.stop()
})

test('Orchestrator.load restarts interrupted jobs as failed', () => {
  const dir = tempDir()
  const path = join(dir, 'jobs.json')
  const store = new JobStore({ path })
  store.load()
  // Simulate a job that was running when the process stopped.
  store.save({
    id: 'interrupted',
    type: 'image',
    request: { prompt: 'x', tier: 'lite', seed: 1 },
    status: 'running',
    createdAt: 1,
    startedAt: 2,
  })
  const orch = new JobOrchestrator({ store, runners: { image: () => ({ modelId: 'm', digest: 'd' }) } })
  orch.load()
  const job = orch.getJob('interrupted')
  assert.equal(job.status, 'failed')
  assert.equal(job.error, 'interrupted')
  // The interrupted job is not re-queued.
  assert.equal(orch.queuedCount, 0)
  removeJobStore(path)
})

test('Orchestrator.listJobs returns jobs newest first', async () => {
  const orch = new JobOrchestrator({
    runners: { image: (request) => ({ modelId: 'm', digest: 'd' }) },
  })
  orch.load()
  orch.start()
  const a = orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 1 } })
  await waitForTerminal(orch, a)
  const b = orch.submit({ type: 'image', request: { prompt: 'x', tier: 'lite', seed: 2 } })
  await waitForTerminal(orch, b)
  const jobs = orch.listJobs()
  assert.equal(jobs.length, 2)
  assert.equal(jobs[0].id, b)
  assert.equal(jobs[1].id, a)
  orch.stop()
})

test('Orchestrator defaults match ORCHESTRATOR_LIMITS', () => {
  const orch = new JobOrchestrator({ runners: {} })
  assert.equal(orch.maxConcurrent, ORCHESTRATOR_LIMITS.MAX_CONCURRENT)
  assert.equal(orch.maxQueue, ORCHESTRATOR_LIMITS.MAX_QUEUE)
  assert.equal(orch.jobTimeoutMs, ORCHESTRATOR_LIMITS.JOB_TIMEOUT_MS)
})
