// Deterministic qualification only. Intentionally no vendor URLs, credentials or live mode.
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { providerQualificationMatrix } from '../../services/core/src/online/provider-qualification.mjs'
const suites = ['online-wires', 'online-world-providers', 'provider-adapters', 'provider-adapters-integration']
const args = ['--test', '--test-concurrency=1', ...suites.map((name) => `services/core/test/${name}.test.mjs`)]
const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 })
const report = {
  mode: 'offline_contract_fixtures', suiteResult: result.status === 0 ? 'PASS' : 'FAIL',
  tests: Number(/^# tests (\d+)$/m.exec(result.stdout ?? '')?.[1] ?? 0),
  providers: providerQualificationMatrix(),
  limitations: ['Suite-level results do not establish per-account authentication or live inference.', 'Diffusers remains pending.', 'Live requests must use the existing owner-authorized inference verification endpoint in hosted mode; this runner cannot make them.'],
}
const output = process.argv[process.argv.indexOf('--output') + 1]
if (process.argv.includes('--output') && output) writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
console.log(JSON.stringify({ mode: report.mode, suiteResult: report.suiteResult, tests: report.tests, providerCount: report.providers.length }))
if (result.status !== 0) { console.error(result.stdout); console.error(result.stderr); process.exitCode = 1 }
