#!/usr/bin/env node
// Optional standalone company workspace. Never exposes the personal Core's owner routes.
import { mkdirSync, openSync, closeSync, writeFileSync, rmSync, readFileSync, lstatSync } from 'node:fs'
import { resolve, join, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CompanyWorkspace } from '../services/core/src/team/workspace.mjs'
import { companyCoreBridge, companyOrigin } from '../services/core/src/team/transport.mjs'
import { createCompanyServer } from '../services/core/src/team/server.mjs'

export async function startCompany({ env = process.env, recoverOwner = false, stdout = console.log } = {}) {
  if (!env.RAGAM_COMPANY_DATA_DIR || !isAbsolute(env.RAGAM_COMPANY_DATA_DIR)) throw new Error('Set RAGAM_COMPANY_DATA_DIR to an absolute, dedicated private company data directory, not a personal Core directory.')
  const dir = resolve(env.RAGAM_COMPANY_DATA_DIR), port = Number(env.RAGAM_COMPANY_PORT ?? 8795)
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('RAGAM_COMPANY_PORT must be 0–65535.')
  let allowedRoutes = []
  if (env.RAGAM_COMPANY_AI_ROUTES) {
    try { allowedRoutes = JSON.parse(env.RAGAM_COMPANY_AI_ROUTES) } catch { throw new Error('RAGAM_COMPANY_AI_ROUTES must be a JSON array of {provider, model} allowlist entries.') }
    if (!Array.isArray(allowedRoutes) || allowedRoutes.length > 50 || allowedRoutes.some(r => !r || typeof r.provider !== 'string' || !r.provider || typeof r.model !== 'string' || !r.model)) throw new Error('Invalid company AI allowlist.')
  }
  const dailyAiLimit = Number(env.RAGAM_COMPANY_AI_DAILY_LIMIT ?? 10), maxTokens = Number(env.RAGAM_COMPANY_AI_MAX_TOKENS ?? 512)
  if (!Number.isSafeInteger(dailyAiLimit) || dailyAiLimit < 1 || dailyAiLimit > 100 || !Number.isSafeInteger(maxTokens) || maxTokens < 32 || maxTokens > 2048) throw new Error('AI daily attempt limit must be 1–100; max output tokens must be 32–2048.')
  let aiKey = env.RAGAM_COMPANY_AI_KEY
  if (env.RAGAM_COMPANY_AI_KEY_FILE) {
    if (aiKey || !isAbsolute(env.RAGAM_COMPANY_AI_KEY_FILE)) throw new Error('Use only one AI key source and an absolute private key-file path.')
    const info = lstatSync(env.RAGAM_COMPANY_AI_KEY_FILE)
    if (!info.isFile() || info.size > 1024 || (info.mode & 0o007)) throw new Error('AI key file must be a small regular file with no world permissions.')
    aiKey = readFileSync(env.RAGAM_COMPANY_AI_KEY_FILE, 'utf8').trim()
  }
  if (Boolean(env.RAGAM_COMPANY_AI_CORE) !== Boolean(aiKey)) throw new Error('Set both the company AI Core origin and scoped API key, or neither.')
  const coreOrigin = env.RAGAM_COMPANY_AI_CORE ? companyOrigin(env.RAGAM_COMPANY_AI_CORE, env.RAGAM_COMPANY_AI_ALLOW_HTTP === 'true') : null
  const core = coreOrigin ? companyCoreBridge({ origin: coreOrigin, apiKey: aiKey, maxTokens }) : null
  if (allowedRoutes.length && !core || core && !allowedRoutes.length) throw new Error('AI requires both a company Core and a nonempty provider/model allowlist.')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = join(dir, '.ragam-company.lock')
  if (env.RAGAM_COMPANY_RECOVER_STALE_LOCK === 'true') {
    let stale = false
    try {
      const pid = Number(readFileSync(lock, 'utf8'))
      if (Number.isSafeInteger(pid) && pid > 0) { try { process.kill(pid, 0) } catch (error) { if (error.code === 'ESRCH') stale = true } }
    } catch (error) { if (error.code !== 'ENOENT') throw error }
    if (stale) rmSync(lock)
  }
  let fd
  try { fd = openSync(lock, 'wx', 0o600) } catch { throw new Error('Company data directory is locked. Stop its process before recovery/restart. Remove a stale lock only after confirming the process is gone.') }
  try { writeFileSync(fd, String(process.pid)) } catch (error) { rmSync(lock, { force: true }); throw error } finally { closeSync(fd) }
  let workspace, server, closed = false
  const shutdown = async () => {
    if (closed) return; closed = true
    workspace?.stopLive()
    // Drain accepted AI work before closing SQLite, avoiding late writes to a closed DB.
    try { if (server?.listening) { server.closeIdleConnections(); await new Promise(done => server.close(done)) } }
    finally { try { workspace?.close() } finally { rmSync(lock, { force: true }) } }
  }
  try {
    workspace = new CompanyWorkspace({ dir, name: env.RAGAM_COMPANY_NAME ?? 'Company workspace', core, allowedRoutes, dailyAiLimit })
    const invitation = recoverOwner ? workspace.recoverOwner() : workspace.bootstrap()
    if (invitation) {
      const path = join(dir, 'owner.invitation')
      // Do not print or write invitation tokens to logs, URLs, repository files or browser storage.
      rmSync(path, { force: true }); writeFileSync(path, invitation + '\n', { mode: 0o600, flag: 'wx' })
      stdout('Owner invitation written to owner.invitation in the private company data directory. Share securely; expires after 24 hours and works once.')
    }
    server = createCompanyServer(workspace)
    server.headersTimeout = 15000; server.requestTimeout = 20000; server.keepAliveTimeout = 5000; server.maxHeadersCount = 40
    await new Promise((done, reject) => { server.once('error', reject); server.listen(port, env.RAGAM_COMPANY_HOST || '127.0.0.1', done) })
    stdout(`Company team API listening on port ${server.address().port}. Use a company HTTPS reverse proxy or private VPN; no personal Core routes are mounted.`)
    return { server, workspace, shutdown }
  } catch (error) { await shutdown(); throw error }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startCompany({ recoverOwner: process.argv.includes('--recover-owner') }).then(({ shutdown }) => {
    for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => shutdown().then(() => process.exit(0)).catch(() => process.exit(1)))
  }).catch(() => { console.error('Company startup failed. Check the dedicated absolute data directory, process lock, port and optional AI configuration. No credentials are printed.'); process.exitCode = 1 })
}
