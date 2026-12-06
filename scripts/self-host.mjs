#!/usr/bin/env node
// Independent per-person workspace. Never a public listener or shared SaaS.
import { existsSync, mkdirSync, openSync, closeSync, writeFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, isAbsolute, win32, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { main } from '../services/core/src/server.mjs'
import { createLocalWebServer, listenLoopback } from '../apps/desktop/local-server.mjs'

export function personalDataDir({ env = process.env, platform = process.platform, home = homedir() } = {}) {
  if (env.RAGAM_SELF_HOST_DATA_DIR) {
    if (!isAbsolute(env.RAGAM_SELF_HOST_DATA_DIR)) throw new Error('RAGAM_SELF_HOST_DATA_DIR must be an absolute private directory.')
    return resolve(env.RAGAM_SELF_HOST_DATA_DIR)
  }
  const path = platform === 'win32' ? win32 : posix
  const base = platform === 'win32' ? env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
      : env.XDG_DATA_HOME || path.join(home, '.local', 'share')
  if (!path.isAbsolute(base)) throw new Error('The operating-system data directory must be absolute.')
  return path.join(base, 'Ragam', 'self-host', 'connectors')
}

export async function startSelfHost({ env = process.env, webRoot = fileURLToPath(new URL('../apps/web/dist', import.meta.url)), stdout = console.log } = {}) {
  if (!existsSync(join(webRoot, 'index.html'))) throw new Error('Built UI is missing. Run npm ci --prefix apps/web, then npm run self-host.')
  const dataDir = personalDataDir({ env })
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const lock = join(dataDir, '.ragam-self-host.lock')
  let fd
  try { fd = openSync(lock, 'wx', 0o600) } catch (error) {
    if (error.code === 'EEXIST') throw new Error('This workspace is already running or was not closed cleanly. Stop its Ragam process first. After a crash, remove .ragam-self-host.lock from the private data directory only after confirming no instance is using it.')
    throw error
  }
  try { writeFileSync(fd, JSON.stringify({ pid: process.pid }) + '\n') } catch (error) { rmSync(lock, { force: true }); throw error } finally { closeSync(fd) }
  let core, web, closed = false
  const shutdown = async () => {
    if (closed) return
    closed = true
    try {
      if (web) { web.closeAllConnections(); await new Promise((done) => web.close(done)) }
    } finally {
      try { await core?.shutdown() } finally { rmSync(lock, { force: true }) }
    }
  }
  try {
    core = await main({ env: {
      ...env,
      // The private single-user guard and both loopback listeners are mandatory.
      AETHERIS_MODE: 'self_hosted',
      AETHERIS_LOCAL_SINGLE_USER: 'true', AETHERIS_CORE_HOST: '127.0.0.1', AETHERIS_CORE_PORT: '0',
      AETHERIS_ONLINE_DATA_DIR: dataDir,
      AETHERIS_TRUSTED_WEB_ORIGINS: '', AETHERIS_PROVIDER_PUBLIC_ORIGIN: '',
      AETHERIS_ALLOW_ACCOUNT_REGISTRATION: 'false', AETHERIS_PRINT_RESET_CODES: 'false',
      AETHERIS_COOKIE_SECURE: 'false', AETHERIS_COOKIE_SAMESITE: 'strict',
    }, stdout: () => {} })
    web = createLocalWebServer(webRoot, core.server.address().port)
    const port = await listenLoopback(web)
    const url = `http://127.0.0.1:${port}`
    stdout(`Ragam private self-host: ${url}`)
    stdout('Personal connectors: use your own cloud account or optional downloaded models through a local runtime. No offline mode.')
    stdout(`Private data: ${dataDir}`)
    stdout('No Ragam account, central server, Supabase or Vercel is required. Press Ctrl+C to stop; data is retained.')
    return { url, dataDir, core, web, shutdown }
  } catch (error) { await shutdown(); throw error }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.length) throw new Error('Usage: node scripts/self-host.mjs. Offline mode and public/LAN binding are unsupported.')
  const running = await startSelfHost()
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { running.shutdown().then(() => process.exit(0), () => process.exit(1)) })
}
