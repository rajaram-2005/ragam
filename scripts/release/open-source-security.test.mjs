import test from 'node:test'
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyGitleaksReviews, applySemgrepReviews, assertDastConfig, excludedWorktreeClass, parseBuildxImageInspection, renderSecurityStepSummary, renderSecurityFailureAnnotations, zapVersionProbeOutcome, classifyZapFailure, zapTargetHealthPassed, zapDnsHosts, zapTargetIp, zapExceptionFacts } from './open-source-security.mjs'
import {
  gateFromScanner,
  TRIVY_PIP_REQUIREMENTS_LOCK_PATTERN,
  normalizeGitleaksJson,
  normalizeSemgrepJson,
  normalizeTrivyJson,
  normalizeZapJson,
  renderZapHtml,
  safeRelativePath,
  sanitizeSarif,
  sanitizeZapHtml,
  sha256,
  summarizeFindings,
  trivyFindings,
  zapFindings,
  zapActiveScanOutcome,
} from './open-source-security-utils.mjs'

const fixtureSecret = ['fixture', 'secret', 'value', 'MUST', 'NEVER', 'BE', 'PERSISTED', '9f41'].join('_')

test('Trivy builds the same source-locked Caddy edge as production without vulnerability suppressions', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const compose = readFileSync(join(root, 'compose.yaml'), 'utf8')
  const lock = JSON.parse(readFileSync(join(root, 'security/scanner-versions.json'), 'utf8'))
  const scanner = readFileSync(join(root, 'scripts/release/open-source-security.mjs'), 'utf8')
  const dockerfile = readFileSync(join(root, 'Dockerfile.edge'), 'utf8')
  const dast = readFileSync(join(root, 'security/dast/compose.yaml'), 'utf8')
  const lan = readFileSync(join(root, 'scripts/Start-Lan-Ragam.ps1'), 'utf8')
  const edge = compose.match(/^  caddy:\n(?:(?!^  [a-z0-9_-]+:)[\s\S])*?^[ \t]*image:[ \t]*(\S+)[ \t]*$/m)?.[1] ?? null
  assert.equal(edge, lock.edgeProxy.image)
  assert.equal(sha256(dockerfile), lock.edgeProxy.dockerfileSha256)
  assert.ok(dockerfile.includes(`FROM ${lock.edgeProxy.baseImage}\n`))
  assert.match(lock.edgeProxy.baseImage, /@sha256:[a-f0-9]{64}$/)
  for (const config of [compose, dast]) assert.match(config, /dockerfile: Dockerfile\.edge/)
  assert.ok(dast.includes(`image: ${edge}`))
  assert.ok(lan.includes(`--env RAGAM_BASIC_PASSWORD ${edge} sh`))
  assert.match(lan, /docker compose build caddy/)
  assert.match(dockerfile, /FROM golang:1\.27\.5-alpine3\.24/)
  assert.match(dockerfile, /certificates@v0\.30\.3-0\.20261105213751-6d5a251fbe01/)
  assert.match(dockerfile, /! go list -m all \| grep -q '\^github.com\/go-jose\/go-jose\/v3 '/)
  assert.ok(dockerfile.includes('github.com/klauspost/compress@v1.20.2'))
  assert.ok(dockerfile.includes("test \"$(go list -m -f '{{.Version}}' github.com/klauspost/compress)\" = v1.20.2"))
  assert.match(dockerfile, /RUN apk upgrade --no-cache/)
  assert.match(dockerfile, /caddy validate --config/)
  assert.match(dockerfile, /caddy adapt --config/)
  assert.match(dockerfile, /USER 10001:10001/)
  assert.match(dockerfile, /^HEALTHCHECK /m)
  assert.match(scanner, /'build', 'core', 'web', 'edge'/)
  assert.match(scanner, /name: 'edge', image: LOCK.edgeProxy.image, stem: 'trivy-container-edge' \}/)
  assert.match(scanner, /sha256\(edgeDockerfile\) !== LOCK.edgeProxy.dockerfileSha256/)
  assert.match(scanner, /label: `container-image-\$\{item\.name\}-vulnerabilities-and-secrets`/)
})

test('Trivy lockfile pattern targets the exact Fabric requirements.lock name', () => {
  assert.equal(TRIVY_PIP_REQUIREMENTS_LOCK_PATTERN, String.raw`pip:requirements\.lock`)
})

test('Trivy config scan omits the unsupported image/filesystem scanner selector', () => {
  const runner = readFileSync(new URL('./open-source-security.mjs', import.meta.url), 'utf8')
  const start = runner.indexOf("label: 'repository-infrastructure-and-configuration'")
  const end = runner.indexOf('if (!docker.ok)', start)
  assert.notEqual(start, -1)
  assert.notEqual(end, -1)
  const configScan = runner.slice(start, end)
  assert.match(configScan, /baseArgs:\s*\[\s*\/\/[\s\S]*?'config'/)
  assert.doesNotMatch(configScan.replace(/^\s*\/\/.*$/gm, ''), /--scanners/)
})

test('Semgrep disables network version checks, inline nosem, and checked-in ignore files', () => {
  const runner = readFileSync(new URL('./open-source-security.mjs', import.meta.url), 'utf8')
  assert.match(runner, /--disable-version-check/)
  assert.match(runner, /--disable-nosem/)
  assert.match(runner, /function semgrepSuppressionReason/)
  assert.match(runner, /suppressions: false/)
})

test('the explicit no-download policy covers every pinned scanner installer', () => {
  const runner = readFileSync(new URL('./open-source-security.mjs', import.meta.url), 'utf8')
  for (const name of ['ensureSemgrep', 'ensureGitleaks', 'ensureTrivy']) {
    const start = runner.indexOf(`function ${name}(`)
    assert.notEqual(start, -1, `${name} must exist`)
    const nextFunction = runner.indexOf('function ', start + 1)
    const source = runner.slice(start, nextFunction < 0 ? undefined : nextFunction)
    assert.match(source, /if \(TOOL_NO_DOWNLOAD\)/, `${name} must refuse automatic downloads when the policy is set`)
  }
})

test('the local .aetheris-data store has separate classification and exclusion-only reporting', () => {
  assert.equal(excludedWorktreeClass('.aetheris-data/accounts/store.sqlite'), 'user-data')
  assert.equal(excludedWorktreeClass('services/core/.aetheris-data/private.json'), 'user-data')
  assert.equal(excludedWorktreeClass('services/core/src/store.mjs'), null)
  const runner = readFileSync(new URL('./open-source-security.mjs', import.meta.url), 'utf8')
  assert.match(runner, /status', '--porcelain=v1', '--untracked-files=all'.*USER_DATA_GIT_PATHSPECS/)
  assert.match(runner, /diff', '--binary', 'HEAD'.*USER_DATA_GIT_PATHSPECS/)
  assert.match(runner, /contentRead: false/)
  assert.match(runner, /historicalUserDataPathInventory/)
  assert.match(runner, /historyUserDataContentsRead: false/)
})

function passingEvidence(overrides = {}) {
  return gateFromScanner({
    executed: true,
    complete: true,
    validated: true,
    cleanCheckout: true,
    findings: [],
    ...overrides,
  })
}

test('the OSS workflow blocks scanner failures on PRs and every configured ref', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/open-source-security.yml', import.meta.url), 'utf8')
  assert.match(workflow, /^on:/m)
  assert.match(workflow, /pull_request:/)
  assert.match(workflow, /push:/)
  assert.match(workflow, /workflow_dispatch:/)
  assert.match(workflow, /pull_request:\s*\n\s+branches: \[main, 'release\/\*\*'\]/)
  assert.match(workflow, /push:\s*\n\s+branches: \[main, 'release\/\*\*', 'arena\/\*\*'\]/)
  assert.match(workflow, /runs-on: ubuntu-latest/)
  const qualificationStart = workflow.indexOf('  open-source-qualification:')
  assert.notEqual(qualificationStart, -1)
  const qualificationJob = workflow.slice(qualificationStart)
  const scannerStart = qualificationJob.indexOf('      - name: Run the four independent OSS release gates')
  const scannerEnd = qualificationJob.indexOf('      - name:', scannerStart + 1)
  assert.notEqual(scannerStart, -1)
  assert.notEqual(scannerEnd, -1)
  const scannerStep = qualificationJob.slice(scannerStart, scannerEnd)
  assert.doesNotMatch(scannerStep, /continue-on-error:/)
  assert.ok(scannerStep.includes('run: npm run release:security:full'))
  assert.ok(qualificationJob.includes('Clarify OSS qualification status'))
  assert.ok(qualificationJob.includes('blocking on every configured ref'))
  assert.doesNotMatch(qualificationJob, /continue-on-error:/)
  const uploadStart = qualificationJob.indexOf('      - name: Upload sanitized OSS scanner reports and unified evidence')
  assert.notEqual(uploadStart, -1)
  const uploadStep = qualificationJob.slice(uploadStart)
  assert.ok(uploadStep.includes('if: always()'))
  assert.ok(uploadStep.includes('source-inventory.json'))
  assert.ok(uploadStep.includes('retention-days: 30'))
  const runnerTestsJob = workflow.slice(workflow.indexOf('  security-runner-tests:'), qualificationStart)
  assert.doesNotMatch(runnerTestsJob, /continue-on-error:/, 'security runner regression tests remain blocking')
  const desktop = readFileSync(new URL('../../.github/workflows/desktop.yml', import.meta.url), 'utf8')
  assert.match(desktop, /npm audit --prefix apps\/desktop --audit-level=low/)
  const auditStep = desktop.slice(desktop.indexOf('      - name: Audit desktop'), desktop.indexOf('      - name: Verify the cross-platform'))
  assert.doesNotMatch(auditStep, /continue-on-error|\|\| true/)
  assert(desktop.indexOf('Audit desktop') < desktop.indexOf('Build the React app'))
})

test('ZAP version preflight uses inline mode and accepts only bounded exit codes with an exact version match', () => {
  const source = readFileSync(fileURLToPath(new URL('./open-source-security.mjs', import.meta.url)), 'utf8')
  assert.match(source, /'zap\.sh', '-cmd', '-silent', '-version'/)
  const expected = '2.17.0'
  assert.deepEqual(zapVersionProbeOutcome({ exitCode: 0, errorCode: null, signal: null }, expected, expected), {
    complete: true, acceptedNonzeroExit: false,
  })
  assert.deepEqual(zapVersionProbeOutcome({ exitCode: 1, errorCode: null, signal: null }, expected, expected), {
    complete: true, acceptedNonzeroExit: true,
  })
  assert.equal(zapVersionProbeOutcome({ exitCode: 2, errorCode: null, signal: null }, expected, expected).complete, false)
  assert.equal(zapVersionProbeOutcome({ exitCode: 1, errorCode: 'ETIMEDOUT', signal: null }, expected, expected).complete, false)
  assert.equal(zapVersionProbeOutcome({ exitCode: 1, errorCode: null, signal: 'SIGTERM' }, expected, expected).complete, false)
  assert.equal(zapVersionProbeOutcome({ exitCode: 0, errorCode: null, signal: null }, '2.16.0', expected).complete, false)
})


test('ZAP DNS diagnostics expose only validated hostnames, never log lines or credentials', () => {
  const result = zapDnsHosts({ exitCode: 3, stderr: 'java.net.UnknownHostException: edge' }, 'UnknownHostException: api.vendor.example?token=secret')
  assert.deepEqual(result, ['edge', 'api.vendor.example'])
  assert.deepEqual(zapDnsHosts({ exitCode: 3, stderr: 'UnknownHostException: ../../secret' }), [])
  assert.deepEqual(zapDnsHosts({ exitCode: 3, stderr: 'UnknownHostException: edge..internal' }), [])
  assert.deepEqual(zapExceptionFacts({stdout: 'RAGAM_ZAP_EXCEPTION=IndexError:get_script_engine:123\nRAGAM_ZAP_EXCEPTION=Exception:main:456'}), ['IndexError:get_script_engine:123', 'Exception:main:456'])
  assert.deepEqual(zapExceptionFacts({stdout: 'RAGAM_ZAP_EXCEPTION=secret:main:123\nRAGAM_ZAP_EXCEPTION=Exception:secret:123\nRAGAM_ZAP_EXCEPTION=Exception:main:1 token=secret'}), [])
})

test('ZAP scans use the resolved edge IP and fetch OpenAPI through the isolated Nginx edge', () => {
  const source = readFileSync(fileURLToPath(new URL('./open-source-security.mjs', import.meta.url)), 'utf8')
  const compose = readFileSync(fileURLToPath(new URL('../../security/dast/compose.yaml', import.meta.url)), 'utf8')
  assert.ok(source.includes("'zap-full-scan.py', '-I', '-t', `http://${targetIp}:8080`"))
  assert.ok(source.includes("'-t', `http://${targetIp}:8080/openapi.yaml`, '-f', 'openapi', '-O', `${targetIp}:8080`"))
  assert.match(compose, /\.\/openapi\.yaml:\/usr\/share\/nginx\/html\/openapi\.yaml:ro/)
  assert.match(source, /const silentZap = '-silent -config callhome\.tel\.enabled=false -config autoupdate\.checkOnStart=false'/)
  assert.match(source, /'-m', '5', '-T', '20', '-z', silentZap/)
  assert.match(source, /'-z', `\$\{silentZap\} -config replacer/)
  const wrapper = readFileSync(new URL('../../security/dast/zap-api-runner.py', import.meta.url), 'utf8')
  assert.match(wrapper, /source = Path\("\/home\/zap\/\.ZAP\/policies\/API-Minimal\.policy"\)/)
  assert.match(wrapper, /shutil\.copyfile\(source, target\)/)
  assert.ok(wrapper.indexOf('shutil.copyfile(source, target)') < wrapper.indexOf('runpy.run_path(SCRIPT'))
  assert.match(compose, /zap-api-runner\.py:\/zap\/wrk\/zap-api-runner\.py:ro/)
})

test('ZAP scan target IP must be one valid IPv4 address reported after HTTP 200', () => {
  assert.equal(zapTargetIp({ exitCode: 0, errorCode: null, signal: null, stdout: 'RAGAM_DAST_HTTP_STATUS=200\nRAGAM_DAST_TARGET_IP=172.31.255.3\n' }), '172.31.255.3')
  assert.equal(zapTargetIp({ exitCode: 0, errorCode: null, signal: null, stdout: 'RAGAM_DAST_HTTP_STATUS=500\nRAGAM_DAST_TARGET_IP=172.31.255.3\n' }), null)
  assert.equal(zapTargetIp({ exitCode: 0, errorCode: null, signal: null, stdout: 'RAGAM_DAST_HTTP_STATUS=200\nRAGAM_DAST_TARGET_IP=999.1.1.1\n' }), null)
  assert.equal(zapTargetIp({ exitCode: 1, errorCode: null, signal: null, stdout: 'RAGAM_DAST_HTTP_STATUS=200\nRAGAM_DAST_TARGET_IP=172.31.255.3\n' }), null)
})

test('ZAP target health probe requires exactly one explicit HTTP 200 marker from a successful process', () => {
  const result = (stdout, overrides = {}) => ({
    exitCode: 0, errorCode: null, signal: null, stdout, ...overrides,
  })
  assert.equal(zapTargetHealthPassed(result('RAGAM_DAST_HTTP_STATUS=200\n')), true)
  assert.equal(zapTargetHealthPassed(result('starting probe\nRAGAM_DAST_HTTP_STATUS=200\nprobe complete\n')), true)
  assert.equal(zapTargetHealthPassed(result('RAGAM_DAST_HTTP_STATUS=500\n')), false)
  assert.equal(zapTargetHealthPassed(result('200\n')), false, 'an unlabelled number is not health evidence')
  assert.equal(zapTargetHealthPassed(result('RAGAM_DAST_HTTP_STATUS=200\nRAGAM_DAST_HTTP_STATUS=200\n')), false, 'duplicate markers are ambiguous')
  assert.equal(zapTargetHealthPassed(result('RAGAM_DAST_HTTP_STATUS=200\nRAGAM_DAST_HTTP_STATUS=500\n')), false, 'conflicting markers are rejected')
  assert.equal(zapTargetHealthPassed(result('')), false)
  assert.equal(zapTargetHealthPassed(result('RAGAM_DAST_HTTP_STATUS=200\n', { exitCode: 1 })), false)
  assert.equal(zapTargetHealthPassed(result('RAGAM_DAST_HTTP_STATUS=200\n', { errorCode: 'ETIMEDOUT' })), false)
  assert.equal(zapTargetHealthPassed(result('RAGAM_DAST_HTTP_STATUS=200\n', { signal: 'SIGTERM' })), false)
})

test('ZAP failure diagnostics expose only allowlisted classes, never scanner output', () => {
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: 'Permission denied: /private/path/with/token=secret' }), 'filesystem_permission')
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: 'usage: scanner.py --target URL' }), 'command_line_rejected')
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: 'Connection refused for http://edge:8080' }), 'connection_refused')
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: 'Connection refused for localhost:8090' }), 'zap_daemon_connectivity')
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: 'Connection refused for 127.0.0.1:8090' }), 'zap_daemon_connectivity')
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: 'java.net.UnknownHostException: edge' }), 'dns_resolution')
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: 'Traceback: ModuleNotFoundError' }), 'python_runtime')
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: 'unmapped failure token=secret' }), 'unclassified_nonzero_exit')
  assert.equal(classifyZapFailure({ exitCode: 3, stderr: '', stdout: '' }, 'ERROR: Permission denied while opening a local ZAP file'), 'filesystem_permission')
})


test('isolated DAST and Trivy Compose profiles supply an existing private ZAP home mount', () => {
  const compose = readFileSync(fileURLToPath(new URL('../../security/dast/compose.yaml', import.meta.url)), 'utf8')
  const source = readFileSync(fileURLToPath(new URL('./open-source-security.mjs', import.meta.url)), 'utf8')
  assert.match(compose, /RAGAM_DAST_ZAP_HOME_DIR:\?set by the security runner/)
  assert.match(compose, /RAGAM_DAST_ZAP_HOME_DIR:\?set by the security runner\}:/)
  assert.match(source, /RAGAM_DAST_ZAP_HOME_DIR: zapHomeDir/)
  assert.match(source, /mkdirSync\(rawReportsDir, \{ recursive: true, mode: 0o700 \}\)/)
  assert.match(source, /mkdirSync\(zapHomeDir, \{ recursive: true, mode: 0o700 \}\)/)
})


test('ZAP registry inspection parser requires the locked OCI index, exact image, and platform manifest', () => {
  const image = 'ghcr.io/zaproxy/zaproxy:2.17.0'
  const digest = `sha256:${'a'.repeat(64)}`
  const amd64Digest = `sha256:${'b'.repeat(64)}`
  const arm64Digest = `sha256:${'c'.repeat(64)}`
  const inspection = [
    `Name: ${image}`,
    'MediaType: application/vnd.oci.image.index.v1+json',
    `Digest: ${digest}`,
    'Manifests:',
    `  Name: ${image}@${amd64Digest}`,
    '  MediaType: application/vnd.oci.image.manifest.v1+json',
    '  Platform: linux/amd64',
    `  Name: ${image}@${arm64Digest}`,
    '  MediaType: application/vnd.oci.image.manifest.v1+json',
    '  Platform: linux/arm64',
  ].join('\n')
  const parsed = parseBuildxImageInspection(inspection, 'linux/amd64', image)
  assert.equal(parsed.name, image)
  assert.equal(parsed.mediaType, 'application/vnd.oci.image.index.v1+json')
  assert.equal(parsed.digest, digest)
  assert.deepEqual(parsed.platforms, ['linux/amd64', 'linux/arm64'])
  assert.equal(parsed.observedPlatform, 'linux/amd64')
  assert.equal(parsed.platformManifestDigest, amd64Digest)
  assert.equal(parseBuildxImageInspection(inspection, 'linux/arm/v7', image).observedPlatform, null)
  assert.equal(parseBuildxImageInspection(inspection, 'linux/amd64/v3', image).observedPlatform, null)
  assert.equal(parseBuildxImageInspection(inspection, 'linux/amd64', 'ghcr.io/other/zaproxy:2.17.0').digest, null)
  assert.equal(parseBuildxImageInspection(inspection.replace('image.index.v1+json', 'image.manifest.v1+json'), 'linux/amd64', image).digest, null)
  assert.equal(parseBuildxImageInspection(inspection.replace('image.manifest.v1+json', 'image.layer.v1.tar'), 'linux/amd64', image).platformManifestDigest, null)
  const duplicateAmd64 = `${inspection}\n  Name: ${image}@sha256:${'d'.repeat(64)}\n  MediaType: application/vnd.oci.image.manifest.v1+json\n  Platform: linux/amd64`
  assert.equal(parseBuildxImageInspection(duplicateAmd64, 'linux/amd64', image).platformManifestDigest, null)
  assert.equal(parseBuildxImageInspection('Digest: invalid\n  Platform: linux/amd64', 'linux/amd64', image).digest, null)
})

test('GitHub step summary exposes only sanitized findings, locked identity and report hashes', () => {
  const evidence = {
    run: { id: 'fixture-run', mode: 'full', status: 'PASS' },
    source: { branch: 'arena/947d8745-ragam', commit: 'a'.repeat(40) },
    qualification: { ossSecurity: { status: 'NOT QUALIFIED' } },
    scanners: {
      sast: {
        name: 'Semgrep Community Edition', version: '1.185.0', status: 'COMPLETED',
        findingSummary: { total: 1 },
        findings: [{ id: 'b'.repeat(24), ruleId: 'test.rule', severity: 'HIGH', path: 'services/core/app.mjs', start: { line: 17 }, reviewState: 'UNREVIEWED', message: fixtureSecret, source: fixtureSecret }],
      },
      dast: {
        scope: { imageDigestVerification: {
          status: 'VERIFIED', tag: 'ghcr.io/zaproxy/zaproxy:2.17.0', indexDigest: `sha256:${'c'.repeat(64)}`,
          platform: 'linux/amd64', platformManifestDigest: `sha256:${'d'.repeat(64)}`,
        } },
      },
    },
    releaseGates: [{ id: 'SAST', status: 'FAIL' }],
    reportHashVerification: { verified: true, count: 1, method: 'sha256sum -c' },
    reports: [{ path: 'reports/semgrep.json', format: 'json', bytes: 100, sha256: 'e'.repeat(64), validated: true, sanitized: true }],
  }
  const summary = renderSecurityStepSummary(evidence)
  assert.match(summary, /arena\/947d8745-ragam/)
  assert.match(summary, /services\/core\/app\.mjs:17/)
  assert.match(summary, /- \*\*Mode \/ result:\*\* full \/ PASS/)
  assert.match(summary, /- \*\*Overall qualification:\*\* BLOCKED/)
  assert.match(summary, /NOT TESTED/)
  assert.match(summary, /Platform manifest digest/)
  assert.match(summary, /1\.185\.0 \/ 1\.185\.0/)
  assert.match(summary, /e{64}/)
  assert.match(summary, /sha256sum -c/)
  assert.equal(summary.includes(fixtureSecret), false)
  assert.equal(summary.includes('source:'), false)
  const annotations = renderSecurityFailureAnnotations(evidence).join('\n')
  assert.match(annotations, /::error title=OSS security gate::SAST: FAIL/)
  assert.match(annotations, /::notice title=OSS sanitized evidence 1::/)
  assert.match(annotations, /services\/core\/app\.mjs:17/)
  assert.equal(annotations.includes(fixtureSecret), false)
  assert.deepEqual(renderSecurityFailureAnnotations({ releaseGates: [{ id: 'SAST', status: 'PASS' }] }), [])
  assert.deepEqual(renderSecurityFailureAnnotations({ releaseGates: [{ id: 'injected\n::error::message', status: 'FAIL' }] }), [])
  const injected = structuredClone(evidence)
  injected.scanners.sast.findings[0].path = 'fixture%0A\n::error::not-a-command'
  assert.match(renderSecurityFailureAnnotations(injected).join('\n'), /fixture%250A/)
  assert.equal(renderSecurityFailureAnnotations(injected).some(line => line.includes('\n::error')), false)
  const manyFindings = structuredClone(evidence)
  manyFindings.scanners.sast.findings = Array.from({ length: 80 }, (_, index) => ({ ruleId: `rule.${index}`, path: `services/example-${index}.mjs`, start: { line: index + 1 } }))
  const batched = renderSecurityFailureAnnotations(manyFindings)
  assert.ok(batched.filter(line => line.startsWith('::notice')).length <= 9)
  for (const command of batched.filter(line => line.startsWith('::notice'))) {
    const message = command.slice(command.indexOf('::', 2) + 2).replaceAll('%0A', '\n').replaceAll('%0D', '\r').replaceAll('%25', '%')
    assert.ok(Buffer.byteLength(message, 'utf8') <= 2800)
  }
  assert.match(batched.join('\n'), /rule\.79/)
  assert.match(batched.join('\n'), /%0A/)
})

test('production and isolated Core/Web containers preserve non-root and read-only runtime controls', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  assert.doesNotThrow(() => assertDastConfig(root))

  const fixtureRoot = mkdtempSync(join(tmpdir(), 'ragam-web-hardening-'))
  try {
    for (const relativePath of [
      'Dockerfile.core',
      'Dockerfile.web',
      'deploy/Web.nginx.conf',
      'compose.yaml',
      'security/dast/compose.yaml',
      'security/dast/nginx.conf',
      'security/dast/openapi.yaml',
    ]) {
      const target = join(fixtureRoot, relativePath)
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(join(root, relativePath), target)
    }

    const regressions = [
      ['Dockerfile.core', 'FROM node:22.23.5-alpine3.24', 'FROM node:latest', 'Core image must retain the pinned Node 22.23.5 Alpine 3.24 runtime'],
      ['Dockerfile.core', 'rm -f /usr/local/bin/npm /usr/local/bin/npx \\\n    && rm -rf /usr/local/lib/node_modules/npm', 'rm -f /usr/local/bin/npm /usr/local/bin/npx \\\n    && true', 'Core runtime must remove the unused bundled npm dependency tree'],
      ['Dockerfile.core', 'RUN apk upgrade --no-cache', 'RUN rm -f', 'Core runtime must upgrade the locked Alpine package set during image construction'],
      ['Dockerfile.core', 'USER node', 'USER root', 'Core image must run as the non-root node user'],
      ['Dockerfile.web', 'FROM node:22.23.5-alpine3.24 AS build', 'FROM node:latest AS build', 'Web build stage must retain the pinned Node 22.23.5 Alpine 3.24 build runtime'],
      ['Dockerfile.web', 'FROM nginx:1.31.10-alpine', 'FROM nginx:latest', 'Web runtime must retain the pinned official Nginx 1.31.10 Alpine image'],
      ['Dockerfile.web', 'RUN apk upgrade --no-cache', 'RUN rm -f /etc/nginx/conf.d/default.conf', 'Web runtime must upgrade the locked Alpine package set during image construction'],
      ['security/dast/compose.yaml', 'working_dir: /tmp/zap-home', 'working_dir: /zap', 'ZAP packaged scan scripts require a writable private working directory for zap.out'],
      ['deploy/Web.nginx.conf', "script-src 'self';", "script-src 'self' 'unsafe-inline';", 'must not allow arbitrary or inline script execution'],
      ['security/dast/nginx.conf', 'add_header X-Frame-Options "DENY" always;', '', 'must retain the production browser security headers'],
      ['Dockerfile.web', 'USER 101:101', 'USER root', 'Web image must run as non-root UID/GID 101:101'],
      ['compose.yaml', '    volumes:\n      - ragam-data:/var/lib/ragam\n    expose:\n      - "8790"\n    read_only: true\n', '    volumes:\n      - ragam-data:/var/lib/ragam\n    expose:\n      - "8790"\n    read_only: false\n', 'compose.yaml Core root filesystem must be read-only'],
      ['security/dast/compose.yaml', "      AETHERIS_TELEMETRY_ENABLED: 'false'\n    read_only: true\n    tmpfs:\n", "      AETHERIS_TELEMETRY_ENABLED: 'false'\n    read_only: false\n    tmpfs:\n", 'security/dast/compose.yaml Core root filesystem must be read-only'],
      ['security/dast/compose.yaml', '/var/lib/ragam:rw,noexec,nosuid,nodev,size=64m,mode=0700,uid=1000,gid=1000', '/var/lib/ragam:rw', 'security/dast/compose.yaml Core must preserve its expected persistent/ephemeral data mount'],
      ['security/dast/compose.yaml', '    cap_drop:\n      - ALL\n    healthcheck:', '    cap_drop:\n      - NET_BIND_SERVICE\n    healthcheck:', 'security/dast/compose.yaml Core must drop all Linux capabilities'],
      ['compose.yaml', '    init: true\n    read_only: true\n', '    init: true\n    read_only: false\n', 'compose.yaml Web root filesystem must be read-only'],
      ['compose.yaml', '      - no-new-privileges:true\n    cap_drop:\n      - ALL\n    healthcheck:', '      - no-new-privileges:false\n    cap_drop:\n      - ALL\n    healthcheck:', 'compose.yaml Web must enable no-new-privileges'],
      ['compose.yaml', '    cap_drop:\n      - ALL\n    healthcheck:', '    cap_drop:\n      - NET_BIND_SERVICE\n    healthcheck:', 'compose.yaml Web must drop all Linux capabilities'],
      ['compose.yaml', '      - /tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777', '      - /tmp:rw', 'compose.yaml Web is missing its restricted ephemeral /tmp mount'],
      ['security/dast/compose.yaml', "    security_opt:\n      - no-new-privileges:true\n    cap_drop:\n      - ALL\n    healthcheck:", "    security_opt:\n      - no-new-privileges:false\n    cap_drop:\n      - ALL\n    healthcheck:", 'security/dast/compose.yaml Web must enable no-new-privileges'],
      ['security/dast/compose.yaml', '    platform: ${RAGAM_DAST_PLATFORM:?set by the security runner}\n', '', 'ZAP platform must be set only from the scanner lock by the security runner'],
    ]

    for (const [relativePath, before, after, expectedError] of regressions) {
      const target = join(fixtureRoot, relativePath)
      const original = readFileSync(target, 'utf8')
      const start = expectedError.includes(' Web ') && relativePath.endsWith('compose.yaml') ? original.indexOf('  web:') : 0
      const prefix = original.slice(0, start), section = original.slice(start)
      assert.ok(section.includes(before), `regression fixture must contain ${before}`)
      writeFileSync(target, prefix + section.replace(before, after))
      try {
        assert.throws(() => assertDastConfig(fixtureRoot), (error) => error.message.includes(expectedError), `${relativePath} must fail closed: ${expectedError}`)
      } finally {
        writeFileSync(target, original)
      }
    }
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true })
  }
})

test('release verifier reports unsigned staging bundles honestly and blocks a required missing signature', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const verifier = fileURLToPath(new URL('./verify-release.mjs', import.meta.url))
  const workflow = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')
  assert.match(workflow, /Verify signed bundle against the owner-pinned public key/)
  assert.match(workflow, /RAGAM_RELEASE_VERIFY_PUBLIC_KEY_ASCII/)
  assert.match(workflow, /RAGAM_RELEASE_VERIFY_FINGERPRINT/)
  assert.match(workflow, /--require-signature/)
  assert.match(workflow, /secrets\.RAGAM_RELEASE_SIGNING_PRIVATE_KEY_ASCII/)
  assert.match(workflow, /only the repository owner may request signing/)
  assert.match(workflow, /GITHUB_ACTOR.*GITHUB_REPOSITORY_OWNER/)
  assert.match(workflow, /umask 077/)
  assert.match(workflow, /chmod 600 "\$key_file"/)
  assert.match(workflow, /unset RAGAM_RELEASE_SIGNING_PRIVATE_KEY_ASCII/)
  assert.match(workflow, /trap 'rm -f -- "\$key_file"' EXIT/)
  assert.doesNotMatch(workflow, /secrets\.RAGAM_RELEASE_SIGNING_KEY_FILE/)
  const bundle = join(root, 'docs/release/artifacts')
  const signature = join(bundle, 'SHA256SUMS.asc')
  assert.equal(existsSync(signature), false, 'the committed reproducible bundle remains unsigned')

  const runVerifier = (extra = []) => spawnSync(process.execPath,
    [verifier, '--dir', bundle, ...extra], { cwd: root, encoding: 'utf8', timeout: 30_000 })
  const optional = runVerifier()
  assert.match(optional.stdout, /NOT TESTED\s+detached signature verification/)
  assert.doesNotMatch(optional.stdout, /FAIL\s+detached signature verification/)

  const required = runVerifier(['--require-signature'])
  assert.equal(required.status, 1, `${required.stdout}\n${required.stderr}`)
  assert.match(required.stdout, /BLOCKED\s+detached signature verification/)
  assert.match(required.stdout, /SHA256SUMS\.asc is missing/)
  assert.equal(existsSync(signature), false, 'verification must not manufacture a signature')
})

test('release verifier refuses manifest paths that escape the bundle even when the outside digest matches', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const verifier = fileURLToPath(new URL('./verify-release.mjs', import.meta.url))
  const scratch = mkdtempSync(join(tmpdir(), 'ragam-release-path-'))
  const bundle = join(scratch, 'bundle')
  const outside = join(scratch, 'outside.txt')
  mkdirSync(bundle)
  const outsideBytes = Buffer.from('outside fixture content')
  writeFileSync(outside, outsideBytes)
  try {
    writeFileSync(join(bundle, 'SHA256SUMS'), `${sha256(outsideBytes)}  ../outside.txt\n`)
    const checksumDigest = sha256(readFileSync(join(bundle, 'SHA256SUMS')))
    writeFileSync(join(bundle, 'manifest.json'), `${JSON.stringify({
      version: '0.2.0', signed: false, unsigned: true, published: false,
      artifacts: [{ name: '../outside.txt', bytes: outsideBytes.length, sha256: sha256(outsideBytes) }],
      checksumFile: { name: 'SHA256SUMS', sha256: checksumDigest },
      sbom: { name: 'sbom.cdx.json', sha256: '0'.repeat(64) },
      provenance: { name: 'provenance.json', sha256: '0'.repeat(64) },
    }, null, 2)}\n`)
    const result = spawnSync(process.execPath, [verifier, '--dir', bundle], {
      cwd: root, encoding: 'utf8', timeout: 30_000,
    })
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
    assert.match(result.stdout, /FAIL\s+manifest artifact set is exact/)
    assert.match(result.stdout, /FAIL\s+artifact \[unsafe manifest filename\]/)
    assert.doesNotMatch(result.stdout, /PASS\s+artifact \[unsafe manifest filename\]/)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})

test('runner scans one recorded external source snapshot and emits independent release-control gates', () => {
  const runner = readFileSync(new URL('./open-source-security.mjs', import.meta.url), 'utf8')
  assert.match(runner, /RAGAM_SECURITY_OUTPUT_DIR/)
  assert.match(runner, /createScanSnapshot\(context, runDir\)/)
  for (const scanner of ['runSemgrep', 'runGitleaks', 'runDependencies', 'runDAST']) {
    assert.match(runner, new RegExp(`${scanner}\\(\\{ context, reportsDir, runDir`))
    assert.match(runner, new RegExp(`${scanner}\\(\\{[^}]*sourceRoot`))
  }
  for (const gate of ['findingReview', 'authz', 'checksums', 'sourceIntegrity']) {
    assert.match(runner, new RegExp(`gates\\.${gate}\\s*=`))
  }
  assert.match(runner, /sha256sum/)
  assert.equal((runner.match(/RAGAM_DAST_PLATFORM:\s*LOCK\.platform/g) ?? []).length, 2, 'Trivy Compose config and ZAP scans must receive the same locked platform')
  assert.match(runner, /writeEvidence\(evidencePath, evidence\)/)
  assert.doesNotMatch(runner, /EVIDENCE_PATH/)
})

test('Semgrep JSON and SARIF retain fingerprints and locations but discard source snippets and interpolated messages', () => {
  const sourceRoot = mkdtempSync(join(tmpdir(), 'ragam-semgrep-normalize-'))
  const sourcePath = join(sourceRoot, 'services/core/app.mjs')
  mkdirSync(dirname(sourcePath), { recursive: true })
  const fixtureLine = `const password = '${fixtureSecret}'`
  const source = `${'// fixture\n'.repeat(13)}${fixtureLine}\n`
  writeFileSync(sourcePath, source)
  const raw = {
    version: '1.185.0',
    paths: { scanned: [sourcePath], skipped: [] },
    results: [{
      check_id: 'fixture.command-injection',
      path: sourcePath,
      start: { line: 14, col: 3 },
      end: { line: 14, col: 26 },
      extra: {
        severity: 'ERROR',
        message: `unsafe value ${fixtureSecret}`,
        lines: fixtureLine,
        metadata: { cwe: ['CWE-78'], confidence: 'HIGH', impact: 'HIGH', source: fixtureSecret },
      },
    }],
    errors: [{ path: sourcePath, message: fixtureSecret, type: ['PartialParsing'] }],
  }
  try {
    const normalized = normalizeSemgrepJson(raw, { basePath: sourceRoot })
    assert.equal(normalized.results[0].path, 'services/core/app.mjs')
    assert.equal(normalized.results[0].severity, 'HIGH')
    assert.match(normalized.results[0].fingerprint, /^sha256:[a-f0-9]{64}$/)
    assert.equal(normalized.results[0].message.includes(fixtureSecret), false)
    assert.deepEqual(normalized.results[0].metadata, { cwe: ['CWE-78'], confidence: 'HIGH', impact: 'HIGH' })
    assert.equal(normalized.errors[0].message.includes(fixtureSecret), false)
    assert.equal(JSON.stringify(normalized).includes(fixtureSecret), false)
    const repeated = normalizeSemgrepJson(raw, { basePath: sourceRoot })
    assert.equal(repeated.results[0].fingerprint, normalized.results[0].fingerprint, 'unchanged source at the same finding location must retain its fingerprint')

    const sarif = sanitizeSarif({ unsafe: fixtureSecret }, {
      toolName: 'Semgrep Community Edition', version: '1.185.0', findings: normalized.results,
    })
    assert.equal(sarif.version, '2.1.0')
    assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, 'services/core/app.mjs')
    assert.equal(sarif.runs[0].results[0].properties.findingFingerprint, normalized.results[0].fingerprint)
    assert.equal(JSON.stringify(sarif).includes(fixtureSecret), false)

    writeFileSync(sourcePath, `${source.replace(fixtureLine, 'const password = \'changed\'')}\n`)
    const changed = normalizeSemgrepJson(raw, { basePath: sourceRoot })
    assert.notEqual(changed.results[0].fingerprint, normalized.results[0].fingerprint, 'changing source at the same path and line must rotate the finding fingerprint')
  } finally {
    rmSync(sourceRoot, { recursive: true, force: true })
  }
})

test('Semgrep reviews require the exact source-bound fingerprint; stale location-only entries stay unreviewed', () => {
  const fingerprint = `sha256:${'a'.repeat(64)}`
  const staleFingerprint = `sha256:${'b'.repeat(64)}`
  const finding = {
    id: 'fixture-finding', fingerprint, check_id: 'security.semgrep.rules.generic.wget-unencrypted-url',
    path: 'compose.yaml', start: { line: 61, column: 19 }, reviewState: 'UNREVIEWED',
  }
  const entry = {
    path: finding.path, line: 61, ruleId: finding.check_id, fingerprint,
    disposition: 'FALSE_POSITIVE', reviewedAt: '2026-10-17', reviewer: 'technical fixture reviewer',
    sourceToSink: 'Fixed local health request.', exploitability: 'No off-container route to the destination.',
    rootCause: 'The generic rule does not model the container loopback boundary.',
    rationale: 'This fixture carries no sensitive payload over an untrusted network.',
    evidence: ['compose.yaml healthcheck and service network configuration'],
    residualRisk: 'none identified', ownerApproval: { required: false, status: 'NOT_REQUIRED' },
  }
  const catalog = { ok: true, entries: [entry] }
  const reviewed = applySemgrepReviews([finding], catalog)[0]
  assert.equal(reviewed.reviewState, 'REVIEWED')
  assert.equal(reviewed.review.reviewerIdentityAuthenticated, false)
  assert.equal(reviewed.review.humanApprovalClaimed, false)
  assert.equal(applySemgrepReviews([{ ...finding, fingerprint: staleFingerprint }], catalog)[0].reviewState, 'UNREVIEWED')
  const oldLocationOnlyEntry = { ...entry }
  delete oldLocationOnlyEntry.fingerprint
  assert.equal(applySemgrepReviews([finding], { ok: true, entries: [oldLocationOnlyEntry] })[0].reviewState, 'UNREVIEWED')
  assert.equal(applySemgrepReviews([finding], { ok: true, entries: [{ ...entry, reviewedAt: '2026-02-30' }] })[0].reviewState, 'UNREVIEWED', 'a normalized impossible calendar date must not count as reviewed')
  assert.equal(applySemgrepReviews([finding], { ok: true, entries: [{ ...entry, reviewer: 'fixture reviewer\nforged approval' }] })[0].reviewState, 'UNREVIEWED', 'reviewer provenance must not contain control characters')
  const unverifiedOwnerClaim = {
    ...entry,
    disposition: 'OWNER_ACCEPTED_RISK',
    residualRisk: 'accepted by project owner',
    ownerApproval: { required: true, status: 'APPROVED', owner: 'claimed owner', approvedAt: '2026-10-17' },
  }
  assert.equal(applySemgrepReviews([finding], { ok: true, entries: [unverifiedOwnerClaim] })[0].reviewState, 'UNREVIEWED', 'self-asserted owner-risk metadata must not count as authenticated owner approval')
})

test('Gitleaks reviews require exact history fingerprint, location, rule, and commit matches', () => {
  const commit = 'b'.repeat(40)
  const finding = {
    id: 'a'.repeat(24),
    ruleId: 'generic-api-key',
    file: 'services/core/test/example.test.mjs',
    startLine: 10,
    endLine: 10,
    commit,
    scan: 'git-history',
    fingerprint: commit + ':services/core/test/example.test.mjs:generic-api-key:10',
  }
  const entry = {
    ...finding,
    disposition: 'SYNTHETIC_TEST_FIXTURE',
    reviewedAt: '2026-11-28',
    reviewer: 'Automated code-path review; identity unauthenticated and not human owner approval',
    rationale: 'This exact historical source location contains a deliberately synthetic test value used only to check secret redaction behaviour.',
    evidence: ['The exact historical test case and its fixture setup were inspected.'],
    residualRisk: 'This historical fixture remains in Git history; a changed fingerprint or a new working-tree match is unreviewed.',
    ownerApproval: { required: false, status: 'NOT_REQUIRED' },
  }
  const catalog = { ok: true, entries: [entry] }
  const reviewed = applyGitleaksReviews([finding], catalog)[0]
  assert.equal(reviewed.reviewState, 'REVIEWED')
  assert.equal(reviewed.review.reviewerIdentityAuthenticated, false)
  assert.equal(reviewed.review.humanApprovalClaimed, false)
  assert.equal(reviewed.review.ownerApproval.status, 'NOT_REQUIRED')

  assert.equal(applyGitleaksReviews([{ ...finding, id: 'c'.repeat(24) }], catalog)[0].reviewState, 'UNREVIEWED')
  assert.equal(applyGitleaksReviews([{ ...finding, startLine: 11 }], catalog)[0].reviewState, 'UNREVIEWED')
  assert.equal(applyGitleaksReviews([{ ...finding, fingerprint: 'stale-fingerprint' }], catalog)[0].reviewState, 'UNREVIEWED')
  assert.equal(applyGitleaksReviews([{ ...finding, scan: 'working-tree' }], catalog)[0].reviewState, 'UNREVIEWED')
  assert.equal(applyGitleaksReviews([finding], { ok: false, entries: [entry] })[0].reviewState, 'UNREVIEWED')
  const reviews = JSON.parse(readFileSync(new URL('../../security/reviews/gitleaks-findings.json', import.meta.url), 'utf8'))
  const historicalHelp = reviews.findings.find(item => item.id === 'c496503d35c73a531d9d2178')
  assert.equal(historicalHelp?.disposition, 'DOCUMENTATION_EXAMPLE')
  assert.equal(applyGitleaksReviews([historicalHelp], { ok: true, entries: reviews.findings })[0].reviewState, 'REVIEWED')
  assert.equal(applyGitleaksReviews([{ ...historicalHelp, scan: 'working-tree' }], { ok: true, entries: reviews.findings })[0].reviewState, 'UNREVIEWED')
})

test('Gitleaks machine reports retain affected location and rotation guidance, never secret matches', () => {
  const findings = normalizeGitleaksJson([{
    RuleID: 'fixture-api-token',
    Description: `Fixture token ${fixtureSecret}`,
    File: '/tmp/working-tree/config/local.env',
    StartLine: 7,
    EndLine: 7,
    Secret: fixtureSecret,
    Match: `TOKEN=${fixtureSecret}`,
    Commit: 'a'.repeat(40),
    Fingerprint: 'safe-fingerprint',
  }], { basePath: '/tmp/working-tree' })
  assert.equal(findings.length, 1)
  assert.equal(findings[0].file, 'config/local.env')
  assert.equal(findings[0].startLine, 7)
  assert.match(findings[0].remediation, /revoke and rotate/i)
  assert.equal(JSON.stringify(findings).includes(fixtureSecret), false)
})

test('Trivy JSON projection strips source, secret values and rendered configuration while preserving remediation data', () => {
  const normalized = normalizeTrivyJson({
    SchemaVersion: 2,
    ArtifactName: 'ragam-fixture',
    ArtifactType: 'filesystem',
    Metadata: { unexpectedSecret: fixtureSecret },
    Results: [{
      Target: '/workspace/ragam/apps/web/package-lock.json',
      Class: 'lang-pkgs',
      Type: 'npm',
      Vulnerabilities: [{
        VulnerabilityID: 'CVE-2099-0001', PkgName: 'fixture-package',
        InstalledVersion: '1.0.0', FixedVersion: '1.0.1', Severity: 'HIGH',
        Title: 'Fixture advisory', Description: fixtureSecret,
        PrimaryURL: `https://advisory.example/CVE-2099-0001?api_key=${fixtureSecret}`,
        References: [`https://refs.example/advisory?token=${fixtureSecret}`],
      }],
      Misconfigurations: [{
        ID: 'AVD-TEST-0001', Title: 'Fixture configuration finding', Severity: 'HIGH',
        Message: fixtureSecret, Resolution: fixtureSecret,
        CauseMetadata: { StartLine: 19, Code: { Lines: [{ Content: fixtureSecret }] } },
      }],
      Secrets: [{
        RuleID: 'fixture-token', Category: 'Generic', Severity: 'CRITICAL',
        Title: 'Fixture token detected', Secret: fixtureSecret, Match: fixtureSecret,
        StartLine: 27,
      }],
    }],
  }, { basePath: '/workspace/ragam' })
  const findings = trivyFindings(normalized)
  assert.equal(normalized.Results[0].Target, 'apps/web/package-lock.json')
  assert.equal(findings.length, 3)
  assert.equal(findings[0].installedVersion, '1.0.0')
  assert.equal(findings[0].fixedVersion, '1.0.1')
  assert.equal(normalized.Results[0].Vulnerabilities[0].PrimaryURL, 'https://advisory.example/CVE-2099-0001')
  assert.deepEqual(normalized.Results[0].Vulnerabilities[0].References, ['https://refs.example/advisory'])
  assert.match(findings[0].remediation, /compatibility/i)
  assert.equal(findings[1].line, 19)
  assert.equal(findings[2].line, 27)
  assert.equal(JSON.stringify(normalized).includes(fixtureSecret), false)
  assert.equal(JSON.stringify(findings).includes(fixtureSecret), false)
})

test('ZAP JSON and HTML retain alert location without query values, cookies, or credential-bearing fields', () => {
  const normalized = normalizeZapJson({
    '@version': '2.17.0',
    site: [{
      '@name': `http://scanner:${fixtureSecret}@edge:8080/api/private?access_token=${fixtureSecret}`,
      alerts: [{
        pluginid: '10001', alertRef: '10001', alert: 'Fixture alert', riskcode: '3',
        confidence: 'High', count: '1', cweid: '79', solution: 'Review the affected route.',
        instances: [{
          uri: `http://edge:8080/api/private/${fixtureSecret}?access_token=${fixtureSecret}#fragment`,
          method: 'GET', param: 'q', attack: fixtureSecret, evidence: fixtureSecret,
        }],
        requestBody: fixtureSecret,
      }],
    }],
  })
  const findings = zapFindings(normalized)
  assert.equal(normalized.site[0].name, 'http://edge:8080/api/private')
  assert.equal(findings[0].url, 'http://edge:8080/api/private/[REDACTED]')
  assert.equal(findings[0].severity, 'HIGH')
  assert.equal(JSON.stringify(normalized).includes(fixtureSecret), false)
  assert.equal(JSON.stringify(findings).includes(fixtureSecret), false)

  const html = `<html><body>aetheris_session=${fixtureSecret}; Authorization: Bearer ${fixtureSecret}; api_key="${fixtureSecret}"</body></html>`
  const sanitized = sanitizeZapHtml(html)
  assert.equal(sanitized.includes(fixtureSecret), false)

  const projectedHtml = renderZapHtml({ findings: [{
    severity: 'HIGH', title: `<script>${fixtureSecret}</script>`, url: findings[0].url,
    method: 'GET', parameter: 'q', cweId: '79', confidence: 'High',
    solution: `Rotate ${fixtureSecret}`, reference: `https://example.test/?token=${fixtureSecret}`,
  }], version: '2.17.0', generatedAt: '2026-10-17T00:00:00.000Z' })
  assert.equal(projectedHtml.includes(fixtureSecret), false)
  assert.equal(projectedHtml.includes('<script>'), false)
  assert.match(projectedHtml, /sanitized scan report/i)
})

test('DAST active scan is blocked on every nonzero ZAP exit even when sanitized reports exist', () => {
  assert.deepEqual(zapActiveScanOutcome(0, true), { complete: true, reason: null })
  for (const exitCode of [1, 2, 3, null]) {
    const outcome = zapActiveScanOutcome(exitCode, true)
    assert.equal(outcome.complete, false, `exit code ${exitCode} must not qualify the active scan`)
    assert.match(outcome.reason, /nonzero exit code/)
    assert.match(outcome.reason, /reports and findings are retained/)
  }
  assert.deepEqual(zapActiveScanOutcome(0, false), {
    complete: false,
    reason: 'ZAP active scan did not produce validated sanitized reports.',
  })
})

test('report paths never expose absolute paths outside the scanned repository', () => {
  assert.equal(safeRelativePath('/workspace/ragam/apps/web/App.jsx', '/workspace/ragam'), 'apps/web/App.jsx')
  assert.equal(safeRelativePath('/home/private/.env', '/workspace/ragam'), '[outside-scope]')
  assert.equal(safeRelativePath('../../outside/token.txt', '/workspace/ragam'), '[outside-scope]')
})

test('release gates fail closed on missing, dirty, incomplete, unvalidated, active-scan-missing, and high findings', () => {
  assert.equal(passingEvidence().status, 'PASS', 'clean-checkout gate regeneration fixture is eligible only with validated scanner evidence')
  assert.equal(gateFromScanner({ executed: false, complete: false, validated: false, cleanCheckout: true }).status, 'BLOCKED')
  assert.equal(gateFromScanner({ executed: false, complete: false, validated: false, cleanCheckout: true, blocked: true }).status, 'BLOCKED')
  assert.equal(gateFromScanner({ executed: false, complete: false, validated: false, cleanCheckout: true, notTested: true }).status, 'NOT TESTED')
  assert.equal(passingEvidence({ cleanCheckout: false }).status, 'FAIL')
  assert.equal(passingEvidence({ complete: false }).status, 'FAIL')
  assert.equal(passingEvidence({ validated: false }).status, 'FAIL')
  assert.equal(passingEvidence({ activeScanRequired: true, activeScanPerformed: false }).status, 'FAIL')
  assert.equal(passingEvidence({ findings: [{ severity: 'CRITICAL' }] }).status, 'FAIL')
  assert.equal(passingEvidence({ findings: [{ severity: 'HIGH' }] }).status, 'FAIL')
  assert.equal(passingEvidence({ findings: [{ severity: 'MEDIUM' }] }).status, 'PASS')
  assert.equal(passingEvidence({ findings: [{ severity: 'LOW' }], blockOnAnyFinding: true }).status, 'FAIL')
})

test('finding summaries and report checksums are deterministic for sanitized evidence', () => {
  const findings = [{ severity: 'HIGH' }, { severity: 'low' }, { severity: 'unexpected' }]
  assert.deepEqual(summarizeFindings(findings), {
    total: 3,
    bySeverity: { CRITICAL: 0, HIGH: 1, MEDIUM: 0, LOW: 1, INFO: 0, UNKNOWN: 1 },
  })
  assert.match(sha256('safe fixture'), /^[a-f0-9]{64}$/)
})
