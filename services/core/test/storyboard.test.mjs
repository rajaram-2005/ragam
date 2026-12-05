// Video storyboard and timeline tests (Directive §11, Phase 5).
//
// The storyboard is the Video Studio's production planning surface. These
// tests assert it validates shots fail-closed, builds a correct timeline,
// composes a bounded render prompt, refuses over-budget timelines, and that
// the even-distribution helper is deterministic. No provider is ever called.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createStoryboard,
  evenlyDistribute,
  StoryboardError,
  STORYBOARD_LIMITS,
} from '../src/media/storyboard.mjs'

test('a valid storyboard builds a timeline with cumulative offsets', () => {
  const board = createStoryboard({
    shots: [
      { prompt: 'a wide coastal shot', durationMs: 2000 },
      { prompt: 'a close-up of waves', durationMs: 1500 },
      { prompt: 'the lighthouse at dusk', durationMs: 1000 },
    ],
    aspectRatio: '16:9',
  })
  assert.equal(board.shotCount, 3)
  assert.equal(board.totalDurationMs, 4500)
  assert.equal(board.aspectRatio, '16:9')

  const [first, second, third] = board.shots
  assert.equal(first.offsetMs, 0)
  assert.equal(first.endMs, 2000)
  assert.equal(second.offsetMs, 2000)
  assert.equal(second.endMs, 3500)
  assert.equal(third.offsetMs, 3500)
  assert.equal(third.endMs, 4500)
})

test('the composed render prompt is bounded and traceable to each shot', () => {
  const board = createStoryboard({
    shots: [
      { prompt: 'first shot', durationMs: 1000 },
      { prompt: 'second shot', durationMs: 1000 },
    ],
  })
  assert.match(board.composedPrompt, /\[shot 1, 1000ms\] first shot/)
  assert.match(board.composedPrompt, /\[shot 2, 1000ms\] second shot/)
  // The composed prompt stays within the single-prompt bound the render queue accepts.
  assert.ok(board.composedPrompt.length <= STORYBOARD_LIMITS.MAX_SHOT_PROMPT * STORYBOARD_LIMITS.MAX_SHOTS + 1000)
})

test('a storyboard fails closed on a bad shot, naming the field', () => {
  assert.throws(() => createStoryboard({ shots: [{ prompt: 'x', durationMs: 1000 }] }),
    (error) => error instanceof StoryboardError && error.field === 'shots[0].prompt')
  assert.throws(() => createStoryboard({ shots: [{ prompt: 'valid prompt', durationMs: 10 }] }),
    (error) => error instanceof StoryboardError && error.field === 'shots[0].durationMs')
  assert.throws(() => createStoryboard({ shots: [{ prompt: 'valid prompt' }] }),
    (error) => error instanceof StoryboardError && error.field === 'shots[0].durationMs')
})

test('a storyboard fails closed on an empty or oversized shot list', () => {
  assert.throws(() => createStoryboard({ shots: [] }), StoryboardError)
  assert.throws(() => createStoryboard({}), StoryboardError)
  assert.throws(() => createStoryboard({ shots: 'not an array' }), StoryboardError)
  const tooMany = Array.from({ length: STORYBOARD_LIMITS.MAX_SHOTS + 1 }, (_, i) => ({ prompt: `shot ${i}`, durationMs: 1000 }))
  assert.throws(() => createStoryboard({ shots: tooMany }), StoryboardError)
})

test('an over-budget timeline is refused', () => {
  const shots = Array.from({ length: STORYBOARD_LIMITS.MAX_SHOTS }, (_, i) => ({ prompt: `shot ${i}`, durationMs: STORYBOARD_LIMITS.MAX_DURATION_MS }))
  assert.throws(() => createStoryboard({ shots }),
    (error) => error instanceof StoryboardError && error.field === 'shots')
})

test('evenlyDistribute splits a budget deterministically within the shot limits', () => {
  const shots = evenlyDistribute(6000, 3)
  assert.equal(shots.length, 3)
  assert.equal(shots.reduce((sum, s) => sum + s.durationMs, 0), 6000)
  for (const shot of shots) {
    assert.ok(shot.durationMs >= STORYBOARD_LIMITS.MIN_DURATION_MS && shot.durationMs <= STORYBOARD_LIMITS.MAX_DURATION_MS)
  }
  // The same inputs give the same output.
  assert.deepEqual(evenlyDistribute(6000, 3), shots)

  assert.throws(() => evenlyDistribute(10, 3), StoryboardError)
  assert.throws(() => evenlyDistribute(6000, 0), StoryboardError)
})

test('the storyboard render route validates the plan fail-closed over HTTP', async (t) => {
  const { createServer } = await import('node:http')
  const { mkdtempSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { OnlineApp, fixtureAccount } = await import('./helpers/account-session.mjs')

  const dir = mkdtempSync(join(tmpdir(), 'ragam-storyboard-route-'))
  const app = new OnlineApp({ dataDir: dir, ownerEmail: 'owner@example.test', registrationEnabled: true, timeoutMs: 2000 })
  const server = app.server()
  const url = await new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)))
  t.after(() => { server.closeAllConnections(); server.close(() => {}); app.ledger.close() })

  const request = async (method, path, body, { cookie = '' } = {}) => {
    const headers = { cookie, 'x-aetheris-request': '1' }
    if (body) headers['content-type'] = 'application/json'
    const response = await fetch(url + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }
  const cookieOf = (response) => response.headers.get('set-cookie').split(';')[0]

  const reg = await fixtureAccount(app, { email: 'owner@example.test', password: 'a-long-owner-password' })
  const ownerCookie = cookieOf(reg)
  assert.equal(reg.status, 201)

  // An invalid storyboard is refused before any render, naming the storyboard.
  const invalid = await request('POST', '/api/video/storyboard', { shots: [{ prompt: 'x', durationMs: 1000 }] }, { cookie: ownerCookie })
  assert.equal(invalid.status, 400)
  assert.equal(invalid.data.error, 'invalid_storyboard')

  // A valid storyboard passes validation and reaches the video stage, which
  // fails here only because no video provider is configured — not because of
  // the storyboard. This proves the plan was accepted, not silently dropped.
  const valid = await request('POST', '/api/video/storyboard', {
    shots: [{ prompt: 'a wide coastal shot', durationMs: 2000 }, { prompt: 'a close-up', durationMs: 1500 }],
    aspectRatio: '16:9',
  }, { cookie: ownerCookie })
  assert.notEqual(valid.status, 400, 'a valid storyboard must not be refused as invalid')
  assert.notEqual(valid.data.error, 'invalid_storyboard')

  // The plan was audited as queued even though the render could not proceed.
  const events = app.ledger.query({ category: 'media' }).filter((e) => e.action === 'storyboard_render')
  assert.equal(events.length, 1)
  assert.equal(events[0].detail.shotCount, 2)
  assert.equal(events[0].detail.totalDurationMs, 3500)
})
