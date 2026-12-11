#!/usr/bin/env node
// Zero-cost OSS security qualification runner. All native output and logs are
// captured privately, source/secret-bearing fields are removed before evidence
// is written, and a missing/partial scanner can never produce a PASS.
import {
  accessSync, appendFileSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync,
  mkdtempSync, readFileSync, readlinkSync, readdirSync, realpathSync, renameSync, rmSync,
  statSync, symlinkSync, writeFileSync, chmodSync,
} from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { isIP } from 'node:net'
import { delimiter, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  OSS_SECURITY_SCHEMA,
  TRIVY_PIP_REQUIREMENTS_LOCK_PATTERN,
  gateFromScanner,
  normalizeGitleaksJson,
  normalizeSemgrepJson,
  normalizeTrivyJson,
  normalizeZapJson,
  renderZapHtml,
  sanitizeSarif,
  sanitizeZapHtml,
  sha256,
  summarizeFindings,
  trivyFindings,
  zapFindings,
  zapActiveScanOutcome,
} from './open-source-security-utils.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const OUTPUT_ROOT = resolve(process.env.RAGAM_SECURITY_OUTPUT_DIR || join(tmpdir(), 'ragam-security-qualification'))
const LOCK_PATH = join(ROOT, 'security/scanner-versions.json')
const LOCK = JSON.parse(readFileSync(LOCK_PATH, 'utf8'))
const MODES = new Set(['sast', 'dast', 'secrets', 'dependencies', 'full'])
const SCANNER_KEYS = ['sast', 'dast', 'secrets', 'dependencies']
const GATE_KEYS = ['sast', 'findingReview', 'dast', 'authz', 'secrets', 'dependencies', 'checksums', 'sourceIntegrity']
const GATE_IDS = Object.freeze({
  sast: 'SAST',
  findingReview: 'SAST_FINDING_REVIEW',
  dast: 'DAST',
  authz: 'AUTHENTICATION_AUTHORIZATION',
  secrets: 'SECRET_SCANNING',
  dependencies: 'DEPENDENCY_SCANNING',
  checksums: 'REPORT_CHECKSUMS',
  sourceIntegrity: 'SOURCE_INTEGRITY',
})
const GATE_NAMES = Object.freeze({
  findingReview: 'Individual SAST finding review and disposition',
  authz: 'Synthetic authentication and authorization boundary tests',
  checksums: 'Independent scanner-report checksum verification',
  sourceIntegrity: 'Exact source snapshot and working-tree integrity',
})
const EXPECTED_PROBES = Object.freeze({
  "personal-workspace-identity": {
    "method": "GET",
    "path": "/api/auth",
    "expectedStatus": 200,
    "expectedAuthenticated": true,
    "expectedRole": "owner"
  },
  "invalid-bearer-private-config-rejected": {
    "method": "GET",
    "path": "/api/config",
    "expectedStatus": 401
  },
  "removed-account-registration": {
    "method": "POST",
    "path": "/api/auth/register",
    "expectedStatus": 404
  },
  "personal-owner-role": {
    "method": "GET",
    "path": "/api/auth",
    "expectedStatus": 200,
    "expectedAuthenticated": true,
    "expectedRole": "owner"
  },
  "removed-account-login": {
    "method": "POST",
    "path": "/api/auth/login",
    "expectedStatus": 404
  },
  "invalid-bearer-cannot-probe-models": {
    "method": "POST",
    "path": "/api/models/probe",
    "expectedStatus": 401
  },
  "cross-origin-provider-change-rejected": {
    "method": "PUT",
    "path": "/api/providers/active",
    "expectedStatus": 403
  },
  "missing-csrf-provider-test-rejected": {
    "method": "POST",
    "path": "/api/providers/ollama/test",
    "expectedStatus": 403
  },
  "invalid-bearer-cannot-read-hardware": {
    "method": "GET",
    "path": "/api/providers/ollama/hardware",
    "expectedStatus": 401
  },
  "invalid-bearer-cannot-connect-plugin": {
    "method": "POST",
    "path": "/api/plugins/connect",
    "expectedStatus": 401
  },
  "scoped-key-cannot-administer": {
    "method": "POST",
    "path": "/api/models/probe",
    "expectedStatus": 403
  }
})
const EXPECTED_PROBE_IDS = Object.freeze(Object.keys(EXPECTED_PROBES))
const SCAN_ROOTS = [
  'apps', 'services', 'scripts', 'deploy', '.github', 'security/dast',
  '.env.example', 'package.json', 'security/scanner-versions.json',
  'Dockerfile.core', 'Dockerfile.web', 'Dockerfile.edge', 'compose.yaml', 'compose.lan.yaml',
]
const semgrepRuleRoot = 'security/semgrep/rules'
const TOOL_NO_DOWNLOAD = process.env.RAGAM_SECURITY_NO_DOWNLOAD === '1'
const MAX_CAPTURE = 96 * 1024 * 1024
const USER_DATA_DIRECTORIES = new Set(['.aetheris-data'])
const USER_DATA_GIT_PATHSPECS = Object.freeze([
  ':(exclude,glob)**/.aetheris-data',
  ':(exclude,glob)**/.aetheris-data/**',
])
const GENERATED_WORKTREE_DIRECTORIES = new Set([
  '.cache', '.git', '.mypy_cache', '.next', '.nuxt', '.nox', '.output',
  '.parcel-cache', '.pytest_cache', '.ruff_cache', '.svelte-kit', '.tox', '.turbo',
  '.venv', '.vite', '__pycache__', 'build', 'coverage', 'dist', 'node_modules',
  'out', 'target', 'venv',
])
const GENERATED_WORKTREE_SUFFIXES = [
  '.sqlite', '.sqlite-journal', '.sqlite-shm', '.sqlite-wal', '.gguf', '.safetensors',
  '.onnx', '.ckpt', '.lora', '.tmp.mp4', '.tmp.png',
]
const GENERATED_WORKTREE_FILES = new Set([
  'docs/release/evidence/open-source-security-qualification.json',
])
const GENERATED_WORKTREE_PREFIXES = [
  'apps/desktop/release/',
  'apps/web/test/.render-build/',
  'artifacts/',
  'checkpoints/',
  'generated-media/',
]

function now() { return new Date().toISOString() }
function posix(value) { return String(value).split(sep).join('/') }
function relativeToOutput(path) { return posix(relative(OUTPUT_ROOT, path)) }
function pathIsWithin(root, candidate) {
  const rel = relative(root, candidate)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`))
}

export function excludedWorktreeClass(pathText) {
  const path = String(pathText ?? '').split(String.fromCharCode(92)).join('/')
  if (!path) return 'invalid-path'
  const parts = path.split('/')
  if (parts.some((part) => USER_DATA_DIRECTORIES.has(part))) return 'user-data'
  if (GENERATED_WORKTREE_FILES.has(path)) return 'generated-output'
  if (GENERATED_WORKTREE_PREFIXES.some((prefix) => path.startsWith(prefix))) return 'generated-output'
  if (GENERATED_WORKTREE_SUFFIXES.some((suffix) => path.toLowerCase().endsWith(suffix))) return 'generated-output'
  if (parts.some((part) => GENERATED_WORKTREE_DIRECTORIES.has(part))) return 'generated-output'
  return null
}

function isExcludedFromScannerScope(pathText) {
  if (excludedWorktreeClass(pathText) !== null) return true
  const path = String(pathText ?? '').replaceAll('\\', '/')
  if (!path || GENERATED_WORKTREE_FILES.has(path)) return true
  if (GENERATED_WORKTREE_PREFIXES.some((prefix) => path.startsWith(prefix))) return true
  if (GENERATED_WORKTREE_SUFFIXES.some((suffix) => path.toLowerCase().endsWith(suffix))) return true
  return path.split('/').some((part) => GENERATED_WORKTREE_DIRECTORIES.has(part))
}

function sanitizedEndpoint(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  try {
    const parsed = new URL(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`)
    parsed.username = ''
    parsed.password = ''
    // Proxy paths, queries, and fragments can carry credentials too. Only the
    // origin is required to reach the configured proxy.
    return parsed.origin
  } catch { return null }
}

function childEnvironment() {
  const names = [
    'PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ',
    'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'USER', 'LOGNAME',
    'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE',
  ]
  const env = Object.fromEntries(names.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]))
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
    const safe = sanitizedEndpoint(process.env[name])
    if (safe) env[name] = safe
  }
  for (const name of ['NO_PROXY', 'no_proxy']) if (process.env[name] !== undefined) env[name] = process.env[name]
  // Scanner and package-manager processes never inherit GH/AWS/cloud/provider tokens,
  // passwords, or arbitrary application secrets from the invoking shell.
  return env
}

function run(command, args, {
  cwd = ROOT,
  env = childEnvironment(),
  timeout = 0,
  maxBuffer = MAX_CAPTURE,
} = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout,
    maxBuffer,
    windowsHide: true,
    shell: false,
  })
  return {
    exitCode: Number.isInteger(result.status) ? result.status : null,
    signal: result.signal ?? null,
    errorCode: result.error?.code ?? null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

function runBinary(command, args, { cwd = ROOT, env = childEnvironment(), timeout = 0, maxBuffer = MAX_CAPTURE } = {}) {
  const result = spawnSync(command, args, {
    cwd, env, encoding: null, timeout, maxBuffer, windowsHide: true, shell: false,
  })
  return {
    exitCode: Number.isInteger(result.status) ? result.status : null,
    signal: result.signal ?? null,
    errorCode: result.error?.code ?? null,
    stdout: Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.alloc(0),
  }
}

function isExecutable(path) {
  try {
    const stats = statSync(path)
    if (!stats.isFile()) return false
    if (process.platform === 'win32') return true
    accessSync(path, constants.X_OK)
    return true
  } catch { return false }
}

function executableNames(name) {
  return process.platform === 'win32' ? [`${name}.exe`, `${name}.cmd`, name] : [name]
}

function findExecutable(name, extra = []) {
  const candidates = [...extra]
  for (const directory of String(process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const executable of executableNames(name)) candidates.push(join(directory, executable))
  }
  for (const candidate of candidates) if (isExecutable(candidate)) return resolve(candidate)
  return null
}

function safeProcessFailure(label, result) {
  if (result.errorCode === 'ENOENT') return `${label} executable is not installed or not on PATH.`
  if (result.errorCode === 'ETIMEDOUT') return `${label} timed out; its raw output was withheld.`
  if (result.errorCode) return `${label} could not start (${result.errorCode}); its raw output was withheld.`
  if (result.exitCode !== null) return `${label} exited with code ${result.exitCode}; its raw output was withheld.`
  return `${label} did not return an exit status; its raw output was withheld.`
}

function readVersion(command, args, expected, pattern, label, { timeout = 30_000 } = {}) {
  const result = run(command, args, { timeout, maxBuffer: 2 * 1024 * 1024 })
  const output = `${result.stdout}\n${result.stderr}`
  const match = pattern.exec(output)
  const version = match?.[1] ?? null
  if (result.exitCode !== 0 || !version) {
    return { ok: false, version, exitCode: result.exitCode, reason: safeProcessFailure(`${label} version check`, result) }
  }
  if (version !== expected) {
    return { ok: false, version, exitCode: result.exitCode, reason: `${label} version ${version} does not match the pinned ${expected}; refusing to qualify with a different scanner.` }
  }
  return { ok: true, version, exitCode: result.exitCode, reason: null }
}

function platformReason(tool) {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    return `${tool} pinned installer currently supports linux/amd64 only; install the exact pinned version manually or run the qualification workflow on ubuntu-latest.`
  }
  return null
}

function installPinnedArchive({ name, url, sha256: expectedSha, binaryName, installDir }) {
  const unsupported = platformReason(name)
  if (unsupported) return { ok: false, path: null, reason: unsupported }
  if (TOOL_NO_DOWNLOAD) {
    return {
      ok: false,
      path: null,
      reason: `Pinned ${name} binary is not installed; automatic download was explicitly disabled by RAGAM_SECURITY_NO_DOWNLOAD=1, so no ${name} scan was executed.`,
    }
  }
  if (!installDir || pathIsWithin(ROOT, resolve(installDir))) {
    return { ok: false, path: null, reason: `Pinned ${name} installation requires a private tool directory outside the source tree.` }
  }
  mkdirSync(installDir, { recursive: true, mode: 0o700 })
  const staging = mkdtempSync(join(installDir, `.${name}-install-`))
  const archive = join(staging, 'scanner.tar.gz')
  const destination = join(installDir, binaryName)
  try {
    const downloaded = run('curl', [
      '--fail', '--location', '--silent', '--show-error', '--retry', '2',
      '--connect-timeout', '15', '--max-time', '300', '--output', archive, url,
    ], { timeout: 330_000, maxBuffer: 2 * 1024 * 1024 })
    if (downloaded.exitCode !== 0 || downloaded.errorCode || !existsSync(archive)) {
      const code = downloaded.errorCode ?? downloaded.exitCode ?? 'unknown'
      let reason = `Pinned ${name} release download failed (curl exit ${code}); no scanner was run.`
      const diagnostic = `${downloaded.stderr}\n${downloaded.stdout}`
      if (/SSL_ERROR_SYSCALL|SSL_connect|TLS/i.test(diagnostic)) reason = `Pinned ${name} release download failed because the TLS connection to the GitHub release asset could not be established (curl exit ${code}); no scanner was run.`
      else if (/Could not resolve|name resolution|DNS/i.test(diagnostic)) reason = `Pinned ${name} release download failed because the GitHub release asset hostname could not be resolved (curl exit ${code}); no scanner was run.`
      else if (/403|forbidden|denied/i.test(diagnostic)) reason = `Pinned ${name} release asset download was denied (curl exit ${code}); no scanner was run.`
      else if (/404|not found/i.test(diagnostic)) reason = `Pinned ${name} release asset was not found (curl exit ${code}); no scanner was run.`
      return { ok: false, path: null, reason }
    }
    const observed = sha256(readFileSync(archive))
    if (observed !== expectedSha) {
      return { ok: false, path: null, reason: `Pinned ${name} archive SHA-256 mismatch; the binary was not extracted or executed.` }
    }
    const extracted = run('tar', ['-xzf', archive, '-C', staging, binaryName], { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
    const extractedPath = join(staging, binaryName)
    if (extracted.exitCode !== 0 || !isExecutable(extractedPath)) {
      return { ok: false, path: null, reason: `Pinned ${name} archive was checksum-valid but its expected executable could not be extracted; no scan was run.` }
    }
    copyFileSync(extractedPath, destination)
    chmodSync(destination, 0o755)
    return { ok: true, path: destination, reason: null, archiveSha256: observed }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

function ensureSemgrep({ runDir }) {
  const expected = LOCK.semgrep.version
  let binary = findExecutable('semgrep', [process.env.RAGAM_SEMGREP_BIN].filter(Boolean))
  if (!binary) {
    if (TOOL_NO_DOWNLOAD) return { ok: false, path: null, version: null, reason: 'Pinned Semgrep CE is not installed; automatic package installation was explicitly disabled by RAGAM_SECURITY_NO_DOWNLOAD=1.' }
    const python = findExecutable('python3') ?? findExecutable('python')
    if (!python) return { ok: false, path: null, version: null, reason: 'Python 3 is required to install pinned Semgrep CE from PyPI, but no Python executable is installed.' }
    const venv = join(runDir, 'tools', 'semgrep-venv')
    mkdirSync(dirname(venv), { recursive: true, mode: 0o700 })
    const created = run(python, ['-m', 'venv', venv], { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 })
    if (created.exitCode !== 0) return { ok: false, path: null, version: null, reason: safeProcessFailure('Semgrep virtual-environment creation', created) }
    const pythonInVenv = join(venv, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
    const installed = run(pythonInVenv, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-cache-dir', `semgrep==${expected}`], { timeout: 900_000, maxBuffer: 8 * 1024 * 1024 })
    if (installed.exitCode !== 0) return { ok: false, path: null, version: null, reason: `Pinned Semgrep CE ${expected} could not be installed from PyPI (pip exit ${installed.exitCode}); no SAST scan was run.` }
    binary = findExecutable('semgrep', [join(venv, 'bin/semgrep'), join(venv, 'Scripts/semgrep.exe')])
  }
  if (!binary) return { ok: false, path: null, version: null, reason: 'Semgrep package installation completed but its executable is unavailable; no SAST scan was run.' }
  const checked = readVersion(binary, ['--disable-version-check', '--metrics=off', '--version'], expected, /\b(\d+\.\d+\.\d+)\b/, 'Semgrep CE', { timeout: 30_000 })
  return { ...checked, path: binary }
}

function ensureGitleaks({ runDir }) {
  const expected = LOCK.gitleaks.version
  let binary = findExecutable('gitleaks', [process.env.RAGAM_GITLEAKS_BIN, join(runDir, 'tools', 'gitleaks')].filter(Boolean))
  if (!binary) {
    if (TOOL_NO_DOWNLOAD) return { ok: false, path: null, version: null, reason: 'Pinned Gitleaks is not installed; automatic release-asset download was explicitly disabled by RAGAM_SECURITY_NO_DOWNLOAD=1.' }
    const installed = installPinnedArchive({
      name: 'Gitleaks', url: LOCK.gitleaks.url, sha256: LOCK.gitleaks.sha256, binaryName: 'gitleaks', installDir: join(runDir, 'tools'),
    })
    if (!installed.ok) return { ...installed, version: null }
    binary = installed.path
  }
  const checked = readVersion(binary, ['version'], expected, /\bv?(\d+\.\d+\.\d+)\b/, 'Gitleaks')
  return { ...checked, path: binary }
}

function ensureTrivy({ runDir }) {
  const expected = LOCK.trivy.version
  let binary = findExecutable('trivy', [process.env.RAGAM_TRIVY_BIN, join(runDir, 'tools', 'trivy')].filter(Boolean))
  if (!binary) {
    if (TOOL_NO_DOWNLOAD) return { ok: false, path: null, version: null, reason: 'Pinned Trivy is not installed; automatic release-asset download was explicitly disabled by RAGAM_SECURITY_NO_DOWNLOAD=1.' }
    const installed = installPinnedArchive({
      name: 'Trivy', url: LOCK.trivy.url, sha256: LOCK.trivy.sha256, binaryName: 'trivy', installDir: join(runDir, 'tools'),
    })
    if (!installed.ok) return { ...installed, version: null }
    binary = installed.path
  }
  const checked = readVersion(binary, ['--version'], expected, /(?:Version:\s*|\bv)(\d+\.\d+\.\d+)\b/, 'Trivy')
  return { ...checked, path: binary }
}

function makeRunDirectory(context) {
  mkdirSync(OUTPUT_ROOT, { recursive: true, mode: 0o700 })
  const checkoutRealPath = realpathSync(ROOT)
  const outputRealPath = realpathSync(OUTPUT_ROOT)
  if (pathIsWithin(checkoutRealPath, outputRealPath)) throw new Error('RAGAM_SECURITY_OUTPUT_DIR must resolve outside the source checkout; scanner reports must never be written into the source tree.')
  try { chmodSync(outputRealPath, 0o700) } catch { /* Windows ACLs are managed by the user */ }
  const stamp = now().replace(/[:.]/g, '-').replace(/Z$/, 'Z')
  const name = `${context.commit?.slice(0, 12) ?? 'unknown'}-${stamp}-${context.runId.slice(0, 8)}`
  const runDir = join(OUTPUT_ROOT, name)
  mkdirSync(runDir, { recursive: false, mode: 0o700 })
  const reportsDir = join(runDir, 'reports')
  mkdirSync(reportsDir, { recursive: false, mode: 0o700 })
  try { chmodSync(runDir, 0o700); chmodSync(reportsDir, 0o700) } catch { /* Windows ACLs are managed by the user */ }
  return { runDir, reportsDir, evidencePath: join(runDir, 'open-source-security-qualification.json') }
}

function gitValue(args) {
  const result = run('git', args, { timeout: 30_000, maxBuffer: 24 * 1024 * 1024 })
  return result.exitCode === 0 ? result.stdout : null
}

function walkFiles(root, predicate = () => true, base = root) {
  if (!existsSync(root)) return []
  const out = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    const relativePath = posix(relative(base, path))
    if (entry.isDirectory()) {
      if (!isExcludedFromScannerScope(relativePath)) out.push(...walkFiles(path, predicate, base))
    } else if (entry.isFile() && predicate(path)) out.push(path)
  }
  return out
}

function getSourceIdentity() {
  const commit = gitValue(['rev-parse', 'HEAD'])?.trim() ?? null
  const tree = commit ? gitValue(['rev-parse', 'HEAD^{tree}'])?.trim() ?? null : null
  const status = gitValue(['status', '--porcelain=v1', '--untracked-files=all', '--', '.', ...USER_DATA_GIT_PATHSPECS])
  const statusOk = status !== null
  const trackedDiff = runBinary('git', ['diff', '--binary', 'HEAD', '--', '.', ...USER_DATA_GIT_PATHSPECS], { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 })
  const trackedRaw = run('git', ['ls-files', '--cached', '-z'], { timeout: 30_000, maxBuffer: 24 * 1024 * 1024 })
  const untrackedRaw = run('git', ['ls-files', '--others', '--exclude-standard', '-z'], { timeout: 30_000, maxBuffer: 24 * 1024 * 1024 })
  const ignoredRaw = run('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], { timeout: 30_000, maxBuffer: 24 * 1024 * 1024 })
  const listingAvailable = trackedRaw.exitCode === 0 && untrackedRaw.exitCode === 0 && ignoredRaw.exitCode === 0
  const trackedPaths = new Set(trackedRaw.exitCode === 0 ? trackedRaw.stdout.split('\0').filter(Boolean) : [])
  const ignoredPaths = new Set(ignoredRaw.exitCode === 0 ? ignoredRaw.stdout.split('\0').filter(Boolean) : [])
  const untrackedPaths = new Set(untrackedRaw.exitCode === 0 ? untrackedRaw.stdout.split('\0').filter(Boolean) : [])
  const userDataPaths = new Set([...trackedPaths, ...untrackedPaths, ...ignoredPaths])
  const excludedUserDataFiles = [...userDataPaths].filter((path) => excludedWorktreeClass(path) === 'user-data').length
  const allExtras = [...new Set([...untrackedPaths, ...ignoredPaths])].sort()
  let excludedGeneratedFiles = 0
  const extras = allExtras.filter((path) => {
    const classification = excludedWorktreeClass(path)
    if (classification === 'generated-output') excludedGeneratedFiles += 1
    return classification === null
  })
  const digest = createHash('sha256')
  const trackedDiffAvailable = trackedDiff.exitCode === 0
  digest.update(trackedDiffAvailable ? trackedDiff.stdout : Buffer.from('git-diff-unavailable'))
  let untrackedCount = 0
  let untrackedBytes = 0
  let ignoredCount = 0
  let ignoredBytes = 0
  let extrasReadable = true
  for (const encoded of extras) {
    const absolute = join(ROOT, encoded)
    let info
    try { info = lstatSync(absolute) } catch { extrasReadable = false; continue }
    let bytes
    try {
      if (info.isSymbolicLink()) bytes = Buffer.from(`symlink\0${readlinkSync(absolute)}`)
      else if (info.isFile()) bytes = readFileSync(absolute)
      else continue
    } catch { extrasReadable = false; continue }
    digest.update(`\0${posix(encoded)}\0${sha256(bytes)}`)
    if (ignoredPaths.has(encoded)) {
      ignoredCount += 1
      ignoredBytes += bytes.length
    } else {
      untrackedCount += 1
      untrackedBytes += bytes.length
    }
  }
  const identityAvailable = Boolean(commit && tree && statusOk && listingAvailable && trackedDiffAvailable && extrasReadable)
  const clean = identityAvailable && status.trim() === '' && ignoredCount === 0
  return {
    commit,
    tree,
    clean,
    statusAvailable: statusOk,
    identityAvailable,
    trackedDiffAvailable,
    listingAvailable,
    workingTreeSha256: digest.digest('hex'),
    untrackedFiles: untrackedCount,
    untrackedBytes,
    ignoredWorktreeFiles: ignoredCount,
    ignoredWorktreeBytes: ignoredBytes,
    excludedGeneratedFiles,
    excludedUserDataFiles,
    statusText: status,
  }
}

function snapshotInventory(sourceRoot) {
  const digest = createHash('sha256')
  let files = 0
  let bytes = 0
  let symlinks = 0
  let excludedGeneratedEntries = 0
  let excludedUserDataEntries = 0
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      const relativePath = posix(relative(sourceRoot, path))
      const classification = excludedWorktreeClass(relativePath)
      if (classification === 'generated-output') { excludedGeneratedEntries += 1; continue }
      if (classification === 'user-data') { excludedUserDataEntries += 1; continue }
      if (classification) { excludedGeneratedEntries += 1; continue }
      if (entry.isDirectory()) { walk(path); continue }
      let content
      if (entry.isSymbolicLink()) {
        content = Buffer.from(`symlink${String.fromCharCode(0)}${readlinkSync(path)}`)
        symlinks += 1
      } else if (entry.isFile()) content = readFileSync(path)
      else continue
      digest.update(`${String.fromCharCode(0)}${relativePath}${String.fromCharCode(0)}${sha256(content)}`)
      files += 1
      bytes += content.length
    }
  }
  walk(sourceRoot)
  return { sha256: digest.digest('hex'), files, bytes, symlinks, excludedGeneratedEntries, excludedUserDataEntries }
}

function createScanSnapshot(context, runDir) {
  if (!context.identityAvailable || !context.commit || !context.tree) {
    return { ok: false, path: null, reason: 'Repository commit/tree or complete working-tree fingerprint could not be measured; scanner execution was refused.' }
  }
  const sourceRoot = join(runDir, 'source')
  if (existsSync(sourceRoot)) return { ok: false, path: null, reason: 'Unique external source snapshot path already exists; refusing to overwrite it.' }
  let worktreeAdded = false
  let excludedGeneratedFiles = 0
  let excludedUserDataFiles = 0
  let copiedFiles = 0
  const sourceInventoryEntries = []
  let copiedBytes = 0
  let copiedSymlinks = 0
  if (context.clean) {
    const committedPaths = run('git', ['ls-tree', '-r', '--name-only', '-z', context.commit], { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 })
    if (committedPaths.exitCode !== 0) {
      return { ok: false, path: null, reason: 'Git could not enumerate the immutable commit paths to verify user-data exclusions; no scanner was run.' }
    }
    const committedUserDataCount = committedPaths.stdout.split(String.fromCharCode(0)).filter(Boolean)
      .filter((pathText) => excludedWorktreeClass(pathText) === 'user-data').length
    if (committedUserDataCount > 0) {
      return {
        ok: false,
        path: null,
        excludedUserDataEntries: committedUserDataCount,
        reason: 'The immutable commit contains tracked user-data paths; source checkout and scanner execution were refused to protect their contents.',
      }
    }
    const added = run('git', ['worktree', 'add', '--detach', sourceRoot, context.commit], { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 })
    if (added.exitCode !== 0) return { ok: false, path: null, reason: 'Could not create a detached worktree for the clean recorded commit; no scanner was run.' }
    worktreeAdded = true
    const head = run('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, timeout: 15_000, maxBuffer: 1024 * 1024 })
    const status = run('git', ['status', '--porcelain=v1', '--untracked-files=all'], { cwd: sourceRoot, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 })
    if (head.exitCode !== 0 || head.stdout.trim() !== context.commit || status.exitCode !== 0 || status.stdout.trim() !== '') {
      run('git', ['worktree', 'remove', '--force', sourceRoot], { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
      return { ok: false, path: null, reason: 'Detached worktree commit/status verification failed; no scanner was run.' }
    }
    const tracked = run('git', ['ls-files', '--cached', '-z'], { cwd: sourceRoot, timeout: 60_000, maxBuffer: 32 * 1024 * 1024 })
    if (tracked.exitCode !== 0) {
      run('git', ['worktree', 'remove', '--force', sourceRoot], { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
      return { ok: false, path: null, reason: 'Git could not enumerate every tracked path in the detached worktree; no scanner was run.' }
    }
    try {
      for (const pathText of tracked.stdout.split(String.fromCharCode(0)).filter(Boolean).sort()) {
        const classification = excludedWorktreeClass(pathText)
        if (classification) {
          if (classification === 'user-data') excludedUserDataFiles += 1
          else sourceInventoryEntries.push({ path: pathText, classification, includedInSnapshot: false, contentRead: false })
          continue
        }
        const path = join(sourceRoot, pathText)
        const info = lstatSync(path)
        if (info.isSymbolicLink()) {
          const link = readlinkSync(path)
          const resolvedTarget = resolve(dirname(path), link)
          if (!pathIsWithin(sourceRoot, resolvedTarget) || isExcludedFromScannerScope(posix(relative(sourceRoot, resolvedTarget)))) {
            throw new Error('external-or-user-data-symlink')
          }
          sourceInventoryEntries.push({ path: pathText, classification: 'tracked-source', type: 'symlink', includedInSnapshot: true, targetSha256: sha256(Buffer.from(link)) })
        } else if (info.isFile()) {
          const content = readFileSync(path)
          sourceInventoryEntries.push({ path: pathText, classification: 'tracked-source', type: 'file', includedInSnapshot: true, bytes: content.length, sha256: sha256(content) })
        } else {
          throw new Error('unsupported-source-entry')
        }
      }
    } catch {
      run('git', ['worktree', 'remove', '--force', sourceRoot], { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
      return { ok: false, path: null, reason: 'A tracked path in the detached source worktree could not be classified safely; no scanner was run.' }
    }
  } else {
    mkdirSync(sourceRoot, { recursive: false, mode: 0o700 })
    const listed = run('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 })
    const tracked = run('git', ['ls-files', '--cached', '-z'], { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 })
    const ignored = run('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 })
    if (listed.exitCode !== 0 || tracked.exitCode !== 0 || ignored.exitCode !== 0) {
      rmSync(sourceRoot, { recursive: true, force: true })
      return { ok: false, path: null, reason: 'Git could not enumerate every tracked, untracked and ignored source path; no scanner was run.' }
    }
    const trackedPaths = new Set(tracked.stdout.split(String.fromCharCode(0)).filter(Boolean))
    const ignoredPaths = new Set(ignored.stdout.split(String.fromCharCode(0)).filter(Boolean))
    const paths = [...new Set([...listed.stdout.split(String.fromCharCode(0)), ...ignoredPaths])].filter(Boolean).sort()
    try {
      for (const pathText of paths) {
        const excludedClass = excludedWorktreeClass(pathText)
        if (excludedClass) {
          if (excludedClass === 'generated-output') {
            excludedGeneratedFiles += 1
            sourceInventoryEntries.push({ path: pathText, classification: excludedClass, includedInSnapshot: false, contentRead: false })
          } else if (excludedClass === 'user-data') {
            excludedUserDataFiles += 1
          } else {
            throw new Error('invalid-source-path')
          }
          continue
        }
        const classification = trackedPaths.has(pathText) ? 'tracked-source' : (ignoredPaths.has(pathText) ? 'ignored-untracked-source' : 'untracked-source')
        const source = join(ROOT, pathText)
        let info
        try { info = lstatSync(source) } catch {
          sourceInventoryEntries.push({ path: pathText, classification: trackedPaths.has(pathText) ? 'tracked-deleted' : 'source-path-unavailable', includedInSnapshot: false, contentRead: false })
          if (!trackedPaths.has(pathText)) throw new Error('source-path-disappeared')
          continue
        }
        const target = join(sourceRoot, pathText)
        mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
        if (info.isSymbolicLink()) {
          const link = readlinkSync(source)
          const resolvedTarget = resolve(dirname(source), link)
          if (!pathIsWithin(ROOT, resolvedTarget) || isExcludedFromScannerScope(relative(ROOT, resolvedTarget))) {
            throw new Error('external-or-generated-symlink')
          }
          const snapshotTarget = join(sourceRoot, relative(ROOT, resolvedTarget))
          symlinkSync(relative(dirname(target), snapshotTarget), target)
          copiedSymlinks += 1
          sourceInventoryEntries.push({ path: pathText, classification, type: 'symlink', includedInSnapshot: true, targetSha256: sha256(Buffer.from(link)) })
        } else if (info.isFile()) {
          const content = readFileSync(source)
          writeFileSync(target, content, { mode: info.mode & 0o111 ? 0o700 : 0o600, flag: 'wx' })
          copiedFiles += 1
          copiedBytes += content.length
          sourceInventoryEntries.push({ path: pathText, classification, type: 'file', includedInSnapshot: true, bytes: content.length, sha256: sha256(content) })
        } else {
          throw new Error('unsupported-source-entry')
        }
      }
    } catch {
      rmSync(sourceRoot, { recursive: true, force: true })
      return { ok: false, path: null, reason: 'A source file or symlink could not be safely materialized inside the isolated snapshot; no scanner was run.' }
    }
    const afterCopy = getSourceIdentity()
    if (!afterCopy.identityAvailable || afterCopy.commit !== context.commit || afterCopy.tree !== context.tree || afterCopy.workingTreeSha256 !== context.workingTreeSha256) {
      rmSync(sourceRoot, { recursive: true, force: true })
      return { ok: false, path: null, reason: 'The source worktree changed during snapshot creation; no scanner was run.' }
    }
  }

  let inventory
  try { inventory = snapshotInventory(sourceRoot) } catch {
    if (worktreeAdded) run('git', ['worktree', 'remove', '--force', sourceRoot], { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
    else rmSync(sourceRoot, { recursive: true, force: true })
    return { ok: false, path: null, reason: 'The isolated source snapshot could not be fingerprinted; no scanner was run.' }
  }
  if (!worktreeAdded && inventory.files !== copiedFiles + copiedSymlinks) {
    rmSync(sourceRoot, { recursive: true, force: true })
    return { ok: false, path: null, reason: 'The isolated snapshot file count differs from the materialized working-tree contents; no scanner was run.' }
  }
  const inventoryManifestPath = join(runDir, 'source-inventory.json')
  writeJson(inventoryManifestPath, {
    schema: 'ragam-oss-source-inventory/1',
    recordedAt: now(),
    baseCommit: context.commit,
    baseTree: context.tree,
    workingTreeSha256: context.workingTreeSha256,
    snapshotSha256: inventory.sha256,
    exclusions: {
      generatedOutputEntries: inventory.excludedGeneratedEntries + excludedGeneratedFiles,
      userData: {
        classification: 'user-data',
        directory: '.aetheris-data/',
        workingTreeFileCount: context.excludedUserDataFiles ?? 0,
        snapshotEntryCount: inventory.excludedUserDataEntries + excludedUserDataFiles,
        includedInSnapshot: false,
        contentRead: false,
      },
    },
    entries: sourceInventoryEntries,
  })
  const inventoryManifestSha256 = sha256(readFileSync(inventoryManifestPath))
  const snapshot = {
    ok: true,
    path: sourceRoot,
    mode: worktreeAdded ? 'detached-clean-commit-worktree' : 'isolated-full-working-tree-snapshot',
    exact: true,
    worktreeAdded,
    baseCommit: context.commit,
    baseTree: context.tree,
    workingTreeSha256: context.workingTreeSha256,
    snapshotSha256: inventory.sha256,
    inventoryManifest: relativeToOutput(inventoryManifestPath),
    inventoryManifestSha256,
    inventoryEntryCount: sourceInventoryEntries.length,
    files: inventory.files,
    bytes: inventory.bytes,
    symlinks: inventory.symlinks,
    excludedGeneratedEntries: inventory.excludedGeneratedEntries + excludedGeneratedFiles,
    excludedUserDataEntries: inventory.excludedUserDataEntries + excludedUserDataFiles,
    copiedFiles,
    copiedBytes,
    copiedSymlinks,
    stableDuringRun: null,
  }
  writeJson(join(runDir, 'source-snapshot.json'), {
    schema: 'ragam-oss-source-snapshot/1',
    recordedAt: now(),
    mode: snapshot.mode,
    baseCommit: snapshot.baseCommit,
    baseTree: snapshot.baseTree,
    workingTreeSha256: snapshot.workingTreeSha256,
    snapshotSha256: snapshot.snapshotSha256,
    inventoryManifest: snapshot.inventoryManifest,
    inventoryManifestSha256: snapshot.inventoryManifestSha256,
    inventoryEntryCount: snapshot.inventoryEntryCount,
    fileCount: snapshot.files,
    byteCount: snapshot.bytes,
    symlinkCount: snapshot.symlinks,
    excludedGeneratedEntries: snapshot.excludedGeneratedEntries,
    excludedUserDataEntries: snapshot.excludedUserDataEntries,
    stableAtCreation: true,
  })
  return snapshot
}

function snapshotStillMatches(snapshot) {
  if (!snapshot?.ok || !existsSync(snapshot.path)) return false
  try { return snapshotInventory(snapshot.path).sha256 === snapshot.snapshotSha256 } catch { return false }
}

function cleanupScanSnapshot(snapshot) {
  if (!snapshot?.path) return true
  if (snapshot.worktreeAdded) {
    const removed = run('git', ['worktree', 'remove', '--force', snapshot.path], { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
    return removed.exitCode === 0
  }
  rmSync(snapshot.path, { recursive: true, force: true })
  return !existsSync(snapshot.path)
}

function rulesetIdentity(sourceRoot) {
  const files = walkFiles(join(sourceRoot, semgrepRuleRoot), (path) => extname(path).toLowerCase() === '.yaml', sourceRoot).sort()
  const hash = createHash('sha256')
  for (const path of files) {
    const rel = posix(relative(sourceRoot, path))
    hash.update(`${rel}\0${sha256(readFileSync(path))}\n`)
  }
  return { path: semgrepRuleRoot, fileCount: files.length, sha256: hash.digest('hex') }
}

function addReport(reports, fullPath, format, validation) {
  if (!existsSync(fullPath)) return null
  const bytes = readFileSync(fullPath)
  const report = {
    path: relativeToOutput(fullPath),
    format,
    bytes: bytes.length,
    sha256: sha256(bytes),
    validated: validation,
    sanitized: true,
  }
  reports.push(report)
  return report
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  return path
}

function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, text, { encoding: 'utf8', mode: 0o600 })
  return path
}

function validateJsonReport(path, predicate = () => true) {
  try { return predicate(JSON.parse(readFileSync(path, 'utf8'))) === true } catch { return false }
}

function validateSarif(path) {
  return validateJsonReport(path, (value) => value?.version === '2.1.0' && Array.isArray(value?.runs) && value.runs.length === 1)
}

function validateHtml(path, brand) {
  try {
    const text = readFileSync(path, 'utf8')
    return /<html[\s>]/i.test(text) && /<\/html>/i.test(text) && text.includes(brand)
  } catch { return false }
}

function createScannerRecord({ name, version = null, status = 'NOT_RUN', reason = null, scope = {} } = {}) {
  return {
    name,
    version,
    execution: {
      executed: false,
      status,
      startedAt: null,
      completedAt: null,
      exitCode: null,
      reason,
      runs: [],
    },
    scope,
    findings: [],
    findingSummary: summarizeFindings([]),
    reviewState: 'NOT_TESTED',
    reports: [],
  }
}

function finishRecord(record, { version, status, startedAt, exitCode, reason = null, runs = [], findings = [], reports = [], scope = record.scope } = {}) {
  record.version = version ?? record.version
  record.execution = {
    executed: runs.some((item) => item.executed === true),
    status,
    startedAt: startedAt ?? record.execution.startedAt,
    completedAt: now(),
    exitCode: Number.isInteger(exitCode) ? exitCode : null,
    reason,
    runs,
  }
  record.scope = scope
  record.findings = findings
  record.findingSummary = summarizeFindings(findings)
  record.reviewState = findings.length
    ? (findings.every((finding) => finding.reviewState === 'REVIEWED') ? 'REVIEWED' : 'UNREVIEWED')
    : (record.execution.executed ? 'NO_FINDINGS' : 'NOT_TESTED')
  record.reports = reports
  return record
}

function verifyReportHashes(scans, { runDir }) {
  const byScanner = {}
  for (const [key, scan] of Object.entries(scans)) {
    const reports = Array.isArray(scan?.reports) ? scan.reports : []
    if (!reports.length) {
      byScanner[key] = { verified: false, count: 0, method: 'sha256sum -c', reason: 'No validated scanner reports were produced.' }
      continue
    }
    const lines = []
    let missing = null
    for (const report of reports) {
      const path = join(OUTPUT_ROOT, report.path)
      if (!existsSync(path)) { missing = relativeToOutput(path); break }
      lines.push(`${report.sha256}  ${relative(runDir, path).split(sep).join('/')}`)
    }
    if (missing) {
      byScanner[key] = { verified: false, count: reports.length, method: 'sha256sum -c', reason: `Expected report is missing: ${missing}.` }
      continue
    }
    const manifestPath = join(runDir, `SHA256SUMS-${key}`)
    writeText(manifestPath, `${lines.join('\n')}\n`)
    const checked = run('sha256sum', ['-c', relative(runDir, manifestPath).split(sep).join('/')], { cwd: runDir, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
    byScanner[key] = checked.exitCode === 0
      ? { verified: true, count: reports.length, method: 'sha256sum -c', manifest: relativeToOutput(manifestPath), reason: null }
      : { verified: false, count: reports.length, method: 'sha256sum -c', reason: checked.errorCode ? `Independent checksum verifier unavailable (${checked.errorCode}).` : `Independent sha256sum verification failed (exit ${checked.exitCode}).` }
  }
  const byArtifact = {}
  if (scans.dast) {
    const report = (scans.dast.reports ?? []).find((item) => item.path.endsWith('/dast-authz-probes.json'))
    if (!report) {
      byArtifact.dastAuthz = { verified: false, count: 0, method: 'sha256sum -c', reason: 'The dedicated authentication/authorization report was not produced.' }
    } else {
      const path = join(OUTPUT_ROOT, report.path)
      if (!existsSync(path)) {
        byArtifact.dastAuthz = { verified: false, count: 1, method: 'sha256sum -c', reason: 'The dedicated authentication/authorization report is missing.' }
      } else {
        const manifestPath = join(runDir, 'SHA256SUMS-authz')
        writeText(manifestPath, `${report.sha256}  ${relative(runDir, path).split(sep).join('/')}\n`)
        const checked = run('sha256sum', ['-c', relative(runDir, manifestPath).split(sep).join('/')], { cwd: runDir, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
        byArtifact.dastAuthz = checked.exitCode === 0
          ? { verified: true, count: 1, method: 'sha256sum -c', manifest: relativeToOutput(manifestPath), report: report.path, reason: null }
          : { verified: false, count: 1, method: 'sha256sum -c', report: report.path, reason: checked.errorCode ? `Independent authz checksum verifier unavailable (${checked.errorCode}).` : `Independent authz checksum verification failed (exit ${checked.exitCode}).` }
      }
    }
  }
  const sourceArtifactNames = ['source-snapshot.json', 'source-inventory.json']
  const sourceArtifacts = sourceArtifactNames.map((name) => ({ name, path: join(runDir, name) }))
  if (sourceArtifacts.some((item) => !existsSync(item.path))) {
    byArtifact.sourceSnapshot = { verified: false, count: 0, method: 'sha256sum -c', reason: 'The source snapshot or file inventory manifest is missing.' }
  } else {
    const sourceLines = sourceArtifacts.map((item) => `${sha256(readFileSync(item.path))}  ${item.name}`)
    const manifestPath = join(runDir, 'SHA256SUMS-source-snapshot')
    writeText(manifestPath, `${sourceLines.join('\n')}\n`)
    const checked = run('sha256sum', ['-c', relative(runDir, manifestPath).split(sep).join('/')], { cwd: runDir, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 })
    byArtifact.sourceSnapshot = checked.exitCode === 0
      ? { verified: true, count: sourceArtifacts.length, method: 'sha256sum -c', manifest: relativeToOutput(manifestPath), files: sourceArtifacts.map((item) => ({ path: relativeToOutput(item.path), bytes: statSync(item.path).size, sha256: sha256(readFileSync(item.path)) })), reason: null }
      : { verified: false, count: sourceArtifacts.length, method: 'sha256sum -c', reason: checked.errorCode ? `Independent source-manifest checksum verifier unavailable (${checked.errorCode}).` : `Independent source-manifest checksum verification failed (exit ${checked.exitCode}).` }
  }
  const values = Object.values(byScanner)
  const artifactValues = Object.values(byArtifact)
  const allVerified = values.length > 0 && values.every((item) => item.verified) && artifactValues.every((item) => item.verified)
  return {
    verified: allVerified,
    count: values.reduce((sum, item) => sum + item.count, 0),
    method: 'sha256sum -c (per-scanner reports, dedicated authz report, and source snapshot/inventory manifests)',
    byScanner,
    byArtifact,
    reason: allVerified ? null : 'One or more requested scanner report sets or independently checked artifacts failed verification or produced no reports.',
  }
}

function initialGate(id, name, requested, mode) {
  return {
    id,
    name,
    independent: true,
    mandatory: true,
    status: requested ? 'BLOCKED' : 'NOT TESTED',
    reason: requested ? 'Scanner has not completed.' : `Not executed by release:${mode}; rerun the individual command or release:security:full.`,
    reviewState: 'NOT TESTED',
    findingSummary: summarizeFindings([]),
    evidence: [],
  }
}

function updateGate(record, { id, name, source, hashVerification, context, evidencePath, findings = record.findings, activeScanRequired = false, activeScanPerformed = false, blockOnAnyFinding = false }) {
  const complete = record.execution.status === 'COMPLETED'
  const ownHashVerification = hashVerification.byScanner?.[source.key] ?? { verified: false, reason: 'Independent report hash verification is unavailable.' }
  const validated = record.reports.length > 0 && record.reports.every((report) => report.validated && report.sha256) && ownHashVerification.verified === true
  const gate = gateFromScanner({
    executed: record.execution.executed,
    complete,
    validated,
    cleanCheckout: context.clean && context.statusAvailable,
    activeScanRequired,
    activeScanPerformed,
    findings,
    blocked: record.execution.status === 'BLOCKED',
    notTested: record.execution.status === 'NOT_RUN',
    executionFailed: record.execution.status === 'FAILED',
    blockOnAnyFinding,
  })
  return {
    id,
    name,
    independent: true,
    mandatory: true,
    status: gate.status,
    reason: record.execution.reason || gate.reason,
    reviewState: record.reviewState,
    findingSummary: summarizeFindings(findings),
    reports: record.reports.map(({ path, format, sha256, bytes, validated: reportValidated }) => ({ path, format, sha256, bytes, validated: reportValidated })),
    evidence: [
      ...(record.execution.executed ? [{ command: source.command, exitCode: record.execution.exitCode, completedAt: record.execution.completedAt }] : []),
      ...(record.execution.executed ? [{ artifact: relativeToOutput(evidencePath), commit: context.commit }] : []),
    ],
    scanner: source,
    hashVerification: { verified: ownHashVerification.verified === true, method: ownHashVerification.method, count: record.reports.length, reason: ownHashVerification.reason ?? null },
  }
}

function controlGate({ id, name, status, reason, reviewState = 'NOT APPLICABLE', findingSummary = summarizeFindings([]), evidence = [], details = {} }) {
  return { id, name, independent: true, mandatory: true, status, reason, reviewState, findingSummary, evidence, ...details }
}

function findingReviewGate({ requested, mode, record, evidencePath }) {
  const name = GATE_NAMES.findingReview
  if (!requested.includes('sast')) return initialGate(GATE_IDS.findingReview, name, false, mode)
  if (record.execution.status !== 'COMPLETED') {
    const notTested = record.execution.status === 'BLOCKED' || record.execution.status === 'NOT_RUN' || !record.execution.executed
    return controlGate({
      id: GATE_IDS.findingReview,
      name,
      status: notTested ? 'NOT TESTED' : 'FAIL',
      reason: notTested ? 'No valid Semgrep report was available to review; finding review was not performed.' : 'Semgrep execution failed before a valid finding-review set could be established.',
      reviewState: 'NOT TESTED',
      evidence: record.execution.executed ? [{ artifact: relativeToOutput(evidencePath), commit: record.source?.commit ?? null }] : [],
    })
  }
  const unreviewed = record.findings.filter((finding) => finding.reviewState !== 'REVIEWED' || !validSemgrepReview(finding.review))
  const acceptedRiskMissingApproval = record.findings.filter((finding) => finding.review?.disposition === 'OWNER_ACCEPTED_RISK'
    && !(finding.review.ownerApproval?.required === true && finding.review.ownerApproval?.status === 'APPROVED'))
  const passed = unreviewed.length === 0 && acceptedRiskMissingApproval.length === 0
  const report = record.reports.find((item) => item.path.endsWith('/semgrep.json'))
  return controlGate({
    id: GATE_IDS.findingReview,
    name,
    status: passed ? 'PASS' : 'FAIL',
    reason: passed
      ? (record.findings.length ? 'Every Semgrep finding has an exact-fingerprint technical disposition; reviewer labels are unauthenticated provenance, not human or owner approval.' : 'Semgrep completed with no findings requiring individual review.')
      : `${unreviewed.length} Semgrep finding(s) remain unreviewed or lack complete technical disposition; self-asserted owner-risk dispositions are not accepted.`,
    reviewState: passed ? (record.findings.length ? 'REVIEWED' : 'NO_FINDINGS') : 'UNREVIEWED',
    findingSummary: record.findingSummary,
    evidence: [
      ...(report ? [{ artifact: report.path, sha256: report.sha256 }] : []),
      { artifact: relativeToOutput(evidencePath), commit: record.source?.commit ?? null },
    ],
    details: {
      reviewedCount: record.findings.length - unreviewed.length,
      unreviewedCount: unreviewed.length,
      ownerApprovalMissingCount: acceptedRiskMissingApproval.length,
      dispositions: Object.fromEntries(['FALSE_POSITIVE', 'OWNER_ACCEPTED_RISK'].map((disposition) => [
        disposition, record.findings.filter((finding) => finding.review?.disposition === disposition).length,
      ])),
    },
  })
}

function authzGate({ requested, mode, record, hashVerification }) {
  const name = GATE_NAMES.authz
  if (!requested.includes('dast')) return initialGate(GATE_IDS.authz, name, false, mode)
  const probeRun = record.execution.runs.find((item) => item.name === 'authz-boundary-probes')
  if (!probeRun) {
    const unavailable = ['BLOCKED', 'FAILED', 'NOT_RUN'].includes(record.execution.status)
    return controlGate({
      id: GATE_IDS.authz,
      name,
      status: unavailable ? 'BLOCKED' : 'NOT TESTED',
      reason: unavailable ? 'DAST prerequisites or isolated-stack startup did not complete; authentication/authorization probes did not execute.' : 'The DAST run completed without an authentication/authorization probe record; no valid probe result is available.',
      reviewState: 'NOT TESTED',
    })
  }
  const report = record.reports.find((item) => item.path.endsWith('/dast-authz-probes.json'))
  const hash = hashVerification.byArtifact?.dastAuthz
  const passed = probeRun.executed === true
    && probeRun.exitCode === 0
    && probeRun.coverageComplete === true
    && probeRun.failedProbeCount === 0
    && probeRun.reportValidated === true
    && report?.validated === true
    && hash?.verified === true
  const attempted = probeRun.executed === true
  const status = passed ? 'PASS' : (attempted ? 'FAIL' : 'BLOCKED')
  return controlGate({
    id: GATE_IDS.authz,
    name,
    status,
    reason: passed
      ? 'All expected synthetic anonymous/owner/member probes passed and the sanitized result was hash-verified.'
      : (attempted ? 'Authentication/authorization probes failed, were incomplete, or lacked independently verified sanitized evidence.' : 'Authentication/authorization probe prerequisites were unavailable.'),
    reviewState: 'NOT APPLICABLE',
    findingSummary: summarizeFindings(record.findings.filter((finding) => finding.ruleId === 'ragam.authz.boundary')),
    evidence: report ? [{ artifact: report.path, sha256: report.sha256, verified: hash?.verified === true }] : [],
    details: {
      expectedProbeCount: probeRun.expectedProbeCount ?? null,
      observedProbeCount: probeRun.probeCount ?? null,
      failedProbeCount: probeRun.failedProbeCount ?? null,
      coverageComplete: probeRun.coverageComplete === true,
      checksumVerified: hash?.verified === true,
    },
  })
}

function checksumGate({ requested, mode, scans, hashVerification }) {
  const name = GATE_NAMES.checksums
  if (!requested.length) return initialGate(GATE_IDS.checksums, name, false, mode)
  const requestedScans = requested.map((key) => scans[key])
  const unavailable = requestedScans.some((scan) => scan.execution.status === 'BLOCKED')
  const failedAttempt = requestedScans.some((scan) => scan.execution.status === 'FAILED')
  const anyExecuted = requestedScans.some((scan) => scan.execution.executed)
  const manifests = [
    ...Object.entries(hashVerification.byScanner ?? {}).flatMap(([key, value]) => value.manifest
      ? [{ scanner: key, artifact: value.manifest, verified: value.verified === true, reportCount: value.count }]
      : []),
    ...Object.entries(hashVerification.byArtifact ?? {}).flatMap(([key, value]) => value.manifest
      ? [{ scanner: key, artifact: value.manifest, verified: value.verified === true, reportCount: value.count }]
      : []),
  ]
  const status = hashVerification.verified ? 'PASS' : (failedAttempt ? 'FAIL' : (unavailable || !anyExecuted ? 'BLOCKED' : 'FAIL'))
  return controlGate({
    id: GATE_IDS.checksums,
    name,
    status,
    reason: hashVerification.verified
      ? 'Every requested sanitized scanner report was independently recomputed with sha256sum -c.'
      : (status === 'BLOCKED' ? 'One or more requested scanners were unavailable or produced no report set to verify.' : 'An independent report checksum failed or a scanner execution did not produce a complete report set.'),
    evidence: manifests,
    details: { method: hashVerification.method, verified: hashVerification.verified, reportCount: hashVerification.count, byScanner: hashVerification.byScanner, byArtifact: hashVerification.byArtifact },
  })
}

function sourceIntegrityGate({ context, hashVerification }) {
  const name = GATE_NAMES.sourceIntegrity
  if (!context.identityAvailable || !context.statusAvailable) {
    return controlGate({
      id: GATE_IDS.sourceIntegrity,
      name,
      status: 'BLOCKED',
      reason: 'Git could not establish the base commit, tree, status, and complete source fingerprint.',
      reviewState: 'NOT TESTED',
    })
  }
  const snapshot = context.sourceSnapshot ?? {}
  const sourceArtifactsVerified = hashVerification.byArtifact?.sourceSnapshot?.verified === true
  const passed = context.clean === true && context.workingTreeStable === true
    && snapshot.status === 'READY' && snapshot.exact === true
    && snapshot.stableDuringRun === true && snapshot.cleanupSucceeded === true
    && sourceArtifactsVerified
  return controlGate({
    id: GATE_IDS.sourceIntegrity,
    name,
    status: passed ? 'PASS' : 'FAIL',
    reason: passed
      ? 'The exact clean commit and source snapshot fingerprints remained stable; the temporary snapshot was removed successfully.'
      : 'Source-integrity failure: checkout was dirty, the immutable source identity changed, the isolated snapshot was incomplete/unstable, or cleanup failed.',
    reviewState: passed ? 'VERIFIED' : 'FAILED',
    evidence: [
      ...(snapshot.manifest ? [{ artifact: snapshot.manifest, sourceSnapshotSha256: snapshot.snapshotSha256 }] : []),
      ...(snapshot.inventoryManifest ? [{ artifact: snapshot.inventoryManifest, sha256: snapshot.inventoryManifestSha256, entryCount: snapshot.inventoryEntryCount }] : []),
      ...(hashVerification.byArtifact?.sourceSnapshot?.manifest ? [{ artifact: hashVerification.byArtifact.sourceSnapshot.manifest, verified: sourceArtifactsVerified }] : []),
    ],
    details: {
      baseCommit: context.commit,
      baseTree: context.tree,
      workingTreeSha256: context.workingTreeSha256,
      cleanCheckout: context.clean,
      workingTreeStable: context.workingTreeStable,
      snapshotMode: snapshot.mode,
      snapshotSha256: snapshot.snapshotSha256,
      inventoryManifest: snapshot.inventoryManifest,
      inventoryManifestSha256: snapshot.inventoryManifestSha256,
      inventoryEntryCount: snapshot.inventoryEntryCount,
      sourceArtifactsVerified,
      snapshotStable: snapshot.stableDuringRun,
      snapshotCleanupSucceeded: snapshot.cleanupSucceeded,
      fileCount: snapshot.fileCount,
      byteCount: snapshot.byteCount,
      excludedGeneratedEntries: snapshot.excludedGeneratedEntries,
      excludedUserDataEntries: snapshot.excludedUserDataEntries,
    },
  })
}

function writeEvidence(path, report) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  try { chmodSync(temporary, 0o600) } catch { /* permissions are managed by Windows ACLs */ }
  // Write the fixed evidence path atomically; the file contains sanitized scanner output only.
  renameSync(temporary, path)
}

function semgrepSuppressionReason(sourceRoot) {
  const present = walkFiles(sourceRoot, (path) => path.split(sep).at(-1) === '.semgrepignore', sourceRoot)
    .map((path) => posix(relative(sourceRoot, path)))
    .sort()
  return present.length
    ? `Semgrep suppression file(s) are not permitted for this gate: ${present.join(', ')}.`
    : null
}

const SEMGREP_REVIEW_PATH = 'security/reviews/semgrep-findings.json'
const GITLEAKS_REVIEW_PATH = 'security/reviews/gitleaks-findings.json'

function validGitleaksReview(entry) {
  const dispositions = new Set(['SYNTHETIC_TEST_FIXTURE', 'DOCUMENTATION_EXAMPLE', 'SOURCE_HASH_METADATA'])
  const allowedFields = new Set(['id', 'ruleId', 'file', 'startLine', 'endLine', 'commit', 'fingerprint', 'scan', 'disposition', 'reviewedAt', 'reviewer', 'rationale', 'evidence', 'residualRisk', 'ownerApproval'])
  return entry && typeof entry === 'object' && Object.keys(entry).every((key) => allowedFields.has(key))
    && /^[a-f0-9]{24}$/.test(String(entry.id ?? ''))
    && typeof entry.ruleId === 'string' && /^[a-z0-9-]{1,80}$/.test(entry.ruleId)
    && typeof entry.file === 'string' && entry.file.length > 0 && !entry.file.startsWith('/') && !entry.file.split('/').includes('..')
    && Number.isInteger(entry.startLine) && entry.startLine > 0
    && Number.isInteger(entry.endLine) && entry.endLine >= entry.startLine
    && /^[a-f0-9]{40}$/.test(String(entry.commit ?? ''))
    && entry.scan === 'git-history'
    && entry.fingerprint === (String(entry.commit) + ':' + entry.file + ':' + entry.ruleId + ':' + String(entry.startLine))
    && dispositions.has(entry.disposition)
    && typeof entry.reviewedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.reviewedAt)
    && Number.isFinite(Date.parse(entry.reviewedAt + 'T00:00:00.000Z'))
    && new Date(Date.parse(entry.reviewedAt + 'T00:00:00.000Z')).toISOString().slice(0, 10) === entry.reviewedAt
    && Date.parse(entry.reviewedAt + 'T00:00:00.000Z') <= Date.now()
    && typeof entry.reviewer === 'string' && entry.reviewer.length <= 180 && !/[\r\n\0-\x1f]/.test(entry.reviewer)
    && typeof entry.rationale === 'string' && entry.rationale.length >= 40 && entry.rationale.length <= 1200
    && Array.isArray(entry.evidence) && entry.evidence.length > 0
    && entry.evidence.every((item) => typeof item === 'string' && item.length >= 12 && item.length <= 300)
    && typeof entry.residualRisk === 'string' && entry.residualRisk.length >= 40 && entry.residualRisk.length <= 600
    && entry.ownerApproval?.required === false && entry.ownerApproval?.status === 'NOT_REQUIRED'
}

function loadGitleaksReviewCatalog(sourceRoot) {
  const path = join(sourceRoot, GITLEAKS_REVIEW_PATH)
  if (!existsSync(path)) return { ok: false, entries: [], sha256: null, reason: 'No exact-fingerprint Git-history review catalog is present.' }
  try {
    const bytes = readFileSync(path)
    const catalog = JSON.parse(bytes.toString('utf8'))
    if (catalog?.schema !== 'ragam-gitleaks-finding-reviews/1' || !Array.isArray(catalog.findings)) {
      return { ok: false, entries: [], sha256: sha256(bytes), reason: 'Gitleaks finding review catalog schema is invalid.' }
    }
    const entries = catalog.findings
    const fingerprints = entries.map((entry) => entry?.fingerprint)
    if (new Set(fingerprints).size !== fingerprints.length || entries.some((entry) => !validGitleaksReview(entry))) {
      return { ok: false, entries: [], sha256: sha256(bytes), reason: 'Gitleaks review catalog contains duplicate, malformed or unsupported dispositions.' }
    }
    return { ok: true, entries, sha256: sha256(bytes), reason: null }
  } catch {
    return { ok: false, entries: [], sha256: null, reason: 'Gitleaks review catalog could not be parsed; findings remain unreviewed.' }
  }
}

export function applyGitleaksReviews(findings, catalog) {
  const byFingerprint = new Map((catalog?.entries ?? []).map((entry) => [entry.fingerprint, entry]))
  return findings.map((finding) => {
    const entry = byFingerprint.get(finding.fingerprint)
    const exact = catalog?.ok === true && entry && validGitleaksReview(entry)
      && entry.id === finding.id && entry.ruleId === finding.ruleId
      && entry.file === finding.file && entry.startLine === finding.startLine
      && entry.endLine === finding.endLine && entry.commit === finding.commit
      && entry.scan === finding.scan
    if (!exact) return { ...finding, reviewState: 'UNREVIEWED' }
    return {
      ...finding,
      reviewState: 'REVIEWED',
      review: {
        id: entry.id,
        fingerprint: entry.fingerprint,
        disposition: entry.disposition,
        reviewedAt: entry.reviewedAt,
        reviewer: entry.reviewer,
        reviewerIdentityAuthenticated: false,
        humanApprovalClaimed: false,
        rationale: entry.rationale,
        evidence: entry.evidence,
        residualRisk: entry.residualRisk,
        ownerApproval: { required: false, status: 'NOT_REQUIRED' },
      },
    }
  })
}
// This catalog has no authenticated owner-identity trust root; it may record only
// technically reviewed false positives, never self-asserted owner risk acceptance.
const SEMGREP_REVIEW_DISPOSITIONS = new Set(['FALSE_POSITIVE'])

function reviewKey(path, line, ruleId, fingerprint) { return `${path}\0${line}\0${ruleId}\0${fingerprint}` }

function validReviewDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

function validReviewerLabel(value) {
  // This is review provenance, not an authenticated human identity or owner approval.
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 240 && !/[\u0000-\u001f\u007f]/.test(value)
}

function validSemgrepReview(entry) {
  if (!entry || typeof entry !== 'object' || !SEMGREP_REVIEW_DISPOSITIONS.has(entry.disposition)) return false
  if (typeof entry.fingerprint !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(entry.fingerprint)) return false
  for (const key of ['path', 'ruleId', 'reviewedAt', 'sourceToSink', 'exploitability', 'rootCause', 'rationale', 'residualRisk']) {
    if (typeof entry[key] !== 'string' || !entry[key].trim()) return false
  }
  if (!validReviewerLabel(entry.reviewer) || !Number.isInteger(entry.line) || entry.line < 1 || !validReviewDate(entry.reviewedAt)) return false
  if (!Array.isArray(entry.evidence) || entry.evidence.length === 0 || entry.evidence.some((item) => typeof item !== 'string' || !item.trim())) return false
  return entry.disposition === 'FALSE_POSITIVE'
    && entry.residualRisk.toLowerCase() === 'none identified'
    && entry.ownerApproval?.required === false
}

function loadSemgrepReviewCatalog(sourceRoot) {
  const path = join(sourceRoot, SEMGREP_REVIEW_PATH)
  if (!existsSync(path)) return { ok: false, entries: [], sha256: null, reason: 'No source-controlled individual SAST finding review catalog is present.' }
  try {
    const bytes = readFileSync(path)
    const catalog = JSON.parse(bytes.toString('utf8'))
    if (catalog?.schema !== 'ragam-semgrep-finding-reviews/1' || !Array.isArray(catalog.findings)) {
      return { ok: false, entries: [], sha256: sha256(bytes), reason: 'SAST finding review catalog schema is invalid.' }
    }
    const entries = catalog.findings
    const keys = entries.map((entry) => reviewKey(entry?.path, entry?.line, entry?.ruleId, entry?.fingerprint))
    const duplicate = new Set(keys).size !== keys.length
    if (duplicate || entries.some((entry) => !validSemgrepReview(entry))) {
      return { ok: false, entries: [], sha256: sha256(bytes), reason: 'SAST finding review catalog contains a duplicate, malformed, or unapproved disposition.' }
    }
    return { ok: true, entries, sha256: sha256(bytes), reason: null }
  } catch {
    return { ok: false, entries: [], sha256: null, reason: 'SAST finding review catalog could not be parsed; findings remain unreviewed.' }
  }
}

export function applySemgrepReviews(findings, catalog) {
  const byLocation = new Map(catalog.entries.map((entry) => [reviewKey(entry.path, entry.line, entry.ruleId, entry.fingerprint), entry]))
  return findings.map((finding) => {
    const entry = byLocation.get(reviewKey(finding.path, finding.start?.line, finding.check_id, finding.fingerprint))
    if (!catalog.ok || !entry || !validSemgrepReview(entry)) return finding
    const ownerApproval = { required: false, status: 'NOT_REQUIRED' }
    const review = {
      path: entry.path,
      line: entry.line,
      ruleId: entry.ruleId,
      fingerprint: entry.fingerprint,
      disposition: entry.disposition,
      reviewedAt: entry.reviewedAt,
      reviewer: entry.reviewer,
      reviewerIdentityAuthenticated: false,
      humanApprovalClaimed: false,
      sourceToSink: entry.sourceToSink,
      exploitability: entry.exploitability,
      rootCause: entry.rootCause,
      rationale: entry.rationale,
      evidence: entry.evidence,
      residualRisk: entry.residualRisk,
      ownerApproval,
    }
    return { ...finding, reviewState: 'REVIEWED', review }
  })
}

async function runSemgrep({ context, reportsDir, runDir, sourceRoot }) {
  const startedAt = now()
  const record = createScannerRecord({
    name: LOCK.semgrep.name,
    scope: {
      roots: SCAN_ROOTS,
      rulesDirectory: semgrepRuleRoot,
      rulesRepository: LOCK.semgrep.rulesRepository,
      rulesCommit: LOCK.semgrep.rulesCommit,
      rulesLicense: LOCK.semgrep.rulesLicense,
      registryNetworkAccess: false,
      usageMetrics: 'off',
      suppressions: false,
      rulePack: rulesetIdentity(sourceRoot),
    },
  })
  const suppressionReason = semgrepSuppressionReason(sourceRoot)
  if (suppressionReason) return finishRecord(record, { status: 'FAILED', exitCode: 1, reason: suppressionReason, startedAt, scope: record.scope })
  const tool = ensureSemgrep({ runDir })
  if (!tool.ok) return finishRecord(record, { status: 'BLOCKED', reason: tool.reason, startedAt, scope: record.scope })

  const rawDir = join(runDir, 'private-semgrep')
  mkdirSync(rawDir, { recursive: false, mode: 0o700 })
  const rawJson = join(rawDir, 'semgrep.raw.json')
  const rawSarif = join(rawDir, 'semgrep.raw.sarif')
  const command = [
    'scan', '--disable-version-check', '--disable-nosem', '--config', semgrepRuleRoot, '--metrics=off', '--quiet',
    '--json-output', rawJson, '--sarif-output', rawSarif, '--strict', ...SCAN_ROOTS,
  ]
  const result = run(tool.path, command, { cwd: sourceRoot, timeout: 900_000, maxBuffer: 24 * 1024 * 1024 })
  const reports = []
  let findings = []
  let diagnostics = []
  let version = tool.version
  let validJson = false
  let validSarif = false
  try {
    if (!existsSync(rawJson)) throw new Error('missing JSON output')
    const raw = JSON.parse(readFileSync(rawJson, 'utf8'))
    const normalized = normalizeSemgrepJson(raw, { basePath: sourceRoot })
    const reviewCatalog = loadSemgrepReviewCatalog(sourceRoot)
    findings = applySemgrepReviews(normalized.results, reviewCatalog)
    record.scope.findingReviewCatalog = {
      path: SEMGREP_REVIEW_PATH,
      valid: reviewCatalog.ok,
      sha256: reviewCatalog.sha256,
      entryCount: reviewCatalog.entries.length,
      reason: reviewCatalog.reason,
    }
    diagnostics = normalized.errors
    version = normalized.version || tool.version
    const jsonReport = {
      schema: 'ragam-sanitized-semgrep-report/1',
      scanner: { name: LOCK.semgrep.name, version },
      commit: context.commit,
      generatedAt: now(),
      rulePack: record.scope.rulePack,
      scannedPathCount: normalized.paths.scanned.length,
      paths: normalized.paths,
      findings,
      errors: diagnostics,
    }
    const jsonPath = writeJson(join(reportsDir, 'semgrep.json'), jsonReport)
    validJson = validateJsonReport(jsonPath, (value) => value?.scanner?.version === tool.version && Array.isArray(value?.findings) && Array.isArray(value?.errors))
    if (validJson) addReport(reports, jsonPath, 'json', true)

    if (existsSync(rawSarif)) {
      const rawSarifValue = JSON.parse(readFileSync(rawSarif, 'utf8'))
      const sanitizedSarif = sanitizeSarif(rawSarifValue, { toolName: LOCK.semgrep.name, version, findings })
      const sarifPath = writeJson(join(reportsDir, 'semgrep.sarif'), sanitizedSarif)
      validSarif = validateSarif(sarifPath)
      if (validSarif) addReport(reports, sarifPath, 'sarif', true)
    }
  } catch {
    diagnostics.push({ code: null, type: 'report_validation', path: null, ruleId: null, message: 'Semgrep report was missing or invalid; raw scanner output withheld.' })
  } finally {
    rmSync(rawDir, { recursive: true, force: true })
  }
  const reportValid = validJson && validSarif && reports.length === 2
  const scannerErrors = diagnostics.length > 0
  // Semgrep may return 1 for rule findings; this remains a completed execution if
  // both reports validate and there are no parser/internal scanner errors.
  const complete = reportValid && !scannerErrors && (result.exitCode === 0 || result.exitCode === 1)
  const reason = complete ? null : (!reportValid
    ? 'Semgrep did not produce validated JSON and SARIF reports; raw output was withheld.'
    : (scannerErrors ? `${diagnostics.length} Semgrep parser/internal error(s); affected files/rules are reported and the gate cannot pass.` : safeProcessFailure('Semgrep scan', result)))
  return finishRecord(record, {
    version,
    status: complete ? 'COMPLETED' : 'FAILED',
    startedAt,
    exitCode: result.exitCode,
    reason,
    runs: [{ name: 'semgrep scan', command: `semgrep scan --disable-version-check --disable-nosem --config ${semgrepRuleRoot} --metrics=off --json-output --sarif-output --strict <scope>`, executed: true, exitCode: result.exitCode, signal: result.signal, timeout: result.errorCode === 'ETIMEDOUT' }],
    findings,
    reports,
    scope: { ...record.scope, scannedPathCount: validJson ? JSON.parse(readFileSync(join(reportsDir, 'semgrep.json'), 'utf8')).scannedPathCount : null },
  })
}

function materializeWorkingTree(destination, sourceRoot) {
  let copiedFiles = 0
  let skippedSymlinks = 0
  let excludedGeneratedFiles = 0
  let excludedUserDataFiles = 0
  let bytes = 0
  const copy = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
      const classification = excludedWorktreeClass(relativePath)
      if (classification === 'generated-output') { excludedGeneratedFiles += 1; continue }
      if (classification === 'user-data') { excludedUserDataFiles += 1; continue }
      if (classification) { excludedGeneratedFiles += 1; continue }
      const source = join(directory, entry.name)
      const target = join(destination, relativePath)
      if (entry.isDirectory()) {
        mkdirSync(target, { recursive: true, mode: 0o700 })
        copy(source, relativePath)
      } else if (entry.isSymbolicLink()) {
        skippedSymlinks += 1
      } else if (entry.isFile()) {
        mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
        const contents = readFileSync(source)
        writeFileSync(target, contents, { mode: 0o600, flag: 'wx' })
        copiedFiles += 1
        bytes += contents.length
      }
    }
  }
  try { copy(sourceRoot) } catch {
    return { ok: false, copiedFiles, skippedSymlinks, excludedGeneratedFiles, excludedUserDataFiles, bytes, reason: 'The isolated source snapshot could not be materialized for Gitleaks; no working-tree secret scan was run.' }
  }
  return {
    ok: skippedSymlinks === 0,
    copiedFiles,
    skippedSymlinks,
    excludedGeneratedFiles,
    excludedUserDataFiles,
    bytes,
    ...(skippedSymlinks ? { reason: 'One or more symlinks could not be safely included in the Gitleaks filesystem scan.' } : {}),
  }
}

function shallowRepository() {
  const result = run('git', ['rev-parse', '--is-shallow-repository'], { timeout: 10_000, maxBuffer: 1024 * 1024 })
  return result.exitCode !== 0 || result.stdout.trim() === 'true'
}

function historicalUserDataPathInventory() {
  const result = run('git', [
    'log', '--all', '--no-renames', '--format=', '--name-only', '--',
    ':(glob)**/.aetheris-data', ':(glob)**/.aetheris-data/**',
  ], { timeout: 120_000, maxBuffer: 24 * 1024 * 1024 })
  if (result.exitCode !== 0) return { ok: false, pathEntryCount: null }
  const pathEntryCount = result.stdout.split('\n').filter(Boolean).length
  return { ok: true, pathEntryCount }
}

async function runGitleaks({ context, reportsDir, runDir, sourceRoot }) {
  const startedAt = now()
  const record = createScannerRecord({
    name: LOCK.gitleaks.name,
    scope: {
      workingTree: 'tracked, untracked, and ignored source/configuration files; generated outputs and the local .aetheris-data user store are separately classified and excluded; symlinks are not followed and block this scan',
      history: '--log-opts=--all over all local refs; CI checkout fetch-depth is zero',
      defaultRules: true,
      ignoreFile: 'explicit empty Gitleaks ignore file and default community rules; repository ignore files are not applied as scanner policy; inline allow-comments are disabled',
      allowComments: 'ignored with --ignore-gitleaks-allow',
      redaction: '100 percent; raw report is private temporary data and is not uploaded',
    },
  })
  const tool = ensureGitleaks({ runDir })
  if (!tool.ok) return finishRecord(record, { status: 'BLOCKED', reason: tool.reason, startedAt, scope: record.scope })

  const shallow = shallowRepository()
  const historyUserData = historicalUserDataPathInventory()
  const historyUserDataBlocked = !historyUserData.ok || historyUserData.pathEntryCount > 0
  const historyUserDataReason = !historyUserData.ok
    ? 'Git could not enumerate historical paths to verify that user-data blobs remain outside the secret scan.'
    : (historyUserData.pathEntryCount > 0
      ? 'Git history contains .aetheris-data user-data paths; Gitleaks history scanning was refused to keep those contents outside the scanner.'
      : null)
  const reports = []
  const findings = []
  const runs = []
  const tempRoot = join(runDir, 'private-gitleaks')
  mkdirSync(tempRoot, { recursive: false, mode: 0o700 })
  try {
    const sourceTree = join(tempRoot, 'working-tree')
    const rawDir = join(tempRoot, 'raw')
    const ignoreDir = join(tempRoot, 'empty-ignore')
    const configPath = join(tempRoot, 'gitleaks-defaults.toml')
    const historyRepo = join(tempRoot, 'history.git')
    mkdirSync(sourceTree, { recursive: true, mode: 0o700 })
    mkdirSync(rawDir, { recursive: true, mode: 0o700 })
    mkdirSync(ignoreDir, { recursive: true, mode: 0o700 })
    const ignoreFile = join(ignoreDir, '.gitleaksignore')
    writeFileSync(ignoreFile, '', { mode: 0o600 })
    writeFileSync(configPath, '[extend]\nuseDefault = true\n', { mode: 0o600 })
    const materialized = materializeWorkingTree(sourceTree, sourceRoot)
    if (!materialized.ok) {
      return finishRecord(record, { version: tool.version, status: 'FAILED', startedAt, reason: materialized.reason })
    }

    const common = [
      '--no-banner', '--redact=100', '--ignore-gitleaks-allow',
      `--gitleaks-ignore-path=${ignoreFile}`, `--config=${configPath}`, '--report-format=json',
    ]
    let historyPrepared = false
    let historyBlockReason = null
    runs.push({
      name: 'history-user-data-path-inventory',
      command: 'git log --all --no-renames --format= --name-only -- <.aetheris-data pathspecs>',
      executed: true,
      exitCode: historyUserData.ok ? 0 : 1,
      pathEntryCount: historyUserData.pathEntryCount,
    })
    const scans = [
      { name: 'working-tree', args: ['dir', ...common, `--report-path=${join(rawDir, 'working.raw.json')}`, sourceTree], raw: join(rawDir, 'working.raw.json'), output: 'gitleaks-working-tree.json', base: sourceTree, required: true },
      { name: 'git-history', args: ['git', ...common, '--log-opts=--all', `--report-path=${join(rawDir, 'history.raw.json')}`, historyRepo], raw: join(rawDir, 'history.raw.json'), output: 'gitleaks-history.json', base: historyRepo, required: !shallow },
    ]
    if (shallow) runs.push({ name: 'git-history', executed: false, exitCode: null, reason: 'Git repository is shallow; full history is not available, so the history scan was not executed.' })
    else if (historyUserDataBlocked) {
      historyBlockReason = historyUserDataReason
      runs.push({ name: 'git-history', executed: false, exitCode: null, reason: historyBlockReason })
    } else {
      const mirror = run('git', ['clone', '--mirror', '--no-hardlinks', ROOT, historyRepo], { timeout: 600_000, maxBuffer: 8 * 1024 * 1024 })
      historyPrepared = mirror.exitCode === 0
      runs.push({ name: 'history-mirror-preparation', executed: true, exitCode: mirror.exitCode, refs: historyPrepared ? 'all local refs copied offline' : undefined })
      if (!historyPrepared) runs.push({ name: 'git-history', executed: false, exitCode: null, reason: 'Could not create an isolated offline mirror of all local refs; history scan was not executed.' })
    }
    let allReportsValid = true
    for (const item of scans) {
      if (!item.required || (item.name === 'git-history' && !historyPrepared)) continue
      const result = run(tool.path, item.args, { timeout: 900_000, maxBuffer: 12 * 1024 * 1024 })
      const valid = existsSync(item.raw) && validateJsonReport(item.raw, (value) => Array.isArray(value) || Array.isArray(value?.findings))
      if (!valid || (result.exitCode !== 0 && result.exitCode !== 1)) {
        allReportsValid = false
        runs.push({ name: item.name, executed: true, exitCode: result.exitCode, signal: result.signal, reason: valid ? safeProcessFailure(`Gitleaks ${item.name} scan`, result) : 'Gitleaks did not produce a valid JSON report; raw output was withheld.' })
        continue
      }
      const raw = JSON.parse(readFileSync(item.raw, 'utf8'))
      const normalized = normalizeGitleaksJson(raw, { basePath: item.base })
      findings.push(...normalized.map((finding) => ({ ...finding, scan: item.name })))
      const jsonPath = writeJson(join(reportsDir, item.output), normalized)
      const jsonValid = validateJsonReport(jsonPath, (value) => Array.isArray(value) && value.every((finding) => !Object.hasOwn(finding, 'Secret') && !Object.hasOwn(finding, 'Match')))
      if (jsonValid) addReport(reports, jsonPath, 'json', true)
      else allReportsValid = false
      runs.push({ name: item.name, executed: true, exitCode: result.exitCode, signal: result.signal, findingCount: normalized.length, report: relativeToOutput(jsonPath) })
    }
    const requiredCount = historyPrepared ? 2 : 1
    const completedCount = runs.filter((item) => item.executed && (item.exitCode === 0 || item.exitCode === 1) && item.report).length
    const complete = historyPrepared && allReportsValid && completedCount === requiredCount && reports.length === requiredCount
    const reason = complete ? null : (shallow
      ? 'Working-tree scan ran, but Git-history scanning is blocked because the clone is shallow; fetch full history and rerun.'
      : (historyBlockReason || (!historyPrepared ? 'The temporary offline Git-history mirror could not be created; full history is unavailable for this run.' : 'One or both Gitleaks scans failed or lacked a validated report; no all-scope secret gate may pass.')))
    const reviewCatalog = loadGitleaksReviewCatalog(sourceRoot)
    const reviewedFindings = applyGitleaksReviews(findings, reviewCatalog)
    return finishRecord(record, {
      version: tool.version,
      status: complete ? 'COMPLETED' : (shallow || historyBlockReason ? 'BLOCKED' : 'FAILED'),
      startedAt,
      exitCode: runs.filter((item) => item.executed).some((item) => item.exitCode !== 0) ? 1 : 0,
      reason,
      runs,
      findings: reviewedFindings,
      reports,
      scope: { ...record.scope, reviewCatalog: { path: GITLEAKS_REVIEW_PATH, sha256: reviewCatalog.sha256, valid: reviewCatalog.ok, reviewedCount: reviewedFindings.filter((finding) => finding.reviewState === 'REVIEWED').length, unreviewedCount: reviewedFindings.filter((finding) => finding.reviewState !== 'REVIEWED').length, reason: reviewCatalog.reason }, workingTreeFiles: materialized.copiedFiles, skippedSymlinks: materialized.skippedSymlinks, excludedGeneratedFiles: materialized.excludedGeneratedFiles, excludedUserDataFiles: context.excludedUserDataFiles ?? 0, ignoredWorktreeFiles: context.ignoredWorktreeFiles ?? 0, workingTreeBytes: materialized.bytes, historyUserDataPathEntryCount: historyUserData.pathEntryCount, historyUserDataContentsRead: false, historyComplete: historyPrepared },
    })
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

function runDockerAvailable() {
  const docker = findExecutable('docker')
  if (!docker) {
    const podman = findExecutable('podman')
    return { ok: false, binary: null, reason: podman
      ? 'Podman is installed, but this qualification profile requires Docker Compose v2 for the pinned isolated ZAP stack; no DAST scan was run.'
      : 'Neither Docker nor Podman is installed; the isolated Compose environment and OWASP ZAP scan were not executed.' }
  }
  if (process.platform !== 'linux' || process.arch !== 'x64') return { ok: false, binary: docker, reason: 'The isolated security stack is qualified only on a local linux/amd64 Docker engine; no DAST stack or image scan was executed.' }
  const compose = run(docker, ['compose', 'version'], { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 })
  if (compose.exitCode !== 0) return { ok: false, binary: docker, reason: 'Docker CLI exists but Docker Compose v2 is unavailable; the isolated DAST stack was not executed.' }
  const selectedContext = run(docker, ['context', 'show'], { timeout: 15_000, maxBuffer: 1024 * 1024 })
  if (selectedContext.exitCode !== 0 || !selectedContext.stdout.trim()) return { ok: false, binary: docker, reason: 'Docker CLI could not identify its selected context; no DAST stack or image scan was executed.' }
  const endpoint = run(docker, ['context', 'inspect', selectedContext.stdout.trim(), '--format', '{{.Endpoints.docker.Host}}'], { timeout: 15_000, maxBuffer: 1024 * 1024 })
  if (endpoint.exitCode !== 0 || !/^unix:\/\/\//.test(endpoint.stdout.trim())) return { ok: false, binary: docker, reason: 'Selected Docker context does not resolve to a local Unix socket; remote Docker engines are refused and no DAST stack or image scan was executed.' }
  const daemon = run(docker, ['info', '--format', '{{.ServerVersion}}'], { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 })
  if (daemon.exitCode !== 0) return { ok: false, binary: docker, reason: `Local Docker daemon is unavailable (${daemon.errorCode ?? `exit ${daemon.exitCode}`}); no DAST stack or image scan was executed.` }
  return { ok: true, binary: docker, composeVersion: compose.stdout.trim(), localEngine: true, daemonVersion: daemon.stdout.trim() }
}

function composeServiceSection(compose, service) {
  const lines = compose.split(/\r?\n/)
  const start = lines.findIndex((line) => line === `  ${service}:`)
  if (start < 0) return null
  const end = lines.findIndex((line, index) => index > start
    && (/^  [A-Za-z0-9_.-]+:\s*$/.test(line) || /^[A-Za-z0-9_.-]+:\s*$/.test(line)))
  return lines.slice(start, end < 0 ? lines.length : end).join('\n')
}

function webContainerHardeningErrors(sourceRoot) {
  const dockerfile = readFileSync(join(sourceRoot, 'Dockerfile.web'), 'utf8')
  const config = readFileSync(join(sourceRoot, 'deploy/Web.nginx.conf'), 'utf8')
  const errors = []
  if (!dockerfile.includes('FROM node:22.23.5-alpine3.24 AS build')) errors.push('Web build stage must retain the pinned Node 22.23.5 Alpine 3.24 build runtime')
  if (!dockerfile.includes('RUN apk upgrade --no-cache')) errors.push('Web runtime must upgrade the locked Alpine package set during image construction')
  if (!dockerfile.includes('FROM nginx:1.31.10-alpine')) errors.push('Web runtime must retain the pinned official Nginx 1.31.10 Alpine image')
  if (!/^[ \t]*USER[ \t]+101:101[ \t]*$/m.test(dockerfile)) errors.push('Web image must run as non-root UID/GID 101:101')
  if (!config.includes('pid /tmp/nginx.pid;') || !config.includes('listen 8080;')
    || !config.includes('root /usr/share/nginx/html;') || !config.includes('try_files $uri $uri/ /index.html;')
    || !config.includes('return 200 "ok";') || /listen\s+(?:80|443)(?:\s|;)/.test(config)
    || /autoindex\s+on/.test(config)) {
    errors.push('Static Nginx config must use the non-privileged port, /tmp pid, SPA fallback, fixed health response and no directory listing')
  }
  for (const path of ['deploy/Web.nginx.conf', 'security/dast/nginx.conf']) {
    const headers = readFileSync(join(sourceRoot, path), 'utf8')
    for (const required of [
      'add_header X-Frame-Options "DENY" always;',
      'add_header X-Content-Type-Options "nosniff" always;',
      "default-src 'none'; script-src 'self';",
      "connect-src 'self';", "frame-ancestors 'none';", "object-src 'none'",
    ]) {
      if (!headers.includes(required)) errors.push(`${path} must retain the production browser security headers`)
    }
    if (/script-src[^;]*(?:unsafe-inline|unsafe-eval|https?:|\*)/.test(headers)) errors.push(`${path} must not allow arbitrary or inline script execution`)
  }
  const mounts = ['/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777']
  for (const composePath of ['compose.yaml', 'security/dast/compose.yaml']) {
    const compose = readFileSync(join(sourceRoot, composePath), 'utf8')
    const web = composeServiceSection(compose, 'web') ?? ''
    if (!/^[ \t]*read_only:[ \t]*true[ \t]*$/m.test(web)) errors.push(`${composePath} Web root filesystem must be read-only`)
    if (!/^[ \t]*security_opt:[ \t]*\r?\n[ \t]*-[ \t]*no-new-privileges:true[ \t]*$/m.test(web)) errors.push(`${composePath} Web must enable no-new-privileges`)
    if (!/^[ \t]*cap_drop:[ \t]*\r?\n[ \t]*-[ \t]*ALL[ \t]*$/m.test(web)) errors.push(`${composePath} Web must drop all Linux capabilities`)
    for (const mount of mounts) {
      if (!web.split(/\r?\n/).some((line) => line.trim() === `- ${mount}`)) {
        errors.push(`${composePath} Web is missing its restricted ephemeral ${mount.split(':', 1)[0]} mount`)
      }
    }
  }
  return errors
}

function coreContainerHardeningErrors(sourceRoot) {
  const dockerfile = readFileSync(join(sourceRoot, 'Dockerfile.core'), 'utf8')
  const errors = []
  if (!dockerfile.includes('FROM node:22.23.5-alpine3.24')) errors.push('Core image must retain the pinned Node 22.23.5 Alpine 3.24 runtime')
  if (!dockerfile.includes('RUN apk upgrade --no-cache')) errors.push('Core runtime must upgrade the locked Alpine package set during image construction')
  if (!dockerfile.includes('rm -f /usr/local/bin/npm /usr/local/bin/npx')
    || !dockerfile.includes('rm -rf /usr/local/lib/node_modules/npm')) {
    errors.push('Core runtime must remove the unused bundled npm dependency tree')
  }
  if (!dockerfile.includes('USER node')) errors.push('Core image must run as the non-root node user')
  if (!dockerfile.includes('AETHERIS_ONLINE_DATA_DIR=/var/lib/ragam/online')) errors.push('Core data directory must remain under /var/lib/ragam/online')
  const profiles = [
    {
      path: 'compose.yaml',
      dataMount: 'ragam-data:/var/lib/ragam',
      tmpfs: '/tmp:size=32m,noexec,nosuid',
    },
    {
      path: 'security/dast/compose.yaml',
      dataMount: '/var/lib/ragam:rw,noexec,nosuid,nodev,size=64m,mode=0700,uid=1000,gid=1000',
      tmpfs: '/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777',
    },
  ]
  for (const profile of profiles) {
    const compose = readFileSync(join(sourceRoot, profile.path), 'utf8')
    const core = composeServiceSection(compose, 'core') ?? ''
    const coreLines = core.split('\n').map((line) => line.trim())
    const securityOptIndex = coreLines.indexOf('security_opt:')
    const capDropIndex = coreLines.indexOf('cap_drop:')
    if (!coreLines.includes('read_only: true')) errors.push(`${profile.path} Core root filesystem must be read-only`)
    if (securityOptIndex < 0 || coreLines[securityOptIndex + 1] !== '- no-new-privileges:true') errors.push(`${profile.path} Core must enable no-new-privileges`)
    if (capDropIndex < 0 || coreLines[capDropIndex + 1] !== '- ALL') errors.push(`${profile.path} Core must drop all Linux capabilities`)
    if (!core.includes(profile.dataMount)) errors.push(`${profile.path} Core must preserve its expected persistent/ephemeral data mount`)
    if (!core.includes(profile.tmpfs)) errors.push(`${profile.path} Core must retain its restricted temporary filesystem`)
    if (!core.includes('127.0.0.1:8790/api/health')) errors.push(`${profile.path} Core must retain its loopback healthcheck`)
  }
  return errors
}

export function assertDastConfig(sourceRoot) {
  const compose = readFileSync(join(sourceRoot, 'security/dast/compose.yaml'), 'utf8')
  const zap = composeServiceSection(compose, 'zap') ?? ''
  const proxy = readFileSync(join(sourceRoot, 'security/dast/nginx.conf'), 'utf8')
  const api = readFileSync(join(sourceRoot, 'security/dast/openapi.yaml'), 'utf8')
  const errors = [...webContainerHardeningErrors(sourceRoot), ...coreContainerHardeningErrors(sourceRoot)]
  if (!/^\s+internal:\s+true\s*$/m.test(compose)) errors.push('isolated Docker network must be internal')
  if (/^\s+ports\s*:/m.test(compose)) errors.push('DAST services must not publish host ports')
  if (!compose.includes(LOCK.zap.image)) errors.push('ZAP image must match the pinned version and digest in scanner-versions.json')
  if (!/^[ \t]*working_dir:[ \t]*\/tmp\/zap-home[ \t]*$/m.test(zap)) errors.push('ZAP packaged scan scripts require a writable private working directory for zap.out')
  if (!/^[ \t]*platform:[ \t]*\$\{RAGAM_DAST_PLATFORM:\?set by the security runner\}[ \t]*$/m.test(zap)) errors.push('ZAP platform must be set only from the scanner lock by the security runner')
  if (!/tmpfs:[\s\S]*?\/var\/lib\/ragam/m.test(compose)) errors.push('test data must use fresh ephemeral tmpfs storage')
  if (!proxy.includes('proxy_pass http://127.0.0.1:8790;') || !proxy.includes('proxy_set_header Host localhost:8080;') || !proxy.includes('location ^~ /api/')) errors.push('Nginx must proxy only the isolated API path to Core and preserve the expected local Host')
  if (!/aliases:\s*\n\s+- edge/.test(compose)) errors.push('The only DAST target alias must resolve to the isolated Web service')
  if (!api.includes('url: http://edge:8080')) errors.push('OpenAPI server must target only the isolated edge alias')
  for (const url of [...api.matchAll(/https?:\/\/[^\s"']+/g)].map((match) => match[0])) {
    if (url !== 'http://edge:8080') errors.push('OpenAPI scope contains a non-local server URL')
  }
  if (errors.length) throw new Error(errors.join('; '))
}

function parseProbeOutput(stdout) {
  const marker = 'RAGAM_DAST_PROBE_JSON='
  const line = stdout.split(/\r?\n/).find((item) => item.startsWith(marker))
  if (!line) return null
  try { return JSON.parse(line.slice(marker.length)) } catch { return null }
}

function normalizeProbeReport(raw) {
  if (raw?.schema !== 'ragam-dast-authz-probes/1' || raw?.target !== 'http://edge:8080' || !Array.isArray(raw.probes)) return null
  const seen = new Set()
  const probes = []
  let malformed = false
  for (const item of raw.probes) {
    if (!EXPECTED_PROBE_IDS.includes(item?.id) || seen.has(item.id)) { malformed = true; continue }
    const expected = EXPECTED_PROBES[item.id]
    if (!expected || item.method !== expected.method || item.path !== expected.path
      || item.expectedStatus !== expected.expectedStatus
      || !Number.isInteger(item.actualStatus) || item.actualStatus < 100 || item.actualStatus > 599) {
      malformed = true
      continue
    }
    const expectedAuthenticated = expected.expectedAuthenticated
    const actualAuthenticated = typeof item.actualAuthenticated === 'boolean' ? item.actualAuthenticated : undefined
    const expectedRole = expected.expectedRole
    const actualRole = ['owner', 'member'].includes(item.actualRole) ? item.actualRole : null
    if ((expectedAuthenticated !== undefined && item.expectedAuthenticated !== expectedAuthenticated)
      || (expectedAuthenticated !== undefined && actualAuthenticated === undefined)
      || (expectedRole !== undefined && item.expectedRole !== expectedRole)) malformed = true
    const passed = item.passed === true
      && item.expectedStatus === item.actualStatus
      && (expectedAuthenticated === undefined || expectedAuthenticated === actualAuthenticated)
      && (expectedRole === undefined || expectedRole === actualRole)
    const errorCode = typeof item.actualErrorCode === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(item.actualErrorCode) ? item.actualErrorCode : null
    probes.push({
      id: item.id,
      method: item.method,
      path: item.path,
      expectedStatus: item.expectedStatus,
      actualStatus: item.actualStatus,
      actualErrorCode: errorCode,
      ...(expectedAuthenticated === undefined ? {} : { expectedAuthenticated, actualAuthenticated: actualAuthenticated ?? null }),
      ...(expectedRole === undefined ? {} : { expectedRole, actualRole }),
      passed,
    })
    seen.add(item.id)
  }
  const generatedAt = typeof raw.generatedAt === 'string' && !Number.isNaN(Date.parse(raw.generatedAt)) ? new Date(raw.generatedAt).toISOString() : null
  const coverageComplete = !malformed && generatedAt !== null && probes.length === EXPECTED_PROBE_IDS.length
    && EXPECTED_PROBE_IDS.every((id) => seen.has(id))
  return {
    schema: 'ragam-dast-authz-probes/1',
    target: 'http://edge:8080',
    generatedAt,
    accounts: 'synthetic in-memory credentials; values and session cookies are not recorded',
    expectedProbeCount: EXPECTED_PROBE_IDS.length,
    observedProbeCount: probes.length,
    coverageComplete,
    probes,
  }
}

function validateNativeZAPHtml(path) {
  try {
    const stats = statSync(path)
    if (stats.size < 64 || stats.size > 64 * 1024 * 1024) return false
    const text = readFileSync(path, 'utf8')
    return /<html[\s>]/i.test(text) && /<\/html>/i.test(text) && /ZAP/i.test(text)
  } catch { return false }
}

export function zapTargetHealthPassed(result) {
  if (result?.exitCode !== 0 || result?.errorCode != null || result?.signal != null) return false
  const markers = String(result?.stdout ?? '').split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^RAGAM_DAST_HTTP_STATUS=\d{3}$/.test(line))
  return markers.length === 1 && markers[0] === 'RAGAM_DAST_HTTP_STATUS=200'
}
export function zapTargetIp(result) {
  if (!zapTargetHealthPassed(result)) return null
  const matches = String(result?.stdout ?? '').split(/\r?\n/)
    .map((line) => line.trim())
    .map((line) => /^RAGAM_DAST_TARGET_IP=([0-9.]+)$/.exec(line))
    .filter(Boolean)
  if (matches.length !== 1) return null
  return isIP(matches[0][1]) === 4 ? matches[0][1] : null
}

export function zapDnsHosts(result, zapLog = '') {
  const detail = [result?.stderr ?? '', result?.stdout ?? '', zapLog].join('\n').toLowerCase()
  const patterns = [
    /unknownhostexception[:\s]+([a-z0-9.-]+)/g,
    /unknown host[:\s]+([a-z0-9.-]+)/g,
    /failed to resolve[:\s]+([a-z0-9.-]+)/g,
    /could not resolve[:\s]+([a-z0-9.-]+)/g,
    /name or service not known[:\s]+([a-z0-9.-]+)/g,
    /getaddrinfo enotfound[:\s]+([a-z0-9.-]+)/g,
  ]
  const found = new Set()
  for (const pattern of patterns) {
    for (const match of detail.matchAll(pattern)) {
      const host = String(match[1] ?? '').replace(/\.$/, '')
      if (host.length <= 253 && /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host)
          && !host.includes('..')) found.add(host)
      if (found.size >= 5) return [...found]
    }
  }
  return [...found]
}

export function zapExceptionFacts(result) {
  const detail = `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`
  const classes = new Set(['AttributeError', 'Exception', 'ImportError', 'IndexError', 'KeyError', 'ModuleNotFoundError', 'OSError', 'PermissionError', 'RuntimeError', 'TypeError', 'ValueError', 'NoUrlsException', 'ScanNotStartedException'])
  const stages = new Set(['get_script_engine', 'main', '<lambda>', '<listcomp>'])
  return [...new Set([...detail.matchAll(/^RAGAM_ZAP_EXCEPTION=([A-Za-z]+):([a-z_<>]+):([0-9]{1,5})$/gm)]
    .filter(match => classes.has(match[1]) && stages.has(match[2]))
    .map(match => `${match[1]}:${match[2]}:${match[3]}`))].slice(-5)
}

export function classifyZapFailure(result, zapLog = '') {
  const detail = [result?.stderr ?? '', result?.stdout ?? '', zapLog].join('\n').toLowerCase()
  if (/permission denied|read-only file system|operation not permitted|access denied/.test(detail)) return 'filesystem_permission'
  if (/address already in use|failed to bind|cannot bind|unable to bind/.test(detail)) return 'runtime_bind_failure'
  if (/unknown option|unrecognized arguments|usage:/.test(detail)) return 'command_line_rejected'
  if (/127\.0\.0\.1:8090|localhost:8090|connection to zap.*refused|zap.*proxy.*connection|unable to connect to zap/.test(detail)) return 'zap_daemon_connectivity'
  if (/unknownhostexception|unknown host|name or service not known|temporary failure in name resolution/.test(detail)) return 'dns_resolution'
  if (/connection refused/.test(detail)) return 'connection_refused'
  if (/connection reset|unable to connect|could not connect|connect timed out|no route to host|network is unreachable/.test(detail)) return 'network_connectivity'
  if (/no space left|out of memory|cannot allocate memory|killed process/.test(detail)) return 'resource_exhaustion'
  if (/modulenotfounderror|importerror|traceback/.test(detail)) return 'python_runtime'
  if (/could not create the java virtual machine|java\.lang\.|error occurred during initialization of vm|unsupportedclassversionerror/.test(detail)) return 'java_runtime'
  if (/no such file or directory|command not found|not found/.test(detail)) return 'scanner_command_unavailable'
  if (result?.errorCode === 'ENOENT') return 'scanner_command_unavailable'
  if (result?.errorCode === 'ETIMEDOUT') return 'scanner_timeout'
  if (result?.signal) return 'scanner_terminated'
  return 'unclassified_nonzero_exit'
}

export function zapVersionProbeOutcome(result, observedVersion, expectedVersion) {
  const processStarted = result?.errorCode == null && result?.signal == null
  const supportedExit = result?.exitCode === 0 || result?.exitCode === 1
  const versionMatches = observedVersion === expectedVersion
  return {
    complete: processStarted && supportedExit && versionMatches,
    acceptedNonzeroExit: processStarted && result?.exitCode === 1 && versionMatches,
  }
}

async function runZAP({ docker, composeArgs, env, reportsDir, rawReportsDir, zapHomeDir, timeout = 1_500_000 }) {
  mkdirSync(rawReportsDir, { recursive: true, mode: 0o700 })
  mkdirSync(zapHomeDir, { recursive: true, mode: 0o700 })
  try {
    const versionResult = run(docker, [...composeArgs, 'run', '--rm', '--no-deps', 'zap', 'zap.sh', '-cmd', '-silent', '-version'], { env, timeout: 120_000, maxBuffer: 2 * 1024 * 1024 })
    const versionOutput = `${versionResult.stdout}\n${versionResult.stderr}`
    const match = versionOutput.match(/\b(2\.\d+\.\d+)\b/)
    const version = match?.[1] ?? null
    const versionProbe = zapVersionProbeOutcome(versionResult, version, LOCK.zap.version)
    if (!versionProbe.complete) {
      return {
        ok: false,
        version,
        versionProbeExitCode: versionResult.exitCode,
        versionProbeErrorCode: versionResult.errorCode,
        versionProbeSignal: versionResult.signal,
        reason: version ? `ZAP container reports version ${version}, expected ${LOCK.zap.version}, or its version process failed; scan refused.` : safeProcessFailure('ZAP version check', versionResult),
        runs: [],
        findings: [],
        reports: [],
      }
    }

    const targetProbeCode = "import urllib.request,socket; r=urllib.request.urlopen('http://edge:8080/healthz', timeout=8); print('RAGAM_DAST_HTTP_STATUS=' + str(r.status), flush=True); print('RAGAM_DAST_TARGET_IP=' + socket.gethostbyname('edge'), flush=True); r.close()"
    const targetProbe = run(docker, [...composeArgs, 'run', '--rm', '--no-deps', 'zap', 'python3', '-c', targetProbeCode], {
      env, timeout: 20_000, maxBuffer: 2 * 1024 * 1024,
    })
    const targetIp = zapTargetIp(targetProbe)
    const targetProbePassed = targetIp !== null
    const targetProbeRecord = {
      name: 'zap-container-target-health',
      executed: true,
      exitCode: targetProbe.exitCode,
      httpStatus: targetProbePassed ? 200 : null,
      targetIp,
      failureClass: targetProbePassed ? null : classifyZapFailure(targetProbe),
      reason: targetProbePassed ? 'The exact ZAP container can reach the isolated target health endpoint.' : 'The exact ZAP container could not verify the isolated target health endpoint; raw process output was withheld.',
    }
    if (!targetProbePassed) {
      return {
        ok: false, version, versionProbeExitCode: versionResult.exitCode,
        versionProbeAcceptedNonzeroExit: versionProbe.acceptedNonzeroExit,
        reason: 'The exact ZAP container could not reach the isolated target health endpoint; active scans were not started.',
        runs: [targetProbeRecord], findings: [], reports: [],
      }
    }

    const common = [...composeArgs, 'run', '--rm', '--no-deps', 'zap']
    // The scanner has no internet egress by design. Disable unsolicited ZAP
    // telemetry/update traffic rather than opening the isolated network for it.
    const silentZap = '-silent -config callhome.tel.enabled=false -config autoupdate.checkOnStart=false'
    const specs = [
      {
        name: 'web-full-active',
        stem: 'zap-web',
        args: ['zap-full-scan.py', '-I', '-t', `http://${targetIp}:8080`, '-m', '5', '-T', '20', '-z', silentZap, '-r', '/zap/wrk/out/zap-web.html', '-J', '/zap/wrk/out/zap-web.json'],
        timeout: 1_500_000,
      },
      {
        name: 'api-active',
        stem: 'zap-api',
        args: ['python3', '/zap/wrk/zap-api-runner.py', '-I', '-t', `http://${targetIp}:8080/openapi.yaml`, '-f', 'openapi', '-O', `${targetIp}:8080`, '-T', '20', '-z', `${silentZap} -config replacer.full_list(0).description=Ragam-local-mutation-marker -config replacer.full_list(0).enabled=true -config replacer.full_list(0).matchtype=REQ_HEADER -config replacer.full_list(0).matchstr=x-aetheris-request -config replacer.full_list(0).replacement=1`, '-r', '/zap/wrk/out/zap-api.html', '-J', '/zap/wrk/out/zap-api.json'],
        timeout: 1_500_000,
      },
    ]
    const runs = [targetProbeRecord]
    const findings = []
    const reports = []
    let complete = true
    for (const spec of specs) {
      const startedAt = now()
      const rawJson = join(rawReportsDir, `${spec.stem}.json`)
      const rawHtml = join(rawReportsDir, `${spec.stem}.html`)
      const jsonPath = join(reportsDir, `${spec.stem}.json`)
      const htmlPath = join(reportsDir, `${spec.stem}.html`)
      const zapLogPath = join(zapHomeDir, '.ZAP', 'zap.log')
      // Do not mistake a prior version probe/scan's telemetry error for the
      // current process failure. Raw logs are never included in evidence.
      try { if (existsSync(zapLogPath)) writeFileSync(zapLogPath, '', { mode: 0o600 }) } catch {}
      const result = run(docker, [...common, ...spec.args], { env, timeout: spec.timeout ?? timeout, maxBuffer: 32 * 1024 * 1024 })
      let zapLog = ''
      try { if (existsSync(zapLogPath)) zapLog = readFileSync(zapLogPath, 'utf8').slice(-512 * 1024) } catch {}
      const nativeReportsExist = existsSync(rawJson) && existsSync(rawHtml)
      const nativeHtmlValid = nativeReportsExist && validateNativeZAPHtml(rawHtml)
      if (!nativeReportsExist || !nativeHtmlValid) {
        complete = false
        runs.push({ name: spec.name, executed: true, startedAt, exitCode: result.exitCode, signal: result.signal, timeout: result.errorCode === 'ETIMEDOUT', failureClass: classifyZapFailure(result, zapLog), dnsHosts: zapDnsHosts(result, zapLog), exceptionFacts: zapExceptionFacts(result), zapLogAvailable: Boolean(zapLog), nativeJsonProduced: existsSync(rawJson), nativeHtmlProduced: existsSync(rawHtml), nativeHtmlValidated: nativeHtmlValid, reason: 'ZAP did not produce both a valid native JSON and HTML report; raw scanner output was withheld.' })
        continue
      }
      let normalized
      try { normalized = normalizeZapJson(JSON.parse(readFileSync(rawJson, 'utf8'))) } catch {
        complete = false
        runs.push({ name: spec.name, executed: true, startedAt, exitCode: result.exitCode, reason: 'ZAP JSON report was invalid; raw scanner output was withheld.' })
        continue
      }
      const generatedAt = now()
      const items = zapFindings(normalized).map((finding) => ({ ...finding, scan: spec.name }))
      writeJson(jsonPath, { schema: 'ragam-sanitized-zap-report/1', scanner: { name: LOCK.zap.name, version }, generatedAt, ...normalized })
      const safeHtml = sanitizeZapHtml(renderZapHtml({ findings: items, version, generatedAt }))
      writeFileSync(htmlPath, safeHtml, { encoding: 'utf8', mode: 0o600 })
      chmodSync(jsonPath, 0o600)
      chmodSync(htmlPath, 0o600)
      const validJson = validateJsonReport(jsonPath, (value) => value?.schema === 'ragam-sanitized-zap-report/1' && value?.scanner?.version === version && Array.isArray(value?.site))
      const validHtml = validateHtml(htmlPath, 'ZAP')
      if (validJson) addReport(reports, jsonPath, 'json', true)
      if (validHtml) addReport(reports, htmlPath, 'html', true)
      const outcome = zapActiveScanOutcome(result.exitCode, validJson && validHtml)
      if (!outcome.complete) complete = false
      findings.push(...items)
      runs.push({
        name: spec.name,
        executed: true,
        startedAt,
        completedAt: now(),
        exitCode: result.exitCode,
        signal: result.signal,
        timeout: result.errorCode === 'ETIMEDOUT',
        findingCount: items.length,
        activeScan: true,
        scanStatus: outcome.complete ? 'COMPLETED' : 'FAILED',
        ...(outcome.reason ? { reason: outcome.reason } : {}),
        nativeHtmlValidated: true,
        htmlProjection: 'generated from sanitized native JSON; native HTML was discarded without upload',
        reports: [relativeToOutput(jsonPath), relativeToOutput(htmlPath)],
      })
    }
    return {
      ok: complete && reports.length === specs.length * 2,
      version,
      versionProbeExitCode: versionResult.exitCode,
      versionProbeAcceptedNonzeroExit: versionProbe.acceptedNonzeroExit,
      reason: complete ? null : 'One or more ZAP active scan commands returned a nonzero exit, timed out, or lacked valid native JSON/HTML and sanitized reports; sanitized outputs and findings are retained, and DAST cannot pass.',
      runs,
      findings,
      reports,
    }
  } finally {
    // The container writes scanner-native reports into this private directory.
    // It is never part of artifact upload and is removed on success or failure.
    rmSync(rawReportsDir, { recursive: true, force: true })
  }
}

async function runDAST({ context, reportsDir, runDir, project, imageTag, sourceRoot }) {
  const startedAt = now()
  const record = createScannerRecord({
    name: LOCK.zap.name,
    scope: {
      target: 'http://edge:8080',
      targetMode: 'fixed isolated Docker service alias; no target override is accepted',
      image: LOCK.zap.image,
      platform: LOCK.platform,
      network: 'security/dast/compose.yaml isolated internal network (no host ports and no external egress)',
      testData: 'fresh tmpfs only; synthetic owner/member accounts and no provider credentials or external destinations',
      web: 'ZAP full scan with passive spider/alerting and controlled active scan; 5-minute spider cap',
      api: 'ZAP OpenAPI active scan of security/dast/openapi.yaml; only local edge server; request marker constrained to the validation-only API operation',
      authz: 'synthetic unauthenticated/owner/member requests verify authentication and owner-only authorization boundaries; ZAP itself is unauthenticated',
      destructiveOperations: 'only against fresh ephemeral test state; no real user data',
      imageDigestVerification: 'runtime Docker Buildx inspection must match the official GHCR tag index digest and verify its locked platform descriptor before any image pull or scan',
    },
  })
  const configErrors = []
  try { assertDastConfig(sourceRoot) } catch (error) { configErrors.push(error.message) }
  if (configErrors.length) return finishRecord(record, { status: 'FAILED', reason: `DAST isolation configuration refused: ${configErrors.join('; ')}.`, startedAt })
  const docker = runDockerAvailable()
  if (!docker.ok) return finishRecord(record, { status: 'BLOCKED', reason: docker.reason, startedAt, scope: { ...record.scope, imageDigestVerification: { status: 'NOT VERIFIED', expectedPlatform: LOCK.platform, reason: 'Docker/Compose is unavailable; official GHCR tag digest and platform-manifest verification were not performed.' } } })

  const digest = verifyZapRegistryDigest(docker.binary)
  const digestRun = {
    name: 'zap-registry-digest-verification',
    executed: true,
    exitCode: digest.ok ? 0 : 1,
    tag: digest.tag,
    expectedDigest: digest.expectedDigest,
    observedDigest: digest.observedDigest ?? null,
    expectedPlatform: digest.expectedPlatform,
    observedPlatform: digest.observedPlatform ?? null,
    platformManifestDigest: digest.platformManifestDigest ?? null,
    observedPlatforms: digest.observedPlatforms ?? [],
    method: 'docker buildx imagetools inspect against official GHCR tag; index digest and target platform descriptor',
  }
  if (!digest.ok) {
    const digestMismatch = Boolean(digest.expectedDigest && digest.observedDigest && digest.expectedDigest !== digest.observedDigest)
    const platformMissing = Boolean(digest.expectedPlatform && digest.observedDigest === digest.expectedDigest && !digest.observedPlatform)
    const failed = digestMismatch || platformMissing
    return finishRecord(record, {
      status: failed ? 'FAILED' : 'BLOCKED',
      startedAt,
      exitCode: 1,
      reason: digest.reason,
      runs: [digestRun],
      scope: { ...record.scope, imageDigestVerification: { status: failed ? 'FAILED' : 'NOT VERIFIED', ...digest } },
    })
  }

  const composeFile = join(sourceRoot, 'security/dast/compose.yaml')
  const composeArgs = ['compose', '-p', project, '-f', composeFile]
  const uid = typeof process.getuid === 'function' ? String(process.getuid()) : '1000'
  const gid = typeof process.getgid === 'function' ? String(process.getgid()) : '1000'
  const rawReportsDir = join(runDir, 'private-zap-reports')
  const zapHomeDir = join(rawReportsDir, 'home')
  const env = { ...childEnvironment(), RAGAM_DAST_REPORT_DIR: rawReportsDir, RAGAM_DAST_ZAP_HOME_DIR: zapHomeDir, RAGAM_DAST_IMAGE_TAG: imageTag, RAGAM_DAST_PLATFORM: LOCK.platform, RAGAM_DAST_UID: uid, RAGAM_DAST_GID: gid }
  mkdirSync(rawReportsDir, { recursive: true, mode: 0o700 })
  mkdirSync(zapHomeDir, { recursive: true, mode: 0o700 })
  const configResult = run(docker.binary, [...composeArgs, 'config', '-q'], { env, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 })
  if (configResult.exitCode !== 0) {
    return finishRecord(record, { status: 'FAILED', reason: 'docker compose config rejected the isolated DAST profile; raw configuration output was withheld.', startedAt, runs: [digestRun, { name: 'compose config', executed: true, exitCode: configResult.exitCode }] })
  }

  let stackStarted = false
  const runs = [digestRun]
  let findings = []
  const reports = []
  let zapComplete = false
  let stackStopSucceeded = true
  let zapVersion = null
  try {
    stackStarted = true
    const up = run(docker.binary, [...composeArgs, 'up', '--build', '--detach', 'core', 'web'], { env, timeout: 1_200_000, maxBuffer: 24 * 1024 * 1024 })
    runs.push({ name: 'isolated-stack-start', executed: true, exitCode: up.exitCode, signal: up.signal })
    if (up.exitCode !== 0) {
      return finishRecord(record, { status: 'FAILED', startedAt, exitCode: up.exitCode, reason: safeProcessFailure('Isolated DAST Compose stack startup', up), runs, scope: record.scope })
    }

    const readyDeadline = Date.now() + 180_000
    let ready = false
    while (Date.now() < readyDeadline) {
      const health = run(docker.binary, [...composeArgs, 'exec', '--no-TTY', 'web', 'nc', '-z', '-w', '2', '127.0.0.1', '8080'], { env, timeout: 15_000, maxBuffer: 1024 * 1024 })
      if (health.exitCode === 0) { ready = true; break }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 3000))
    }
    runs.push({ name: 'isolated-stack-health', executed: true, exitCode: ready ? 0 : 1 })
    if (!ready) {
      return finishRecord(record, { status: 'FAILED', startedAt, exitCode: 1, reason: 'Isolated web/API edge did not become healthy within 180 seconds; scans were not started.', runs, scope: record.scope })
    }

    const probe = run(docker.binary, [...composeArgs, 'run', '--rm', '--no-deps', '--no-TTY', 'probe'], { env, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
    const probeRaw = parseProbeOutput(probe.stdout)
    const probeValue = probeRaw ? normalizeProbeReport(probeRaw) : null
    let probeReportValidated = false
    if (probeValue) {
      const probePath = writeJson(join(reportsDir, 'dast-authz-probes.json'), probeValue)
      probeReportValidated = validateJsonReport(probePath, (value) => value?.schema === 'ragam-dast-authz-probes/1'
        && value?.target === 'http://edge:8080'
        && value?.coverageComplete === true
        && value?.expectedProbeCount === EXPECTED_PROBE_IDS.length
        && value?.probes?.length === EXPECTED_PROBE_IDS.length)
      if (probeReportValidated) addReport(reports, probePath, 'json', true)
      for (const item of probeValue.probes) {
        if (item.passed !== true) findings.push({
          id: `authz-${item.id}`,
          ruleId: 'ragam.authz.boundary',
          title: 'Local authentication/authorization boundary probe did not meet its expected result',
          url: `http://edge:8080${item.path}`,
          method: item.method,
          severity: 'HIGH',
          reviewState: 'UNREVIEWED',
          expectedStatus: item.expectedStatus,
          actualStatus: item.actualStatus,
          actualErrorCode: item.actualErrorCode,
          ...(item.expectedAuthenticated === undefined ? {} : { expectedAuthenticated: item.expectedAuthenticated, actualAuthenticated: item.actualAuthenticated }),
          ...(item.expectedRole === undefined ? {} : { expectedRole: item.expectedRole, actualRole: item.actualRole }),
        })
      }
    }
    const failedProbeCount = probeValue?.probes?.filter((item) => item.passed !== true).length ?? null
    const authzComplete = probe.exitCode === 0
      && probeValue?.coverageComplete === true
      && failedProbeCount === 0
      && probeReportValidated
    runs.push({
      name: 'authz-boundary-probes',
      executed: true,
      exitCode: probe.exitCode,
      status: authzComplete ? 'COMPLETED' : 'FAILED',
      probeCount: probeValue?.probes?.length ?? 0,
      expectedProbeCount: EXPECTED_PROBE_IDS.length,
      coverageComplete: probeValue?.coverageComplete ?? false,
      failedProbeCount,
      reportValidated: probeReportValidated,
      report: probeValue ? relativeToOutput(join(reportsDir, 'dast-authz-probes.json')) : null,
      ...(!probeValue ? { reason: 'Probe container did not return the expected sanitized structured result; raw output was withheld.' } : {}),
    })

    const zap = await runZAP({ docker: docker.binary, composeArgs, env, reportsDir, rawReportsDir, zapHomeDir })
    zapVersion = zap.version
    runs.push({
      name: 'zap-version-preflight',
      executed: true,
      exitCode: zap.versionProbeExitCode ?? 1,
      observedVersion: typeof zap.version === 'string' ? zap.version : null,
      exactVersionMatched: zap.version === LOCK.zap.version,
      acceptedNonzeroExit: zap.versionProbeAcceptedNonzeroExit === true,
    })
    if (zap.reason) runs.push({
      name: 'zap-execution-diagnostic',
      executed: true,
      exitCode: zap.ok ? 0 : 1,
      observedVersion: typeof zap.version === 'string' ? zap.version : null,
      reason: zap.reason,
    })
    runs.push(...(Array.isArray(zap.runs) ? zap.runs : []))
    findings.push(...(Array.isArray(zap.findings) ? zap.findings : []))
    reports.push(...(Array.isArray(zap.reports) ? zap.reports : []))
    zapComplete = zap.ok === true
  } finally {
    if (stackStarted) {
      const down = run(docker.binary, [...composeArgs, 'down'], { env, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 })
      runs.push({ name: 'isolated-stack-stop', executed: true, exitCode: down.exitCode, volumesRemoved: false })
      if (down.exitCode !== 0) {
        stackStopSucceeded = false
        runs.push({ name: 'isolated-stack-stop-diagnostic', executed: false, reason: `Project-scoped docker compose down failed (exit ${down.exitCode}); no volume deletion was requested.` })
      }
    }
  }

  const dastComplete = zapComplete && stackStopSucceeded
  return finishRecord(record, {
    version: zapVersion,
    status: dastComplete ? 'COMPLETED' : 'FAILED',
    startedAt,
    exitCode: dastComplete ? 0 : 1,
    reason: dastComplete ? null : (stackStopSucceeded
      ? 'One or more ZAP active scans failed or lacked validated sanitized reports; DAST qualification is incomplete.'
      : 'Project-scoped Compose shutdown failed after DAST; the isolated service cleanup gate failed.'),
    runs,
    findings,
    reports,
    scope: { ...record.scope, image: LOCK.zap.image, platform: digest.expectedPlatform, imageDigestVerification: { status: 'VERIFIED', tag: digest.tag, indexDigest: digest.observedDigest, platform: digest.observedPlatform, platformManifestDigest: digest.platformManifestDigest, verifiedAt: digest.verifiedAt, method: digest.method }, project, imageTag, sourceCommit: context.commit, target: 'http://edge:8080' },
  })
}

async function runTrivyOne({ binary, version, args, rawJson, jsonPath, sarifPath, reports, label, basePath = ROOT }) {
  const startedAt = now()
  const result = run(binary, args('json', rawJson), { timeout: 1_200_000, maxBuffer: 24 * 1024 * 1024 })
  const runRecord = {
    name: label,
    executed: true,
    startedAt,
    completedAt: now(),
    exitCode: result.exitCode,
    signal: result.signal,
    timeout: result.errorCode === 'ETIMEDOUT',
  }
  try {
    if (!existsSync(rawJson)) {
      return { ok: false, run: { ...runRecord, reason: 'Trivy did not produce a native JSON output; raw scanner output was withheld.' }, findings: [] }
    }
    const normalized = normalizeTrivyJson(JSON.parse(readFileSync(rawJson, 'utf8')), { basePath })
    const findings = trivyFindings(normalized)
    const reportJson = {
      schema: 'ragam-sanitized-trivy-report/1',
      scanner: { name: LOCK.trivy.name, version },
      generatedAt: now(),
      ...normalized,
    }
    writeJson(jsonPath, reportJson)
    // Build a minimal, standards-compliant SARIF projection from this exact native
    // JSON scan so both artifacts describe one timestamp/database snapshot.
    const sarif = sanitizeSarif(null, { toolName: LOCK.trivy.name, version, findings })
    writeJson(sarifPath, sarif)
    const validJson = validateJsonReport(jsonPath, (value) => value?.scanner?.version === version && Array.isArray(value?.Results))
    const validSarif = validateSarif(sarifPath)
    if (validJson) addReport(reports, jsonPath, 'json', true)
    if (validSarif) addReport(reports, sarifPath, 'sarif', true)
    const commandOk = result.exitCode === 0
    return {
      ok: validJson && validSarif && commandOk,
      run: {
        ...runRecord,
        findingCount: findings.length,
        reports: [relativeToOutput(jsonPath), relativeToOutput(sarifPath)],
        sarifDerivedFrom: 'validated native Trivy JSON from this exact scan; source snippets and secret values omitted',
        reason: commandOk ? null : safeProcessFailure(`Trivy ${label} scan`, result),
      },
      findings,
    }
  } catch {
    return { ok: false, run: { ...runRecord, reason: 'Trivy JSON could not be parsed or sanitized; raw output was withheld.' }, findings: [] }
  } finally {
    rmSync(rawJson, { force: true })
  }
}

async function runDependencies({ context, reportsDir, runDir, project, imageTag, sourceRoot }) {
  const startedAt = now()
  const record = createScannerRecord({
    name: LOCK.trivy.name,
    scope: {
      filesystem: 'repository manifests and lockfiles with vulnerability, misconfiguration and secret scanners; generated caches excluded explicitly',
      configuration: 'repository Dockerfiles, Docker Compose, supported YAML/configuration and infrastructure sources',
      containers: [
        `ragam/security-core:${imageTag}`,
        `ragam/security-web:${imageTag} (unprivileged Nginx static web)`,
        LOCK.edgeProxy.image,
      ],
      packageUpgradePolicy: 'scan only; no dependency changes or automatic upgrades',
      ignorePolicy: 'empty temporary Trivy ignore file; repository suppressions are not applied',
      severity: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'],
    },
  })
  const docker = runDockerAvailable()
  const tool = ensureTrivy({ runDir })
  if (!tool.ok) return finishRecord(record, {
    status: 'BLOCKED',
    reason: tool.reason,
    startedAt,
    scope: {
      ...record.scope,
      containerPrerequisite: docker.ok ? 'AVAILABLE' : 'UNAVAILABLE',
      containerPrerequisiteReason: docker.ok ? null : docker.reason,
      containerImageScans: 'NOT EXECUTED; the pinned Trivy scanner was unavailable.',
    },
  })

  const reports = []
  const findings = []
  const runs = []
  let complete = true
  let blockedReason = null
  const rawDir = mkdtempSync(join(tmpdir(), 'ragam-trivy-'))
  const cacheDir = join(runDir, 'trivy-cache')
  const zapHomeDir = join(runDir, 'trivy-zap-home')
  const emptyIgnore = join(rawDir, 'empty.trivyignore')
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
  mkdirSync(zapHomeDir, { recursive: true, mode: 0o700 })
  writeFileSync(emptyIgnore, '', { mode: 0o600 })
  const skipDirs = ['.git', 'build', 'node_modules', '.venv', 'venv', 'dist', 'coverage', '.next', '.vite', '.pytest_cache', '__pycache__']
  const severity = 'UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL'
  const common = [
    '--quiet', '--cache-dir', cacheDir, '--ignorefile', emptyIgnore,
    '--severity', severity, '--timeout', '15m',
  ]
  const scan = async ({ label, stem, baseArgs }) => {
    const rawJson = join(rawDir, `${stem}.raw.json`)
    const jsonPath = join(reportsDir, `${stem}.json`)
    const sarifPath = join(reportsDir, `${stem}.sarif`)
    const result = await runTrivyOne({
      binary: tool.path,
      version: tool.version,
      label,
      rawJson,
      jsonPath,
      sarifPath,
      reports,
      basePath: sourceRoot,
      args: (format, output) => [...baseArgs, ...common, '--format', format, '--output', output],
    })
    runs.push(result.run)
    findings.push(...result.findings)
    if (!result.ok) complete = false
  }
  try {
    await scan({
      label: 'repository-dependencies-lockfiles-secrets-misconfigurations',
      stem: 'trivy-filesystem',
      baseArgs: [
        'fs', '--scanners', 'vuln,misconfig,secret', '--include-dev-deps',
        '--file-patterns', TRIVY_PIP_REQUIREMENTS_LOCK_PATTERN,
        ...skipDirs.flatMap((path) => ['--skip-dirs', path]),
        sourceRoot,
      ],
    })
    await scan({
      label: 'repository-infrastructure-and-configuration',
      stem: 'trivy-configuration',
      baseArgs: [
        // `config` scans misconfigurations by default and does not expose the
        // image/filesystem `--scanners` flag; passing it prevents native reports.
        'config',
        ...skipDirs.flatMap((path) => ['--skip-dirs', path]),
        sourceRoot,
      ],
    })

    if (!docker.ok) {
      complete = false
      blockedReason = `Container-image scans were not executed: ${docker.reason}`
      runs.push({ name: 'container-image-build-and-scan', executed: false, reason: blockedReason })
    } else {
      const composeFile = join(sourceRoot, 'security/dast/compose.yaml')
      const composeArgs = ['compose', '-p', project, '-f', composeFile]
      const uid = typeof process.getuid === 'function' ? String(process.getuid()) : '1000'
      const gid = typeof process.getgid === 'function' ? String(process.getgid()) : '1000'
      const env = {
        ...childEnvironment(),
        RAGAM_DAST_REPORT_DIR: reportsDir,
        RAGAM_DAST_ZAP_HOME_DIR: zapHomeDir,
        RAGAM_DAST_IMAGE_TAG: imageTag,
        RAGAM_DAST_PLATFORM: LOCK.platform,
        RAGAM_DAST_UID: uid,
        RAGAM_DAST_GID: gid,
      }
      const config = run(docker.binary, [...composeArgs, 'config', '-q'], { env, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 })
      if (config.exitCode !== 0) {
        complete = false
        blockedReason = 'docker compose config rejected the isolated local image build profile; raw configuration output was withheld.'
        runs.push({ name: 'container-compose-config', executed: true, exitCode: config.exitCode, reason: blockedReason })
      } else {
        const buildStartedAt = now()
        const built = run(docker.binary, [...composeArgs, 'build', 'core', 'web', 'edge'], { env, timeout: 1_500_000, maxBuffer: 24 * 1024 * 1024 })
        runs.push({ name: 'container-image-build', executed: true, startedAt: buildStartedAt, completedAt: now(), exitCode: built.exitCode, signal: built.signal })
        if (built.exitCode !== 0) {
          complete = false
          blockedReason = safeProcessFailure('Isolated Core/Web/edge container-image build', built)
        } else {
          const imageSpecs = [
            { name: 'core', image: `ragam/security-core:${imageTag}`, stem: 'trivy-container-core' },
            { name: 'web', image: `ragam/security-web:${imageTag}`, stem: 'trivy-container-web' },
            { name: 'edge', image: LOCK.edgeProxy.image, stem: 'trivy-container-edge' },
          ]
          const rootCompose = readFileSync(join(sourceRoot, 'compose.yaml'), 'utf8')
          const edgeSection = composeServiceSection(rootCompose, 'caddy') ?? ''
          const edgeImage = edgeSection.match(/^[ \t]*image:[ \t]*(\S+)[ \t]*$/m)?.[1] ?? null
          const edgeDockerfile = readFileSync(join(sourceRoot, 'Dockerfile.edge'), 'utf8')
          const dastCompose = readFileSync(composeFile, 'utf8')
          if (edgeImage !== LOCK.edgeProxy.image
              || !/dockerfile: Dockerfile\.edge/.test(edgeSection)
              || !composeServiceSection(dastCompose, 'edge')?.includes(`image: ${edgeImage}`)
              || !composeServiceSection(dastCompose, 'edge')?.includes('dockerfile: Dockerfile.edge')
              || sha256(edgeDockerfile) !== LOCK.edgeProxy.dockerfileSha256
              || !edgeDockerfile.includes(`FROM ${LOCK.edgeProxy.baseImage}\n`)
              || !/@sha256:[a-f0-9]{64}$/i.test(LOCK.edgeProxy.baseImage)) {
            complete = false
            runs.push({ name: 'container-image-edge-integrity', executed: false, reason: 'Production and scan edge builds must share the locked Dockerfile, image name and digest-pinned runtime base.' })
          }
          for (const item of imageSpecs) {
            if (item.pull) {
              const pullStartedAt = now()
              const pulled = run(docker.binary, ['pull', '--platform', LOCK.platform, item.image], { env, timeout: 900_000, maxBuffer: 8 * 1024 * 1024 })
              runs.push({ name: `container-image-${item.name}-pull`, executed: true, startedAt: pullStartedAt, completedAt: now(), exitCode: pulled.exitCode, signal: pulled.signal, immutableDigestPinned: /@sha256:[a-f0-9]{64}$/i.test(item.image) })
              if (pulled.exitCode !== 0) {
                complete = false
                continue
              }
            }
            await scan({
              label: `container-image-${item.name}-vulnerabilities-and-secrets`,
              stem: item.stem,
              baseArgs: ['image', '--image-src', 'docker', '--scanners', 'vuln,secret', item.image],
            })
          }
        }
      }
    }
  } finally {
    rmSync(rawDir, { recursive: true, force: true })
  }

  const reason = complete ? null : (blockedReason || 'One or more Trivy filesystem, configuration, or container-image scans failed or lacked validated native JSON and sanitized SARIF reports; dependency qualification is incomplete.')
  return finishRecord(record, {
    version: tool.version,
    status: complete ? 'COMPLETED' : (blockedReason ? 'BLOCKED' : 'FAILED'),
    startedAt,
    exitCode: complete ? 0 : 1,
    reason,
    runs,
    findings,
    reports,
    scope: {
      ...record.scope,
      sourceCommit: context.commit,
      imageTag,
      noAutomaticUpgrades: true,
      skippedGeneratedDirectories: skipDirs,
      containerPrerequisite: docker.ok ? 'AVAILABLE' : 'UNAVAILABLE',
      containerPrerequisiteReason: docker.ok ? null : docker.reason,
      docker: runs.find((item) => item.name === 'container-image-build')?.exitCode === 0 ? 'Core, Web, and the source-locked production Caddy edge image built and scanned from local Docker daemon' : 'image coverage unavailable or incomplete; see exact run reason',
    },
  })
}

export function parseBuildxImageInspection(output, expectedPlatform, expectedName = null) {
  const text = String(output ?? '')
  const indexDigest = text.match(/^Digest:\s*(sha256:[a-f0-9]{64})\s*$/im)?.[1]?.toLowerCase() ?? null
  const indexName = text.match(/^Name:\s*([^\s]+)\s*$/im)?.[1] ?? null
  const indexMediaType = text.match(/^MediaType:\s*([^\s]+)\s*$/im)?.[1]?.toLowerCase() ?? null
  const indexMediaTypes = new Set([
    'application/vnd.oci.image.index.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
  ])
  const manifestMediaTypes = new Set([
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.v2+json',
  ])
  const manifests = []
  let current = null
  for (const line of text.split(/\r?\n/)) {
    const name = line.match(/^[ \t]+Name:\s+([^@\s]+)@(sha256:[a-f0-9]{64})\s*$/i)
    if (name) {
      current = { name: name[1], digest: name[2].toLowerCase(), mediaType: null, platform: null }
      manifests.push(current)
      continue
    }
    const mediaType = line.match(/^[ \t]+MediaType:\s*([^\s]+)\s*$/i)
    if (mediaType && current) {
      current.mediaType = mediaType[1].toLowerCase()
      continue
    }
    const platform = line.match(/^[ \t]+Platform:\s*([a-z0-9_.-]+(?:\/[a-z0-9_.-]+){1,2})\s*$/i)
    if (platform && current) current.platform = platform[1].toLowerCase()
  }
  const validIndex = indexName !== null && indexDigest !== null && indexMediaTypes.has(indexMediaType)
    && (!expectedName || indexName === expectedName)
  const validManifests = validIndex ? manifests.filter((manifest) => manifestMediaTypes.has(manifest.mediaType)
    && (!expectedName || manifest.name === expectedName)) : []
  const platforms = validManifests.map((manifest) => manifest.platform).filter(Boolean)
  const wanted = String(expectedPlatform ?? '').trim().toLowerCase()
  const matchingManifests = validManifests.filter(({ platform }) => platform === wanted)
  const matchingManifest = matchingManifests.length === 1 ? matchingManifests[0] : null
  return {
    name: validIndex ? indexName : null,
    mediaType: validIndex ? indexMediaType : null,
    digest: validIndex ? indexDigest : null,
    platforms: [...new Set(platforms)],
    observedPlatform: matchingManifest?.platform ?? null,
    platformManifestDigest: matchingManifest?.digest ?? null,
  }
}

function verifyZapRegistryDigest(docker) {
  const expected = String(LOCK.zap.image ?? '').match(/@(sha256:[a-f0-9]{64})$/i)?.[1]?.toLowerCase() ?? null
  const expectedPlatform = String(LOCK.platform ?? '').trim().toLowerCase()
  const tag = `ghcr.io/zaproxy/zaproxy:${LOCK.zap.version}`
  if (!expected) return { ok: false, tag, expectedDigest: null, observedDigest: null, expectedPlatform, reason: 'OWASP ZAP lock entry has no valid immutable SHA-256 OCI digest; pull and scan refused.' }
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)?$/.test(expectedPlatform)) {
    return { ok: false, tag, expectedDigest: expected, observedDigest: null, expectedPlatform, reason: 'OWASP ZAP lock entry has no valid platform; registry image pull and scan refused.' }
  }
  const checked = run(docker, ['buildx', 'imagetools', 'inspect', tag], { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 })
  const inspected = parseBuildxImageInspection(checked.stdout, expectedPlatform, tag)
  if (checked.exitCode !== 0 || !inspected.digest) {
    return {
      ok: false, tag, expectedDigest: expected, observedDigest: inspected.digest, expectedPlatform, observedPlatforms: inspected.platforms,
      reason: checked.errorCode === 'ENOENT'
        ? 'Docker Buildx imagetools is required to verify the official GHCR ZAP tag digest and platform manifest; no ZAP image was pulled or scan executed.'
        : `Could not independently read the official GHCR ${LOCK.zap.version} tag digest and platform manifest with Docker Buildx (exit ${checked.exitCode ?? checked.errorCode ?? 'unknown'}); no ZAP image was pulled or scan executed.`,
    }
  }
  if (inspected.digest !== expected) {
    return {
      ok: false, tag, expectedDigest: expected, observedDigest: inspected.digest, expectedPlatform, observedPlatforms: inspected.platforms,
      reason: `Official GHCR tag ${tag} resolves to ${inspected.digest}, which does not match the pinned ${expected}; no ZAP image was pulled or scan executed. Review the discrepancy; do not replace the pin without owner review.`,
    }
  }
  if (!inspected.observedPlatform || !inspected.platformManifestDigest) {
    return {
      ok: false, tag, expectedDigest: expected, observedDigest: inspected.digest, expectedPlatform, observedPlatforms: inspected.platforms,
      reason: `Official GHCR tag ${tag} does not expose a digest-bearing manifest for pinned platform ${expectedPlatform}; no ZAP image was pulled or scan executed.`,
    }
  }
  return {
    ok: true, tag, registryName: inspected.name, indexMediaType: inspected.mediaType,
    expectedDigest: expected, observedDigest: inspected.digest,
    expectedPlatform, observedPlatform: inspected.observedPlatform, platformManifestDigest: inspected.platformManifestDigest, observedPlatforms: inspected.platforms,
    verifiedAt: now(),
    method: 'docker buildx imagetools inspect against the official GHCR tag; verified OCI index identity and unique matching platform-manifest descriptor',
  }
}

const GATES_FOR_SCANNER = Object.freeze({
  sast: ['sast', 'findingReview'],
  dast: ['dast', 'authz'],
  secrets: ['secrets'],
  dependencies: ['dependencies'],
})

function gateKeysForRequestedScanners(requested) {
  const selected = new Set(['checksums', 'sourceIntegrity'])
  for (const scanner of requested) for (const gate of GATES_FOR_SCANNER[scanner] ?? []) selected.add(gate)
  return GATE_KEYS.filter((key) => selected.has(key))
}

function evidenceForMode(mode, requested, context, scans, gates, hashVerification, { runDir, reportsDir, startedAt, completedAt, project, imageTag, runnerExitCode }) {
  const allPassed = GATE_KEYS.every((key) => gates[key]?.status === 'PASS')
  const relevantGateKeys = gateKeysForRequestedScanners(requested)
  const requestedPassed = relevantGateKeys.every((key) => gates[key]?.status === 'PASS')
  const relevantStatuses = relevantGateKeys.map((key) => gates[key]?.status)
  const runStatus = requestedPassed ? 'PASS' : (relevantStatuses.includes('FAIL') ? 'FAIL' : 'BLOCKED')
  const allReports = Object.values(scans).flatMap((scan) => scan.reports ?? [])
  return {
    schema: OSS_SECURITY_SCHEMA,
    title: 'Ragam OSS security qualification evidence',
    generatedAt: completedAt,
    run: {
      id: context.runId,
      mode,
      command: mode === 'full' ? 'npm run release:security:full' : `npm run release:${mode}`,
      startedAt,
      completedAt,
      exitCode: runnerExitCode,
      status: runStatus,
      evaluatedGates: relevantGateKeys.map((key) => gates[key].id),
      project,
      imageTag,
      outputRoot: OUTPUT_ROOT,
      reportsDirectory: relativeToOutput(reportsDir),
      runDirectory: relativeToOutput(runDir),
    },
    source: {
      repository: 'rajaram-2005/ragam',
      branch: context.branch,
      commit: context.commit,
      tree: context.tree,
      snapshot: context.sourceSnapshot ?? { status: 'NOT CREATED', exact: false },
      workingTree: {
        clean: context.clean,
        statusAvailable: context.statusAvailable,
        identityAvailable: context.identityAvailable,
        stableDuringRun: context.workingTreeStable,
        sha256: context.workingTreeSha256,
        sha256AfterScan: context.afterScan?.workingTreeSha256 ?? null,
        untrackedFiles: context.untrackedFiles,
        untrackedBytes: context.untrackedBytes,
        ignoredWorktreeFiles: context.ignoredWorktreeFiles,
        ignoredWorktreeBytes: context.ignoredWorktreeBytes,
        excludedGeneratedFiles: context.excludedGeneratedFiles,
        excludedUserDataFiles: context.excludedUserDataFiles,
        scannedContent: 'exact HEAD commit or isolated working-tree snapshot; non-generated in-scope untracked/ignored sources are fingerprinted, while verified generated outputs and the local user-data store are counted and excluded; qualification requires a clean, stable exact commit',
      },
    },
    policy: {
      paidServices: false,
      externalCodeUploads: false,
      semgrepRegistryAccess: false,
      productionTargetsScanned: false,
      thirdPartyTargetsScanned: false,
      destructiveTestsAgainstRealData: false,
      dependencyUpgradesPerformed: false,
      secretsPolicy: 'secret values, source snippets, request/response bodies and raw scanner logs are never emitted to CI logs or sanitized evidence; findings identify locations and remediation only',
      highSeverityPolicy: 'unreviewed HIGH/CRITICAL findings block their independent gate; findings are retained and never silently suppressed',
    },
    scanners: scans,
    releaseGates: GATE_KEYS.map((key) => gates[key]),
    reportHashVerification: {
      method: hashVerification.method,
      verified: hashVerification.verified,
      count: hashVerification.count,
      byScanner: hashVerification.byScanner,
      byArtifact: hashVerification.byArtifact,
      reason: hashVerification.reason,
    },
    reports: allReports.map(({ path, format, bytes, sha256: digest, validated, sanitized }) => ({ path, format, bytes, sha256: digest, validated, sanitized })),
    qualification: {
      ossSecurity: {
        status: allPassed ? 'PASS' : 'NOT QUALIFIED',
        requiredIndependentGates: GATE_KEYS.map((key) => gates[key].id),
        passedGates: GATE_KEYS.filter((key) => gates[key].status === 'PASS').map((key) => gates[key].id),
        failedGates: GATE_KEYS.filter((key) => gates[key].status === 'FAIL').map((key) => gates[key].id),
        blockedGates: GATE_KEYS.filter((key) => gates[key].status === 'BLOCKED').map((key) => gates[key].id),
        notTestedGates: GATE_KEYS.filter((key) => gates[key].status === 'NOT TESTED').map((key) => gates[key].id),
        reason: allPassed ? 'All eight independent OSS gates passed on validated, clean-commit evidence.' : 'At least one required independent OSS gate failed, is blocked by a prerequisite, or was not tested.',
      },
      commercialPenetrationTesting: {
        status: 'NOT TESTED',
        path: '.github/workflows/release.yml and scripts/release/commercial-sast-dast.mjs (separate optional commercial workflow)',
        reason: 'This OSS qualification run does not execute or substitute for the commercial penetration-test workflow; its status is preserved independently.',
      },
      liveProductionQualification: {
        status: 'NOT TESTED',
        reason: 'Only repository code and an isolated ephemeral local test environment are in scope; no production deployment, live provider, third-party domain or model service was scanned.',
      },
    },
  }
}

function summaryCell(value, maxLength = 240) {
  return String(value ?? '').slice(0, maxLength)
    .replace(/[\r\n\t]+/g, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '&#124;')
    .replaceAll('`', '&#96;')
}

function summaryFindingLocation(finding) {
  let location = String(finding.path ?? finding.file ?? '')
  if (typeof finding.url === 'string') {
    try {
      const url = new URL(finding.url)
      url.username = ''
      url.password = ''
      url.search = ''
      url.hash = ''
      location = `${url.origin}${url.pathname}`
    } catch {
      location = '[sanitized URL omitted]'
    }
  }
  const line = finding.start?.line ?? finding.line ?? finding.startLine ?? null
  return line === null || line === undefined ? location : `${location}:${line}`
}

// Reuse the secret-safe summary projection, never native scanner output, so a
// failed qualification remains diagnosable through GitHub's checks API even when
// the log/artifact download host is unavailable. Escape workflow-command data.
export function renderSecurityFailureAnnotations(evidence) {
  const gates = Array.isArray(evidence?.releaseGates) ? evidence.releaseGates : []
  const allowedIds = new Set(Object.values(GATE_IDS))
  const failed = gates.filter(gate => allowedIds.has(gate.id) && ['FAIL', 'BLOCKED', 'NOT TESTED', 'OWNER ACTION REQUIRED'].includes(gate.status))
  if (!failed.length) return []
  const escape = value => String(value).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
  const scannerGates = { sast: 'SAST', dast: 'DAST', secrets: 'SECRET_SCANNING', dependencies: 'DEPENDENCY_SCANNING' }
  const failedIds = new Set(failed.map(gate => gate.id))
  const diagnosticEvidence = {
    ...evidence,
    // Passed scanner findings and hashes remain in the full artifact/step summary.
    // Prioritize failure diagnosis within GitHub's small annotation limits.
    scanners: Object.fromEntries(Object.entries(evidence?.scanners ?? {}).filter(([key]) => failedIds.has(scannerGates[key]))),
    reports: [],
  }
  const chunks = []
  let chunk = ''
  for (const line of renderSecurityStepSummary(diagnosticEvidence).split('\n')) {
    if (Buffer.byteLength(chunk + line + '\n', 'utf8') > 2800 && chunk) { chunks.push(chunk); chunk = '' }
    chunk += line + '\n'
  }
  if (chunk) chunks.push(chunk)
  return [
    ...failed.map(gate => `::error title=OSS security gate::${gate.id}: ${gate.status}. Qualification remains blocked; inspect the sanitized evidence.`),
    // GitHub retains only ten notices per step and truncates each message near
    // 4 KiB. Bounded byte-sized chunks preserve the important finding metadata.
    ...chunks.slice(0, 8).map((value, index) => `::notice title=OSS sanitized evidence ${index + 1}::${escape(value)}`),
    ...(chunks.length > 8 ? ['::notice title=OSS evidence limit::Further sanitized details are in the full step summary and uploaded reports; findings were not suppressed.'] : []),
  ]
}

export function renderSecurityStepSummary(evidence) {
  const run = evidence?.run ?? {}
  const scanners = evidence?.scanners ?? {}
  const gates = Array.isArray(evidence?.releaseGates) ? evidence.releaseGates : []
  const qualification = evidence?.qualification?.ossSecurity ?? {}
  const gateById = new Map(gates.map((gate) => [gate.id, gate]))
  const scannerGateIds = {
    sast: 'SAST',
    dast: 'DAST',
    secrets: 'SECRET_SCANNING',
    dependencies: 'DEPENDENCY_SCANNING',
  }
  const allowedStatuses = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT TESTED', 'OWNER ACTION REQUIRED'])
  const status = (value) => allowedStatuses.has(String(value ?? '')) ? String(value) : 'NOT TESTED'
  const qualificationStatus = qualification.status === 'NOT QUALIFIED' ? 'BLOCKED' : status(qualification.status)
  const pinnedVersions = {
    sast: LOCK.semgrep.version,
    dast: LOCK.zap.version,
    secrets: LOCK.gitleaks.version,
    dependencies: LOCK.trivy.version,
  }
  const lines = [
    '# Open-source security qualification — sanitized summary',
    '',
    `- **Run:** ${summaryCell(run.id, 80)}`,
    `- **Branch:** ${summaryCell(evidence?.source?.branch, 160)}`,
    `- **Exact commit:** ${summaryCell(evidence?.source?.commit, 64)}`,
    `- **Mode / result:** ${summaryCell(run.mode, 40)} / ${status(run.status)}`,
    `- **Overall qualification:** ${qualificationStatus}`,
    '',
    'This projection contains no scanner source snippets, secret values, request/response bodies, cookies, or credentials. Every finding has status NOT TESTED until a reviewer records a disposition; a reported finding is not a confirmed vulnerability.',
    '',
    '| Scanner | Pinned / observed version | Gate status | Findings | Reports |',
    '| --- | --- | --- | ---: | ---: |',
  ]
  for (const key of SCANNER_KEYS) {
    const scan = scanners[key]
    if (!scan) continue
    const gateStatus = gateById.get(scannerGateIds[key])?.status
    lines.push(`| ${summaryCell(scan.name ?? key)} | ${summaryCell(`${pinnedVersions[key]} / ${scan.version ?? 'unavailable'}`, 60)} | ${status(gateStatus)} | ${Number(scan.findingSummary?.total ?? scan.findings?.length ?? 0)} | ${(scan.reports ?? []).length} |`)
  }

  if (gates.length) {
    lines.push('', '## Gate statuses', '', '| Gate | Status |', '| --- | --- |')
    for (const gate of gates) lines.push(`| ${summaryCell(gate.id ?? gate.name)} | ${status(gate.status)} |`)
  }

  lines.push('', '## Scanner execution stages', '', '| Scanner | Stage | Executed | Exit | Failure class |', '| --- | --- | --- | --- | --- |')
  const failureClasses = new Set(['filesystem_permission', 'runtime_bind_failure', 'command_line_rejected', 'zap_daemon_connectivity', 'dns_resolution', 'connection_refused', 'network_connectivity', 'resource_exhaustion', 'python_runtime', 'java_runtime', 'unknown'])
  for (const key of SCANNER_KEYS) {
    for (const execution of scanners[key]?.execution?.runs ?? []) {
      const exit = Number.isSafeInteger(execution.exitCode) ? execution.exitCode : 'unavailable'
      const category = failureClasses.has(execution.failureClass) ? execution.failureClass : (execution.timeout === true ? 'timeout' : 'none')
      const hosts = Array.isArray(execution.dnsHosts) ? execution.dnsHosts.filter(host => typeof host === 'string' && host.length <= 253 && /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) && !host.includes('..')).slice(0, 5) : []
      const facts = zapExceptionFacts({ stdout: (execution.exceptionFacts ?? []).map(fact => `RAGAM_ZAP_EXCEPTION=${fact}`).join('\n') })
      lines.push(`| ${key} | ${summaryCell(execution.name, 120)} | ${execution.executed === true} | ${exit} | ${category}${hosts.length ? ': ' + hosts.join(', ') : ''}${facts.length ? ': ' + facts.join(', ') : ''} |`)
    }
  }

  const verification = evidence?.reportHashVerification
  if (verification) {
    const checksumStatus = gateById.get('REPORT_CHECKSUMS')?.status ?? (verification.verified === true ? 'PASS' : 'NOT TESTED')
    lines.push('', `**Report checksum verification:** ${status(checksumStatus)}; reports checked: ${Number(verification.count ?? 0)}; method: ${summaryCell(verification.method, 120)}.`)
  }

  const zapVerification = scanners.dast?.scope?.imageDigestVerification
  if (zapVerification) {
    const digestStatus = ({ VERIFIED: 'PASS', FAILED: 'FAIL', 'NOT VERIFIED': 'BLOCKED' })[zapVerification.status] ?? status(zapVerification.status)
    lines.push('', '## ZAP image identity', '')
    lines.push(`- **Status:** ${digestStatus}`)
    if (zapVerification.tag) lines.push(`- **Official tag:** ${summaryCell(zapVerification.tag, 160)}`)
    if (zapVerification.indexDigest ?? zapVerification.digest) lines.push(`- **Index digest:** ${summaryCell(zapVerification.indexDigest ?? zapVerification.digest, 80)}`)
    if (zapVerification.expectedPlatform ?? zapVerification.platform) lines.push(`- **Platform:** ${summaryCell(zapVerification.expectedPlatform ?? zapVerification.platform, 40)}`)
    if (zapVerification.platformManifestDigest) lines.push(`- **Platform manifest digest:** ${summaryCell(zapVerification.platformManifestDigest, 80)}`)
  }

  const reports = Array.isArray(evidence?.reports) ? evidence.reports : []
  if (reports.length) {
    lines.push('', '## Sanitized report hashes', '', '| Report | Format | Bytes | SHA-256 | Validated | Sanitized |', '| --- | --- | ---: | --- | --- | --- |')
    for (const report of reports) {
      lines.push(`| ${summaryCell(report.path, 180)} | ${summaryCell(report.format, 20)} | ${Number(report.bytes ?? 0)} | ${summaryCell(report.sha256, 80)} | ${report.validated === true} | ${report.sanitized === true} |`)
    }
  }

  const findings = SCANNER_KEYS.flatMap((key) => (scanners[key]?.findings ?? []).map((finding) => ({ key, finding })))
  lines.push('', '## Individual findings', '', '| Scanner | Finding ID | Rule / package | Severity | Location | Review status |', '| --- | --- | --- | --- | --- | --- |')
  if (!findings.length) {
    lines.push('| — | — | — | — | No finding records in the sanitized evidence; incomplete or blocked scans do not mean zero findings. | NOT TESTED |')
  } else {
    for (const { key, finding } of findings) {
      const rule = finding.package
        ? `${finding.ruleId ?? 'unknown'} (${finding.package} ${finding.installedVersion ?? ''}${finding.fixedVersion ? ` → ${finding.fixedVersion}` : ''})`
        : (finding.ruleId ?? finding.check_id ?? 'unknown')
      lines.push(`| ${summaryCell(key, 24)} | ${summaryCell(finding.id, 64)} | ${summaryCell(rule, 160)} | ${summaryCell(finding.severity, 24)} | ${summaryCell(summaryFindingLocation(finding), 240)} | ${status(finding.reviewState)} |`)
    }
  }
  return `${lines.join('\n')}\n`
}

function writeSecurityStepSummary(evidence) {
  const path = process.env.GITHUB_STEP_SUMMARY
  if (!path) return
  try { appendFileSync(path, renderSecurityStepSummary(evidence), { encoding: 'utf8', mode: 0o600 }) }
  catch { console.log('::warning::The sanitized OSS security step summary could not be written; uploaded reports remain the evidence source.') }
}

function unavailableRecord(key, error) {
  const startedAt = now()
  const record = createScannerRecord({ name: key })
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? ` (${error.code})` : ''
  const errorClass = typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(error.name) ? ` [${error.name}]` : ''
  // A single first-party source location helps an operator find the failing code path.
  // Raw messages and the rest of the stack can contain endpoint data or environment
  // details, so they are never copied into the report.
  const stackLocationPattern = new RegExp('((?:scripts|services|apps)/[A-Za-z0-9_./-]+[.]mjs):([0-9]+):([0-9]+)')
  const stackLocation = String(error?.stack ?? '').split(String.fromCharCode(10))
    .map((line) => line.match(stackLocationPattern))
    .find(Boolean)
  const location = stackLocation ? ` at ${stackLocation[1]}:${stackLocation[2]}:${stackLocation[3]}` : ''
  return finishRecord(record, {
    status: 'FAILED',
    startedAt,
    exitCode: 1,
    reason: `The ${key} runner encountered an internal failure${code}${errorClass}${location}; raw exception details were withheld.`,
  })
}

async function runOpenSourceSecurity(mode) {
  const startedAt = now()
  const context = { ...getSourceIdentity(), runId: randomUUID() }
  context.branch = gitValue(['branch', '--show-current'])?.trim() || null
  const requested = mode === 'full' ? [...SCANNER_KEYS] : [mode]
  const { runDir, reportsDir, evidencePath } = makeRunDirectory(context)
  const snapshot = createScanSnapshot(context, runDir)
  const sourceRoot = snapshot.ok ? snapshot.path : null
  context.sourceSnapshot = {
    status: snapshot.ok ? 'READY' : 'BLOCKED',
    path: snapshot.ok ? relativeToOutput(snapshot.path) : null,
    manifest: existsSync(join(runDir, 'source-snapshot.json')) ? relativeToOutput(join(runDir, 'source-snapshot.json')) : null,
    inventoryManifest: snapshot.inventoryManifest ?? null,
    inventoryManifestSha256: snapshot.inventoryManifestSha256 ?? null,
    inventoryEntryCount: snapshot.inventoryEntryCount ?? null,
    mode: snapshot.mode ?? null,
    exact: snapshot.exact === true,
    baseCommit: snapshot.baseCommit ?? context.commit,
    baseTree: snapshot.baseTree ?? context.tree,
    workingTreeSha256: snapshot.workingTreeSha256 ?? context.workingTreeSha256,
    snapshotSha256: snapshot.snapshotSha256 ?? null,
    fileCount: snapshot.files ?? null,
    byteCount: snapshot.bytes ?? null,
    symlinkCount: snapshot.symlinks ?? null,
    excludedGeneratedEntries: snapshot.excludedGeneratedEntries ?? null,
    excludedUserDataEntries: snapshot.excludedUserDataEntries ?? null,
    stableDuringRun: null,
    cleanupSucceeded: null,
    reason: snapshot.ok ? null : snapshot.reason,
  }
  const project = `ragam-oss-${context.runId.slice(0, 8)}`
  const imageTag = `${context.commit?.slice(0, 12) ?? 'unknown'}-${context.runId.slice(0, 8)}`
  const scanners = {
    sast: createScannerRecord({ name: LOCK.semgrep.name, status: 'NOT_RUN' }),
    dast: createScannerRecord({ name: LOCK.zap.name, status: 'NOT_RUN' }),
    secrets: createScannerRecord({ name: LOCK.gitleaks.name, status: 'NOT_RUN' }),
    dependencies: createScannerRecord({ name: LOCK.trivy.name, status: 'NOT_RUN' }),
  }
  const functionsByKey = {
    sast: () => runSemgrep({ context, reportsDir, runDir, sourceRoot }),
    secrets: () => runGitleaks({ context, reportsDir, runDir, sourceRoot }),
    dependencies: () => runDependencies({ context, reportsDir, runDir, project, imageTag, sourceRoot }),
    dast: () => runDAST({ context, reportsDir, runDir, project, imageTag, sourceRoot }),
  }
  for (const key of requested) {
    if (!snapshot.ok) {
      scanners[key] = finishRecord(createScannerRecord({ name: scanners[key].name }), {
        status: 'BLOCKED', startedAt: now(), reason: snapshot.reason ?? 'An exact source snapshot could not be prepared; no scanner was run.',
      })
      continue
    }
    try { scanners[key] = await functionsByKey[key]() }
    catch (error) { scanners[key] = unavailableRecord(key, error) }
  }
  const snapshotStable = snapshot.ok && snapshotStillMatches(snapshot)
  context.sourceSnapshot.stableDuringRun = snapshotStable
  snapshot.stableDuringRun = snapshotStable
  let snapshotCleanupSucceeded = false
  if (snapshot.ok) {
    try { snapshotCleanupSucceeded = cleanupScanSnapshot(snapshot) } catch { snapshotCleanupSucceeded = false }
  }
  context.sourceSnapshot.cleanupSucceeded = snapshotCleanupSucceeded

  const afterScan = getSourceIdentity()
  context.afterScan = afterScan
  context.workingTreeStable = Boolean(
    context.identityAvailable && afterScan.identityAvailable
    && context.commit === afterScan.commit
    && context.tree === afterScan.tree
    && context.workingTreeSha256 === afterScan.workingTreeSha256,
  )
  context.sourceIntegrityStable = Boolean(context.workingTreeStable && snapshotStable && snapshotCleanupSucceeded)
  context.clean = Boolean(context.clean && afterScan.clean && context.sourceIntegrityStable)
  context.statusAvailable = Boolean(context.statusAvailable && afterScan.statusAvailable)
  for (const key of requested) {
    scanners[key].source = {
      commit: context.commit,
      tree: context.tree,
      workingTreeSha256: context.workingTreeSha256,
      clean: context.clean,
      stableDuringRun: context.workingTreeStable,
    }
  }
  const hashVerification = verifyReportHashes(Object.fromEntries(requested.map((key) => [key, scanners[key]])), { runDir })
  const sourceDefs = {
    sast: { key: 'sast', name: 'Semgrep Community Edition static analysis', command: 'npm run release:sast', version: scanners.sast.version },
    dast: { key: 'dast', name: 'OWASP ZAP isolated dynamic application security testing', command: 'npm run release:dast', version: scanners.dast.version },
    secrets: { key: 'secrets', name: 'Gitleaks working-tree and Git-history secret scanning', command: 'npm run release:secrets', version: scanners.secrets.version },
    dependencies: { key: 'dependencies', name: 'Trivy dependency, container and infrastructure scanning', command: 'npm run release:dependencies', version: scanners.dependencies.version },
  }
  const gates = {}
  for (const key of SCANNER_KEYS) {
    if (!requested.includes(key)) {
      gates[key] = initialGate(GATE_IDS[key], sourceDefs[key].name, false, mode)
      continue
    }
    const activeScanPerformed = key === 'dast'
      && ['web-full-active', 'api-active'].every((name) => scanners.dast.execution.runs.some((item) => item.name === name && item.executed === true && item.activeScan === true))
    const scannerFindings = key === 'dast'
      ? scanners.dast.findings.filter((finding) => finding.ruleId !== 'ragam.authz.boundary')
      : key === 'secrets'
        ? scanners.secrets.findings.filter((finding) => finding.reviewState !== 'REVIEWED')
        : scanners[key].findings
    gates[key] = updateGate(scanners[key], {
      id: GATE_IDS[key],
      name: sourceDefs[key].name,
      source: sourceDefs[key],
      hashVerification,
      context,
      evidencePath,
      findings: scannerFindings,
      activeScanRequired: key === 'dast',
      activeScanPerformed,
      blockOnAnyFinding: key === 'secrets',
    })
    if (key === 'secrets') {
      const allFindings = scanners.secrets.findings
      const reviewedCount = allFindings.filter((finding) => finding.reviewState === 'REVIEWED').length
      const unreviewedCount = allFindings.length - reviewedCount
      gates.secrets.findingSummary = summarizeFindings(allFindings)
      gates.secrets.reviewState = unreviewedCount === 0 ? (reviewedCount ? 'REVIEWED' : 'NO_FINDINGS') : 'UNREVIEWED'
      gates.secrets.details = { ...(gates.secrets.details ?? {}), reviewedCount, unreviewedCount, reviewCatalog: scanners.secrets.scope.reviewCatalog ?? null }
      gates.secrets.reason = unreviewedCount === 0
        ? (reviewedCount
          ? 'All ' + reviewedCount + ' historical Gitleaks findings matched exact-fingerprint reviews as synthetic test fixtures, documentation examples or source-hash metadata. Reviewer identity is unauthenticated; new working-tree findings or changed fingerprints remain blocking.'
          : 'Gitleaks completed with no findings in the working tree or Git history.')
        : unreviewedCount + ' Gitleaks finding(s) lack an exact-fingerprint review and remain blocking.'
    }
  }
  gates.findingReview = findingReviewGate({ requested, mode, record: scanners.sast, evidencePath })
  gates.authz = authzGate({ requested, mode, record: scanners.dast, hashVerification })
  gates.checksums = checksumGate({ requested, mode, scans: scanners, hashVerification })
  gates.sourceIntegrity = sourceIntegrityGate({ context, hashVerification })

  const completedAt = now()
  const relevantGateKeys = gateKeysForRequestedScanners(requested)
  const requestedPassed = relevantGateKeys.every((key) => gates[key].status === 'PASS')
  const evidence = evidenceForMode(mode, requested, context, scanners, gates, hashVerification, {
    runDir, reportsDir, startedAt, completedAt, project, imageTag, runnerExitCode: requestedPassed ? 0 : 1,
  })
  writeEvidence(evidencePath, evidence)
  writeSecurityStepSummary(evidence)
  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const annotation of renderSecurityFailureAnnotations(evidence)) console.log(annotation)
  }
  for (const key of requested) {
    const scan = scanners[key]
    const gate = gates[key]
    const summary = scan.findingSummary?.total ?? 0
    console.log(`${GATE_IDS[key]}: ${gate.status}; scanner=${scan.version ?? 'unavailable'}; findings=${summary}; reports=${scan.reports?.length ?? 0}`)
    if (scan.execution.reason) console.log(`  reason: ${scan.execution.reason}`)
  }
  for (const key of relevantGateKeys.filter((item) => !SCANNER_KEYS.includes(item))) {
    console.log(`${GATE_IDS[key]}: ${gates[key].status}`)
    if (gates[key].reason) console.log(`  reason: ${gates[key].reason}`)
  }
  console.log(`OSS security qualification: ${evidence.qualification.ossSecurity.status}`)
  console.log(`Evidence: ${relativeToOutput(evidencePath)}`)
  process.exitCode = requestedPassed ? 0 : 1
  return evidence
}

function usage() {
  return [
    'Usage: node scripts/release/open-source-security.mjs <sast|dast|secrets|dependencies|full>',
    'The DAST target is fixed to the isolated internal Compose service; no target URL option is supported.',
    'Set RAGAM_SECURITY_NO_DOWNLOAD=1 to refuse pinned scanner downloads and report the exact unavailable reason.',
  ].join('\n')
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage())
  } else if (args.length !== 1 || !MODES.has(args[0])) {
    console.error(usage())
    process.exitCode = 2
  } else {
    await runOpenSourceSecurity(args[0])
  }
}
