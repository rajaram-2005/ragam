import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { GUIDE, INVENTORY, ROOT, loadCatalog, parseInventory, qualifyFeatures, renderGuide } from './catalog.mjs'
import { SUITES, evidencePasses, parseArgs, summarize } from './verify.mjs'

const catalog = loadCatalog()
const passing = SUITES.map(({ id }) => ({ id, status: 'PASS' }))
test('all 70 active features have existing source/spec/test links and known suites', () => {
  assert.equal(catalog.length, 70)
  for (const feature of catalog) {
    assert.ok(feature.sources.length && feature.tests.length && feature.suites.length)
    for (const suite of feature.suites) assert.ok(SUITES.some(s => s.id === suite), suite)
  }
  assert.equal(readFileSync(resolve(ROOT, GUIDE), 'utf8'), renderGuide(catalog))
})
test('inventory drift, missing entries and duplicate IDs require explicit review', () => {
  const inventory = readFileSync(resolve(ROOT, INVENTORY), 'utf8')
  assert.throws(() => parseInventory(''))
  assert.throws(() => parseInventory(inventory.replace(/^\|\s*70\s*\|.*$/m, '')))
  assert.throws(() => parseInventory(inventory.replace(/^\|\s*70\s*\|/m, '| 69 |')))
})
test('no execution and partial runs never imply full coverage', () => {
  assert.ok(qualifyFeatures(catalog, []).every(f => f.regressionStatus === 'NOT TESTED'))
  const executions = [{ id: 'personal-http', status: 'PASS' }]
  assert.equal(summarize(qualifyFeatures(catalog, executions), executions).automatedStatus, 'NOT TESTED')
  assert.equal(summarize(qualifyFeatures(catalog, executions), executions).exitCode, 2)
})
test('a failed suite fails relevant contracts and the overall automated run', () => {
  const executions = passing.map(s => s.id === 'web' ? { ...s, status: 'FAIL' } : s)
  const features = qualifyFeatures(catalog, executions)
  assert.equal(features.find(f => f.id === 10).regressionStatus, 'FAIL')
  assert.equal(summarize(features, executions).exitCode, 1)
})
test('passing automation never erases owner requirements or implementation gaps', () => {
  const features = qualifyFeatures(catalog, passing)
  assert.ok(features.every(f => f.regressionStatus === 'PASS'))
  assert.equal(features.find(f => f.id === 23).operationalStatus, 'IMPLEMENTATION GAP')
  assert.equal(features.find(f => f.id === 57).operationalStatus, 'IMPLEMENTATION GAP')
  assert.equal(features.find(f => f.id === 61).operationalStatus, 'OWNER QUALIFICATION REQUIRED')
  assert.equal(summarize(features, passing).automatedStatus, 'PASS')
  assert.equal(summarize(features, passing, true).exitCode, 1)
  assert.equal(summarize(features, passing).operationalStatus, 'NOT FULLY QUALIFIED')
})
test('CLI refuses unknown suites/arguments and unsafe evidence destinations', () => {
  assert.deepEqual(parseArgs(['--suite', 'browser', '--suite', 'browser']).suites, ['browser'])
  assert.equal(parseArgs(['--require-operational']).requireOperational, true)
  for (const args of [['--suite'], ['--suite', 'imaginary'], ['--out', 'relative'], ['--skip-failures']]) assert.throws(() => parseArgs(args))
})

test('evidence must match the executed profile, with no failed checks or live calls', () => {
  const http = { schema: 'ragam-e2e-qualification/1', workspaceMode: 'personal', fail: 0, pass: 24, results: Array.from({ length: 24 }, () => ({ status: 'PASS' })), liveThirdPartyCalls: 0 }
  assert.equal(evidencePasses('personal-http', http), true)
  for (const change of [{ workspaceMode: 'account-isolation' }, { liveThirdPartyCalls: 1 }, { results: [] }, { fail: 1 }, { schema: 'unknown' }]) assert.equal(evidencePasses('personal-http', { ...http, ...change }), false)
  assert.equal(evidencePasses('browser', { status: 'PASS', checks: [] }), false)
})
