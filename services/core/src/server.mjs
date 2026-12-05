#!/usr/bin/env node
// Active entry: private per-person self-host. Local models are optional connectors.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isLoopback } from './shared/loopback.mjs'
import { OnlineApp } from './online/app.mjs'

function safeErrorCode(error) {
  return typeof error?.code === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(error.code) ? error.code : 'startup_failed'
}

export function parseTrustedWebOrigins(value = '') {
  if (!String(value).trim()) return []
  return [...new Set(String(value).split(',').map((item) => item.trim()).filter(Boolean).map((item) => {
    let parsed
    try { parsed = new URL(item) } catch { throw new Error('AETHERIS_TRUSTED_WEB_ORIGINS contains an invalid origin.') }
    if (parsed.protocol !== 'https:' || parsed.origin !== item || parsed.username || parsed.password) {
      throw new Error('AETHERIS_TRUSTED_WEB_ORIGINS entries must be exact HTTPS origins, without paths or wildcards.')
    }
    return parsed.origin
  }))]
}

export function parseOAuthProviderClients(value = '') {
  if (!String(value).trim()) return {}
  let parsed
  try { parsed = JSON.parse(String(value)) }
  catch { throw new Error('AETHERIS_OAUTH_PROVIDERS must be a valid JSON object.') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('AETHERIS_OAUTH_PROVIDERS must be a JSON object keyed by provider ID.')
  }
  return parsed
}

export function parseGitHubAppConfig(value = '') {
  if (!String(value).trim()) return null
  let parsed
  try { parsed = JSON.parse(String(value)) }
  catch { throw new Error('AETHERIS_GITHUB_APP must be a valid JSON object.') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('AETHERIS_GITHUB_APP must be a JSON object.')
  }
  if (typeof parsed.appId !== 'string' && typeof parsed.appId !== 'number') {
    throw new Error('AETHERIS_GITHUB_APP requires an appId.')
  }
  if (typeof parsed.privateKey !== 'string' || !parsed.privateKey.trim()) {
    throw new Error('AETHERIS_GITHUB_APP requires a privateKey.')
  }
  if (!Array.isArray(parsed.installationIds) || !parsed.installationIds.length
      || parsed.installationIds.length > 1000
      || parsed.installationIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('AETHERIS_GITHUB_APP requires an explicit list of positive installationIds.')
  }
  return {
    appId: String(parsed.appId),
    privateKey: parsed.privateKey.replace(/\\n/g, '\n'),
    installationIds: [...new Set(parsed.installationIds)],
  }
}

export async function main({ env = process.env, stdout = console.log } = {}) {
  const log = (record) => stdout(JSON.stringify({ timestamp: new Date().toISOString(), ...record }))
  let trustedWebOrigins
  try {
    trustedWebOrigins = parseTrustedWebOrigins(env.AETHERIS_TRUSTED_WEB_ORIGINS || '')
  } catch (error) {
    log({ event: 'configuration_invalid', variable: 'AETHERIS_TRUSTED_WEB_ORIGINS', errorCode: 'invalid_trusted_web_origin' })
    throw error
  }
  let providerOAuthClients
  try {
    providerOAuthClients = parseOAuthProviderClients(env.AETHERIS_OAUTH_PROVIDERS || '')
  } catch (error) {
    log({ event: 'configuration_invalid', variable: 'AETHERIS_OAUTH_PROVIDERS', errorCode: 'invalid_oauth_provider_configuration' })
    throw error
  }
  let githubApp
  try {
    githubApp = parseGitHubAppConfig(env.AETHERIS_GITHUB_APP || '')
  } catch (error) {
    log({ event: 'configuration_invalid', variable: 'AETHERIS_GITHUB_APP', errorCode: 'invalid_github_app_configuration' })
    throw error
  }

  const mode = env.AETHERIS_MODE || 'self_hosted'
  if (mode !== 'self_hosted') throw new Error('Only AETHERIS_MODE=self_hosted is supported. Hosted-account and offline startup modes have been removed. Use Provider Settings for optional local or cloud connectors.')
  if (env.AETHERIS_CORE_HOST && !isLoopback(env.AETHERIS_CORE_HOST)) throw new Error('Personal self-host must bind to a loopback host.')
  const localSingleUser = true
  const config = {
    localSingleUser,
    workspaceRoot: env.AETHERIS_WORKSPACE_ROOT || null,
    providerPublicOrigin: env.AETHERIS_PROVIDER_PUBLIC_ORIGIN?.trim() || null,
    providerOAuthClients,
    githubApp,
    googleADCEnabled: env.AETHERIS_GOOGLE_ADC_ENABLED === 'true',
    googleADCOptions: { binary: env.AETHERIS_GCLOUD_BIN?.trim() || 'gcloud' },
    entraInferenceEnabled: env.AETHERIS_ENTRA_INFERENCE_ENABLED === 'true',
    entraAzureCLIOptions: { binary: env.AETHERIS_AZURE_CLI_BIN?.trim() || 'az' },
    cloudflareAccess: {
      teamDomain: env.AETHERIS_CLOUDFLARE_ACCESS_TEAM_DOMAIN?.trim() || null,
      audience: env.AETHERIS_CLOUDFLARE_ACCESS_AUD?.trim() || null,
      accountId: env.AETHERIS_CLOUDFLARE_ACCOUNT_ID?.trim() || null,
      apiToken: env.AETHERIS_CLOUDFLARE_API_TOKEN || null,
    },
    dataDir: env.AETHERIS_ONLINE_DATA_DIR || resolve('.aetheris-data/online'),
    // Provider destinations are a separate allowlist from browser origins.
    trustedOrigins: (env.AETHERIS_TRUSTED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    trustedWebOrigins,
    secureCookie: env.AETHERIS_COOKIE_SECURE !== 'false',
    // 'strict' is the same-origin default for the Docker-served web app. Use 'none'
    // only for a genuinely cross-site embedded deployment; OnlineApp requires Secure.
    cookieSameSite: (env.AETHERIS_COOKIE_SAMESITE || 'strict').trim().toLowerCase(),

  }
  let app
  try {
    app = new OnlineApp({
      ...config,
      timeoutMs: Number(env.AETHERIS_ONLINE_TIMEOUT_MS || 120_000),
      logger: (record) => log(record),
    })
  } catch (error) {
    log({ event: 'core_startup_failed', stage: 'initialize', errorCode: safeErrorCode(error) })
    throw error
  }
  const server = app.server()
  // Render (and other managed web hosts) inject PORT. AETHERIS_CORE_PORT remains the
  // explicit override for local installs; PORT is the deployment-platform fallback.
  const port = Number(env.AETHERIS_CORE_PORT || env.PORT || 8790), host = env.AETHERIS_CORE_HOST || '127.0.0.1'
  try {
    await new Promise((done, reject) => { server.once('error', reject); server.listen(port, host, done) })
  } catch (error) {
    app.close()
    log({ event: 'core_startup_failed', stage: 'listen', errorCode: safeErrorCode(error) })
    throw error
  }
  log({ event: 'core_started', host, port: server.address().port, dataDir: config.dataDir, nodeVersion: process.versions.node })
  stdout(`Aetheris personal self-host API listening on ${host}:${server.address().port}`)
  stdout(`  data dir   ${config.dataDir}`)
  stdout('  access     single-user workspace, localhost only; no account or email login')
  stdout('Configure your own cloud or local-model connector in Provider Settings. No model downloads, provider substitution or external requests are approved automatically.')
  let closed = false
  const shutdown = async () => {
    if (closed) return
    closed = true
    log({ event: 'core_shutdown_started' })
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
    app.close()
    log({ event: 'core_shutdown_complete' })
  }
  return { app, server, config, shutdown, exitCode: 0 }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const running = await main()
  let stopping = false
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { if (stopping) return; stopping = true; await running.shutdown(); process.exit(0) })
}
