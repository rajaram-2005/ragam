// The honest adaptive core: present-aware (trend.awareness), person-aware (affect.history) and
// improve-via-verified-experience (the OBSERVE -> REUSE spine) wired into AdaptiveLoop.
//
// The negative tests carry the feature. A loop that asserts a stale fact, reads the person
// without consent, or promotes an unverified run is not adaptive -- it is a system that
// congratulates itself. These tests pin the refusals.

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { SkillRegistry, SKILL_STATES } from '../src/skills/registry.mjs'
import { makeLineCountExecutors } from '../src/adaptive/executors.mjs'
import { EpisodeLog, OUTCOMES, FAILURE_KINDS } from '../src/adaptive/episodes.mjs'
import { AdaptiveLoop, LoopError } from '../src/adaptive/loop.mjs'
import { TrendLedger } from '../src/klyvaron/trends.mjs'
import { signalsFrom, trajectory } from '../src/klyvaron/affect.mjs'

// --- fixtures ------------------------------------------------------------------

const NOW = 1_700_000_000_000
const DAY = 24 * 60 * 60 * 1000

function makeTree(name, files) {
  const root = mkdtempSync(join(tmpdir(), `adaptive-integrity-${name}-`))
  for (const [relative, content] of Object.entries(files)) {
    const absolute = join(root, relative)
    mkdirSync(join(absolute, '..'), { recursive: true })
    writeFileSync(absolute, content, 'utf8')
  }
  return root
}

const SMALL = { 'a.mjs': 'one\ntwo\nthree\nfour\nfive\n', 'b.mjs': 'no trailing newline here', 'sub/c.mjs': '', 'd.md': 'not counted\nnot counted\n' }
const smallLines = 5

const cleanup = []
test.after(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }) })

function loopFor({ samples = 3, trend = null, affect = null } = {}) {
  return new AdaptiveLoop({
    registry: new SkillRegistry({ now: () => NOW }),
    episodes: new EpisodeLog(':memory:'),
    samples,
    trend,
    affect,
  })
}

const acceptanceFor = (lines) => ({ checks: [{ name: 'line total', metric: 'lines', op: '==', value: lines }] })

// --- present-aware: trend.awareness --------------------------------------------

test('present-awareness is unavailable until a trend ledger is configured', () => {
  const loop = loopFor()
  assert.throws(() => loop.observeTrend({ topic: 't', claim: 'c', sourceUrl: 'https://e/x', observedAt: new Date(NOW).toISOString(), licence: 'MIT' }),
    (e) => e.code === 'no_trend_ledger')
  // And "unconfigured" reports abstention rather than pretending to know.
  const blank = loop.currencyOf('anything')
  assert.equal(blank.abstained, true)
  assert.match(blank.statement, /no trend ledger is configured/)
})

test('the loop records a dated, sourced observation and can assert its currency', () => {
  const loop = loopFor({ trend: new TrendLedger({ now: () => NOW }) })
  loop.observeTrend({
    topic: 'python-release',
    claim: 'Python 3.13 is the current release.',
    sourceUrl: 'https://www.python.org/downloads/',
    observedAt: new Date(NOW).toISOString(),
    ttlDays: 30,
    licence: 'MIT',
  })
  const current = loop.currencyOf('python-release')
  assert.equal(current.abstained, false)
  assert.equal(current.entries.length, 1)
  // assertCurrent returns the ledger's verdict rather than throwing.
  assert.equal(loop.assertCurrent('python-release').abstained, false)
})

test('the loop abstains on a topic it knows nothing about and refuses to assert it', () => {
  const loop = loopFor({ trend: new TrendLedger({ now: () => NOW }) })
  const unknown = loop.currencyOf('nonexistent-release')
  assert.equal(unknown.abstained, true)
  assert.throws(() => loop.assertCurrent('nonexistent-release'), (e) => e.code === 'stale_source')
})

test('the loop abstains on an expired observation and refuses to assert it', () => {
  const loop = loopFor({ trend: new TrendLedger({ now: () => NOW }) })
  loop.observeTrend({
    topic: 'python-release',
    claim: 'An old claim.',
    sourceUrl: 'https://www.python.org/downloads/',
    observedAt: new Date(NOW - 100 * DAY).toISOString(), // 100 days old, ttl 30
    ttlDays: 30,
    licence: 'MIT',
  })
  assert.equal(loop.currencyOf('python-release').abstained, true)
  assert.throws(() => loop.assertCurrent('python-release'), (e) => e.code === 'stale_source')
})

test('runTask refuses a task whose required-currency topic is stale, as a recorded stale_source refusal', () => {
  const loop = loopFor({ trend: new TrendLedger({ now: () => NOW }) })
  const root = makeTree('stale', SMALL); cleanup.push(root)
  const { materialise, stream } = makeLineCountExecutors({ roots: [root] })
  const task = {
    id: 'count-lines-stale',
    capabilities: ['tree.line-count'],
    root,
    extensions: ['.mjs'],
    requiresCurrency: 'python-release', // never observed -> abstained
  }
  const episode = loop.runTask(task, { candidates: [materialise, stream], acceptance: acceptanceFor(smallLines) })
  assert.equal(episode.outcome, OUTCOMES.FAILED)
  assert.equal(episode.failureKind, FAILURE_KINDS.NO_ROUTE)
  assert.equal(episode.route.refused.code, 'stale_source', 'the refusal names the currency it could not verify')
  assert.match(episode.because, /refusing to assert currency/)
})

test('runTask proceeds when the required-currency topic is current', () => {
  const loop = loopFor({ trend: new TrendLedger({ now: () => NOW }) })
  loop.observeTrend({
    topic: 'python-release',
    claim: 'Python 3.13 is current.',
    sourceUrl: 'https://www.python.org/downloads/',
    observedAt: new Date(NOW).toISOString(),
    ttlDays: 30,
    licence: 'MIT',
  })
  const root = makeTree('fresh', SMALL); cleanup.push(root)
  const { materialise, stream } = makeLineCountExecutors({ roots: [root] })
  const task = {
    id: 'count-lines-fresh',
    capabilities: ['tree.line-count'],
    root,
    extensions: ['.mjs'],
    requiresCurrency: 'python-release',
  }
  const episode = loop.runTask(task, { candidates: [materialise, stream], acceptance: acceptanceFor(smallLines) })
  assert.equal(episode.route.refused, null, 'a current topic must not refuse the task')
  assert.equal(episode.outcome, OUTCOMES.SUCCESS)
})

// --- person-aware: affect.history ----------------------------------------------

test('person-awareness is unavailable until an affect module is configured', () => {
  const loop = loopFor()
  assert.throws(() => loop.personaContext({ userId: 'u1', messages: [], consent: { approvedBy: 'user', purpose: 'personal_context' } }),
    (e) => e.code === 'no_affect')
})

test('the loop reads the person only under explicit consent and never diagnoses', () => {
  const loop = loopFor({ affect: { signalsFrom, trajectory } })
  const CONSENT = { approvedBy: 'user', purpose: 'personal_context' }
  const history = [
    { id: 'm1', role: 'user', text: 'I am stuck on this', at: new Date(NOW).toISOString() },
    { id: 'm2', role: 'assistant', text: 'Let me help' },
    { id: 'm3', role: 'user', text: 'thanks a lot, that works perfectly', at: new Date(NOW).toISOString() },
    { id: 'm4', role: 'user', text: 'can you explain this function?', at: new Date(NOW).toISOString() },
  ]
  // No consent -> the affect module refuses, and the loop forwards that refusal.
  assert.throws(() => loop.personaContext({ userId: 'u1', messages: history }),
    (e) => e.code === 'consent_required')
  // With consent -> citeable signals, an abstention for the neutral message, and a trajectory.
  const result = loop.personaContext({ userId: 'u1', messages: history, consent: CONSENT })
  assert.deepEqual(result.signals.map((s) => s.state), ['stuck', 'pleased'])
  assert.equal(result.abstained.length, 1, 'the neutral user message is abstained, not read as a feeling')
  assert.equal(result.trajectory.changed, true)
  assert.match(result.statement, /not a diagnosis/i)
})

// --- improve via verified experience: the OBSERVE -> REUSE spine ---------------

function passingChecks() {
  return [{ name: 'sanity', run: () => ({ passed: true, detail: 'ok' }) }]
}

test('learnAndReuse turns a verified success into a promoted, reusable skill', () => {
  const loop = loopFor()
  const root = makeTree('learn', SMALL); cleanup.push(root)
  const { materialise, stream } = makeLineCountExecutors({ roots: [root] })
  const task = { id: 'count-lines-learn', capabilities: ['tree.line-count'], root, extensions: ['.mjs'] }

  const { episode, skill } = loop.learnAndReuse({
    task,
    candidates: [materialise, stream],
    acceptance: acceptanceFor(smallLines),
    name: 'line-count-stream',
    version: '0.1.0',
    checks: passingChecks(),
  })

  assert.equal(episode.outcome, OUTCOMES.SUCCESS, 'the task itself succeeded and verified')
  assert.ok(skill.promoted, 'the verified success was promoted into a skill')
  assert.equal(skill.descriptor.state, SKILL_STATES.VALIDATED)
  assert.equal(loop.registry.describe('line-count-stream').state, SKILL_STATES.VALIDATED)
})

test('learnAndReuse refuses to capture a task that did not verify or accept', () => {
  const loop = loopFor()
  const root = makeTree('learn-fail', SMALL); cleanup.push(root)
  const { materialise, stream } = makeLineCountExecutors({ roots: [root] })
  // Acceptance asks for 999 lines; the verified answer is 5 -> failure, not a capturable skill.
  const task = { id: 'count-lines-fail', capabilities: ['tree.line-count'], root, extensions: ['.mjs'] }
  const { episode, skill } = loop.learnAndReuse({
    task,
    candidates: [materialise, stream],
    acceptance: acceptanceFor(999),
    name: 'never-promoted',
    version: '0.1.0',
    checks: passingChecks(),
  })
  assert.equal(episode.outcome, OUTCOMES.FAILED)
  assert.equal(skill, null, 'nothing was stored from a run that did not verify/accept')
  assert.throws(() => loop.registry.describe('never-promoted'), 'no skill was installed for a run that did not verify/accept')
})

test('the loop still refuses to propose a skill from an unverified episode', () => {
  const loop = loopFor()
  const root = makeTree('unverified', SMALL); cleanup.push(root)
  const { materialise } = makeLineCountExecutors({ roots: [root] })
  const task = { id: 'count-lines-unv', capabilities: ['tree.line-count'], root, extensions: ['.mjs'] }
  const episode = loop.runTask(task, { candidates: [materialise], acceptance: acceptanceFor(smallLines) })
  // With only one candidate there is no independent verifier, so the episode is inconclusive.
  assert.notEqual(episode.outcome, OUTCOMES.SUCCESS)
  assert.throws(() => loop.proposeSkill({ episode, name: 'x' }), (e) => e.code === 'not_a_verified_success')
})

// --- explain carries the person-aware context without changing existing fields ---

test('explain carries an optional persona context and stays null without one', () => {
  const loop = loopFor()
  const root = makeTree('explain', SMALL); cleanup.push(root)
  const { materialise, stream } = makeLineCountExecutors({ roots: [root] })
  const task = { id: 'count-lines-explain', capabilities: ['tree.line-count'], root, extensions: ['.mjs'] }
  const episode = loop.runTask(task, { candidates: [materialise, stream], acceptance: acceptanceFor(smallLines) })
  const without = loop.explain({ episode })
  assert.equal(without.persona, null, 'no persona supplied -> null, unchanged contract')
  const persona = { signals: [{ messageId: 'm1', state: 'stuck' }], trajectory: { changed: false } }
  const withP = loop.explain({ episode, persona })
  assert.deepEqual(withP.persona, persona)
  // The rest of the contract is untouched.
  assert.equal(withP.text, without.text)
  assert.equal(withP.factsBlock, without.factsBlock)
})
