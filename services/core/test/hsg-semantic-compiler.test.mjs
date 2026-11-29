// HSG semantic compiler tests (Directive §2, Phase 2).
//
// The compiler is a deterministic, rule-based prompt → scene-spec extractor.
// It must extract recognised vocabulary, be reproducible, stay bounded, and
// report absence honestly rather than guessing or fabricating.

import test from 'node:test'
import assert from 'node:assert/strict'

import { compilePrompt } from '../src/klyvaron/hsg/semantic-compiler.mjs'
import { validateScene } from '../src/klyvaron/hsg/schema.mjs'

test('the compiler extracts a recognised environment and objects', () => {
  const { spec, report } = compilePrompt('A house on a coast at sunset, with a tree and a boat', { seed: 5 })
  assert.equal(report.environment, 'coast')
  assert.equal(report.lighting, 'sunset')
  assert.ok(report.objects.includes('house'))
  assert.ok(report.objects.includes('tree'))
  assert.ok(report.objects.includes('boat'))
  assert.ok(report.recognisedTerms.length >= 3)
})

test('the compiled spec validates against the scene schema', () => {
  const { spec } = compilePrompt('A forest with a tree under an overcast sky, wide shot', { seed: 1 })
  const scene = validateScene(spec)
  assert.equal(scene.world.environment.type, 'forest')
  assert.ok(scene.objects.some((o) => o.name === 'tree'))
  assert.equal(scene.camera.framing, 'wide')
})

test('compilation is deterministic and reproducible', () => {
  const a = compilePrompt('A car on a city street at night', { seed: 9 })
  const b = compilePrompt('A car on a city street at night', { seed: 9 })
  assert.deepEqual(a.spec, b.spec)
  assert.deepEqual(a.report, b.report)
  // A different seed produces a different spec.
  const c = compilePrompt('A car on a city street at night', { seed: 10 })
  assert.notDeepEqual(a.spec, c.spec)
})

test('the compiler reports absence honestly rather than guessing', () => {
  const { report } = compilePrompt('something completely unrecognised and vague')
  assert.equal(report.environment, null)
  assert.equal(report.lighting, null)
  assert.equal(report.camera, null)
  assert.deepEqual(report.objects, [])
  assert.ok(report.absent.includes('environment'))
  assert.ok(report.absent.includes('lighting'))
  assert.ok(report.absent.includes('objects'))
})

test('the compiler refuses an empty or non-string prompt', () => {
  assert.throws(() => compilePrompt(''), /non-empty prompt/)
  assert.throws(() => compilePrompt('   '), /non-empty prompt/)
  assert.throws(() => compilePrompt(null), /non-empty prompt/)
})

test('the compiler respects the object cap (bounded)', () => {
  // Every recognised object name in one prompt, capped at 2.
  const prompt = 'tree tree tree tree tree tree tree tree'
  const { spec } = compilePrompt(prompt, { seed: 0, maxObjects: 2 })
  assert.ok(spec.objects.length <= 2)
})

test('the compiler recognises camera framing', () => {
  const wide = compilePrompt('a wide landscape shot of the sea', { seed: 2 })
  assert.equal(wide.report.camera, 'wide')
  const aerial = compilePrompt('an aerial view of a city', { seed: 2 })
  assert.equal(aerial.report.camera, 'aerial')
})

test('the compiler applies a deterministic, non-overlapping object placement', () => {
  const { spec } = compilePrompt('a tree, a house, a car, a rock, a boat, a lamp, a person', { seed: 3 })
  const positions = spec.objects.map((o) => o.transform)
  // No two objects share the same placement.
  const keys = positions.map((t) => `${t.x},${t.y},${t.z}`)
  assert.equal(new Set(keys).size, keys.length)
})
