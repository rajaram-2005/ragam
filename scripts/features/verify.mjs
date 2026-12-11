#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCatalog, qualifyFeatures, ROOT } from './catalog.mjs'

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
export const SUITES = [
  { id: 'build', command: npm, args: ['run', 'web:build'] },
  { id: 'core', command: npm, args: ['run', 'test:core'] },
  { id: 'web', command: npm, args: ['run', 'test:web'] },
  { id: 'fabric', command: npm, args: ['run', 'test:fabric'] },
  { id: 'desktop', command: npm, args: ['run', 'desktop:test'] },
  { id: 'telegram', command: npm, args: ['run', 'test:telegram'] },
  { id: 'security', command: npm, args: ['run', 'release:security:test'] },
  { id: 'catalog', command: process.execPath, args: ['--test', 'scripts/features/catalog.test.mjs'] },
  { id: 'docs', command: process.execPath, args: ['--test', 'services/core/test/docs.test.mjs'] },
  { id: 'api', command: npm, args: ['run', 'api:check'] },
  { id: 'personal-http', command: process.execPath, args: ['scripts/release/e2e-qualification.mjs', '--profile', 'personal'] },
  { id: 'account-isolation-http', command: process.execPath, args: ['scripts/release/e2e-qualification.mjs', '--profile', 'account-isolation'] },
  { id: 'browser', command: process.execPath, args: ['scripts/features/browser/verify.mjs'] },
]
export function parseArgs(args) {
  const options = { suites: [], requireOperational: false }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--require-operational') options.requireOperational = true
    else if (['--suite', '--out'].includes(args[i])) {
      const key = args[i++], value = args[i]
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${key}`)
      if (key === '--suite') {
        if (!SUITES.some(s => s.id === value)) throw new Error(`Unknown suite: ${value}`)
        if (!options.suites.includes(value)) options.suites.push(value)
      } else {
        if (!isAbsolute(value)) throw new Error('--out must be an absolute NEW private directory')
        options.out = value
      }
    } else throw new Error(`Unknown argument: ${args[i]}`)
  }
  return options
}
export function summarize(features, executions, requireOperational = false) {
  const failed = executions.some(s => s.status === 'FAIL')
  const complete = SUITES.every(s => executions.some(e => e.id === s.id && e.status === 'PASS'))
  const operational = complete && features.every(f => f.operationalStatus === 'AUTOMATED CONTRACT VERIFIED')
  return { automatedStatus: failed ? 'FAIL' : complete ? 'PASS' : 'NOT TESTED', operationalStatus: operational ? 'AUTOMATED CONTRACT VERIFIED' : 'NOT FULLY QUALIFIED', exitCode: failed || (requireOperational && !operational) ? 1 : complete ? 0 : 2 }
}
export function evidencePasses(id, evidence) {
  if (id === 'browser') return evidence.schema === 'ragam-workspace-browser/1'
    && evidence.status === 'PASS' && evidence.checks?.length >= 13
    && evidence.checks.every(check => check.status === 'PASS')
    && evidence.errors?.length === 0 && evidence.externalAttempts?.length === 0
    && evidence.mockedResponses === 0 && evidence.webSecurityDisabled === false
  return evidence.schema === 'ragam-e2e-qualification/1'
    && evidence.workspaceMode === (id === 'personal-http' ? 'personal' : 'account-isolation')
    && evidence.fail === 0 && evidence.pass >= 20
    && evidence.results?.length === evidence.pass && evidence.results.every(check => check.status === 'PASS')
    && evidence.liveThirdPartyCalls === 0
}
function execute(suite, dir) {
  return new Promise(resolveRun => {
    const log = join(dir, `${suite.id}.log`)
    const fd = openSync(log, 'wx', 0o600)
    const started = Date.now()
    const args = [...suite.args]
    if (suite.id.endsWith('-http') || suite.id === 'browser') args.push('--out', join(dir, `${suite.id}.json`))
    const child = spawn(suite.command, args, { cwd: ROOT, env: process.env, stdio: ['ignore', fd, fd], shell: process.platform === 'win32' && suite.command === npm })
    closeSync(fd)
    let error
    child.once('error', err => { error = err.code })
    child.once('close', code => {
      let status = code === 0 && !error ? 'PASS' : 'FAIL'
      // Require the workflow evidence as well as exit status, not log claims.
      if (status === 'PASS' && (suite.id.endsWith('-http') || suite.id === 'browser')) {
        try {
          const evidence = JSON.parse(readFileSync(join(dir, `${suite.id}.json`), 'utf8'))
          if (!evidencePasses(suite.id, evidence)) status = 'FAIL'
        } catch { status = 'FAIL' }
      }
      resolveRun({ id: suite.id, status, exitCode: code, ...(error ? { error } : {}), elapsedMs: Date.now() - started, log })
    })
  })
}
async function main() {
  const options = parseArgs(process.argv.slice(2))
  const catalog = loadCatalog()
  let dir
  if (options.out) {
    dir = resolve(options.out)
    if (existsSync(dir)) throw new Error('--out must not already exist; never use a personal workspace directory')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  } else dir = mkdtempSync(join(tmpdir(), 'ragam-feature-qualification-'))
  const selected = options.suites.length ? SUITES.filter(s => options.suites.includes(s.id) || (s.id === 'build' && options.suites.includes('browser'))) : SUITES
  const executions = []
  for (const suite of selected) {
    console.log(`RUN ${suite.id}`)
    const result = suite.id === 'browser' && executions.some(s => s.id === 'build' && s.status !== 'PASS')
      ? { id: suite.id, status: 'NOT TESTED', reason: 'Production UI build failed; stale assets must not be qualified.' }
      : await execute(suite, dir)
    executions.push(result)
    console.log(`${result.status} ${suite.id} (${result.log})`)
  }
  const features = qualifyFeatures(catalog, executions)
  const summary = summarize(features, executions, options.requireOperational)
  const report = { schema: 'ragam-workspace-features/1', createdAt: new Date().toISOString(), summary, executions, features }
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
  console.log(`${summary.automatedStatus} automated; ${summary.operationalStatus}. Evidence: ${join(dir, 'report.json')}`)
  process.exitCode = summary.exitCode
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1 })
