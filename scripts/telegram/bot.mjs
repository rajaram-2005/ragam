#!/usr/bin/env node
// Explicitly started on the owner's machine only. No inbound listener, Core
// integration, provider credentials, workspace access or live calls on import.
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { BotError, createTelegramClient } from './client.mjs'
import { openBotState } from './state.mjs'
import { createReply } from './replies.mjs'

const username = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value)
export function botConfig(env = process.env) {
  if (env.RAGAM_TELEGRAM_ENABLED !== 'true') throw new BotError('set_RAGAM_TELEGRAM_ENABLED_true_to_start')
  const token = env.TELEGRAM_BOT_TOKEN
  if (typeof token !== 'string' || !/^[1-9][0-9]{4,19}:[A-Za-z0-9_-]{30,80}$/.test(token)) throw new BotError('configure_a_rotated_TELEGRAM_BOT_TOKEN_privately')
  const ownerUsername = env.RAGAM_TELEGRAM_OWNER_USERNAME ?? 'ramkpraja05'
  const expectedUsername = env.RAGAM_TELEGRAM_BOT_USERNAME
  if (!username(ownerUsername) || !username(expectedUsername)) throw new BotError('configure_public_owner_and_expected_bot_usernames_without_at')
  const dataDir = env.RAGAM_TELEGRAM_DATA_DIR ?? join(homedir(), '.ragam-telegram-bot')
  if (!isAbsolute(dataDir)) throw new BotError('bot_data_directory_must_be_absolute')
  return { token, ownerUsername, expectedUsername, dataDir, processBacklog: env.RAGAM_TELEGRAM_PROCESS_BACKLOG === 'true' }
}

export function createRateLimiter({ now = Date.now, maxChats = 2000 } = {}) {
  const chats = new Map()
  let second = 0, count = 0, closed = false
  const prune = () => { for (const [id, entry] of chats) if (entry.expires <= now()) chats.delete(id) }
  const cleanup = setInterval(prune, 60_000)
  cleanup.unref()
  const allow = chatId => {
    if (closed) return false
    const time = now()
    prune()
    if (time >= second + 1000) { second = time; count = 0 }
    if (count >= 20) return false
    let entry = chats.get(chatId)
    if (!entry) {
      if (chats.size >= maxChats) return false
      entry = { count: 0, expires: time + 60_000 }; chats.set(chatId, entry)
    }
    if (entry.count >= 6) return false
    entry.count++; count++
    return true
  }
  allow.close = () => { closed = true; clearInterval(cleanup); chats.clear() }
  return allow
}
export function validatedUpdates(value) {
  if (!Array.isArray(value) || value.length > 25 || value.some(update => !update || !Number.isSafeInteger(update.update_id) || update.update_id < 0 || update.update_id >= Number.MAX_SAFE_INTEGER)) throw new BotError('invalid_telegram_update_batch')
  return [...value].sort((a, b) => a.update_id - b.update_id)
}
export async function processUpdates(updates, { state, api, allow, bot, config, signal }) {
  const result = { sent: 0, skipped: 0, failed: 0 }
  for (const update of validatedUpdates(updates)) {
    if (signal?.aborted) break
    if (!state.claim(update.update_id)) { result.skipped++; continue }
    const message = update.message
    if (!message || message.chat?.type !== 'private' || !Number.isSafeInteger(message.chat.id) || message.chat.id <= 0 || !Number.isSafeInteger(message.from?.id) || message.from.id !== message.chat.id || message.from.is_bot !== false || !allow(message.chat.id)) { result.skipped++; continue }
    const reply = createReply(message.text, config.ownerUsername, bot.username)
    if (!reply) { result.skipped++; continue }
    const text = reply.length > 3900 ? reply.slice(0, 3850).replace(/[\uD800-\uDBFF]$/, '') + '\nUse /topics for more.' : reply
    try {
      await api('sendMessage', { chat_id: message.chat.id, text, link_preview_options: { is_disabled: true } }, { signal })
      result.sent++
    } catch (error) {
      result.failed++
      // No automatic resend after an ambiguous send failure. Checkpoint already
      // claimed; the user can ask again. Authentication/conflict/rate errors stop
      // processing the batch rather than hammering Telegram.
      if (error instanceof BotError && ['telegram_unauthorized', 'telegram_poll_conflict', 'telegram_rate_limited', 'bot_stopped'].includes(error.code)) throw error
    }
  }
  return result
}

export async function runBot(config, { api = createTelegramClient(config.token), stateFactory = openBotState, signal, wait = (ms, stop) => sleep(ms, undefined, { signal: stop }), log = console.log } = {}) {
  const state = stateFactory(config.dataDir)
  let allow
  try {
    const bot = await api('getMe', {}, { signal })
    if (!bot || bot.is_bot !== true || !Number.isSafeInteger(bot.id) || bot.id <= 0 || !username(bot.username) || bot.username.toLowerCase() !== config.expectedUsername.toLowerCase()) throw new BotError('telegram_bot_identity_mismatch')
    if (state.current() && state.current().botId !== bot.id) throw new BotError('checkpoint_belongs_to_another_bot_use_separate_directory')
    const webhook = await api('getWebhookInfo', {}, { signal })
    if (!webhook || typeof webhook.url !== 'string') throw new BotError('telegram_invalid_webhook_status')
    if (webhook.url) throw new BotError('existing_webhook_detected_not_modified')
    if (!state.current()) {
      // Default first start discards pending updates to avoid a surprise reply
      // burst. Opting into backlog is explicit; restarts always use checkpoint.
      let offset = 0
      if (!config.processBacklog) {
        const latest = validatedUpdates(await api('getUpdates', { offset: -1, limit: 1, timeout: 0, allowed_updates: ['message'] }, { signal }))
        if (latest.length) offset = latest.at(-1).update_id + 1
      }
      state.initialize(bot.id, offset)
    }
    log('Telegram FAQ service ready. No private workspace access; press Ctrl+C to stop.')
    allow = createRateLimiter()
    let failures = 0
    while (!signal?.aborted) {
      try {
        const updates = await api('getUpdates', { offset: state.current().nextUpdate, limit: 25, timeout: 25, allowed_updates: ['message'] }, { signal })
        const summary = await processUpdates(updates, { state, api, allow, bot, config, signal })
        if (summary.failed) log('Some replies were not confirmed; not retried automatically. Users may ask again.')
        failures = 0
        // Also bounds an abnormal immediately-empty response loop.
        await wait(250, signal)
      } catch (error) {
        if (signal?.aborted || error?.code === 'bot_stopped') break
        if (!(error instanceof BotError) || ['telegram_unauthorized', 'telegram_poll_conflict', 'invalid_telegram_update_batch'].includes(error.code)) throw new BotError(error instanceof BotError ? error.code : 'bot_processing_failed')
        failures++
        const delay = error.code === 'telegram_rate_limited' ? error.retryAfter * 1000 : Math.min(60_000, 1000 * 2 ** Math.min(failures, 6))
        log('Telegram temporarily unavailable or rate limited; backing off. No message content is logged.')
        await wait(delay, signal)
      }
    }
  } finally { try { allow?.close() } finally { state.close() } }
}

async function main() {
  if (process.argv.slice(2).join(' ') === '--help') {
    console.log('Owner-only Telegram FAQ service. Configure a ROTATED TELEGRAM_BOT_TOKEN privately, RAGAM_TELEGRAM_ENABLED=true and RAGAM_TELEGRAM_BOT_USERNAME (public username without @). Optional: RAGAM_TELEGRAM_OWNER_USERNAME, RAGAM_TELEGRAM_DATA_DIR, RAGAM_TELEGRAM_PROCESS_BACKLOG=true. Run npm run telegram:bot. See docs/telegram-enquiry-bot.md. Never pass a token as a command-line argument.')
    return
  }
  if (process.argv.length !== 2) throw new BotError('unsupported_bot_arguments_use_environment_not_cli_secrets')
  const config = botConfig()
  const stop = new AbortController()
  const shutdown = () => stop.abort()
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown)
  try { await runBot(config, { signal: stop.signal }) }
  finally { process.removeListener('SIGINT', shutdown); process.removeListener('SIGTERM', shutdown) }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => {
  // Never print exception objects/stacks: a transport may embed the token URL.
  if (['AbortError', 'bot_stopped'].includes(error?.name) || error?.code === 'bot_stopped') return
  console.error(error instanceof BotError ? error.code : 'telegram_bot_failed_no_sensitive_details_logged')
  process.exitCode = 1
})
