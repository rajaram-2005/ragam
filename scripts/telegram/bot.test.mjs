import test from 'node:test'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BotError, createTelegramClient } from './client.mjs'
import { openBotState } from './state.mjs'
import { botConfig, checkBot, createRateLimiter, processUpdates, runBot, validatedUpdates } from './bot.mjs'
import { BOT_PRIVACY, createReply } from './replies.mjs'
import { ENQUIRY_FAQ } from '../../apps/web/src/enquiry-faq.js'

// Synthetic, assembled test material only. No real credential or live endpoint.
const token = ['123456', 'A'.repeat(35)].join(':')
const env = { RAGAM_TELEGRAM_ENABLED: 'true', TELEGRAM_BOT_TOKEN: token, RAGAM_TELEGRAM_BOT_USERNAME: 'ExampleSupportBot' }
const config = () => botConfig(env)
const bot = { id: 123456, is_bot: true, username: 'ExampleSupportBot' }
function memoryState(initial = null) {
  let value = initial, closed = false
  return { current: () => value, initialize: (botId, nextUpdate) => { value = { botId, nextUpdate } }, claim: id => { if (!value || id < value.nextUpdate) return false; value = { ...value, nextUpdate: id + 1 }; return true }, close: () => { closed = true }, get closed() { return closed } }
}
const update = (id, text = 'Do I need a VPN?', chatId = 42) => ({ update_id: id, message: { text, chat: { id: chatId, type: 'private' }, from: { id: chatId, is_bot: false } } })
function temporary(t) { const dir = mkdtempSync(join(tmpdir(), 'ragam-telegram-test-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }

test('startup is explicit, needs a private token and expected public bot identity', () => {
  assert.throws(() => botConfig({}), { code: 'set_RAGAM_TELEGRAM_ENABLED_true_to_start' })
  assert.throws(() => botConfig({ ...env, TELEGRAM_BOT_TOKEN: '' }), /rotated_TELEGRAM/)
  assert.throws(() => botConfig({ ...env, RAGAM_TELEGRAM_BOT_USERNAME: '@bad/name' }))
  assert.throws(() => botConfig({ ...env, RAGAM_TELEGRAM_OWNER_USERNAME: 'https://evil.invalid' }))
  assert.throws(() => botConfig({ ...env, RAGAM_TELEGRAM_DATA_DIR: 'relative' }))
  assert.equal(config().ownerUsername, 'ramkpraja05')
  assert.equal(botConfig({ ...env, RAGAM_TELEGRAM_BOT_USERNAME: undefined }).expectedUsername, 'klyvaron_bot')
  assert.equal(config().processBacklog, false)
})
test('client only permits pinned Telegram methods, POST, no redirects, and a bounded timeout', async () => {
  const api = createTelegramClient(token, { fetchImpl: async (url, init) => {
    assert.equal(new URL(url).origin, 'https://api.telegram.org')
    assert.ok(new URL(url).pathname.endsWith('/getMe'))
    assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error'); assert.ok(init.signal)
    return new Response(JSON.stringify({ ok: true, result: bot }))
  } })
  assert.equal((await api('getMe')).username, bot.username)
  await assert.rejects(api('deleteWebhook'), { code: 'unsupported_bot_method' })
  assert.throws(() => createTelegramClient('invalid'))
})
test('transport/vendor/JSON errors never expose token URLs or raw descriptions', async () => {
  for (const fetchImpl of [async () => { throw Error(`PRIVATE_TRANSPORT_${token}`) }, async () => new Response('bad-json'), async () => new Response(JSON.stringify({ ok: false, description: `PRIVATE_VENDOR_${token}` }), { status: 500 })]) {
    await assert.rejects(createTelegramClient(token, { fetchImpl })('getMe'), error => !error.message.includes(token) && !error.stack.includes('PRIVATE_'))
  }
})
test('HTTP authentication, conflict and retry_after are typed and bounded', async () => {
  for (const [status, code] of [[401, 'telegram_unauthorized'], [409, 'telegram_poll_conflict'], [429, 'telegram_rate_limited']]) {
    const api = createTelegramClient(token, { fetchImpl: async () => new Response(JSON.stringify({ ok: false, error_code: status, parameters: { retry_after: 999999 } }), { status }) })
    await assert.rejects(api('getMe'), error => error.code === code && (status !== 429 || error.retryAfter === 300))
  }
})
test('oversized response bodies are rejected even without a length header', async () => {
  for (const response of [() => new Response('x', { headers: { 'content-length': '2097152' } }), () => new Response('x'.repeat(1_048_577))]) await assert.rejects(createTelegramClient(token, { fetchImpl: async () => response() })('getUpdates'), { code: 'telegram_response_too_large' })
})
test('in-flight HTTP is cancellable with a sanitized stop error', async () => {
  const stop = new AbortController()
  const api = createTelegramClient(token, { fetchImpl: async (_url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Error('PRIVATE_ABORT_URL')), { once: true })) })
  const pending = api('getUpdates', {}, { signal: stop.signal }); stop.abort()
  await assert.rejects(pending, { code: 'bot_stopped' })
})
test('all reviewed product topics and commands produce bounded plain-text answers', () => {
  for (const topic of ENQUIRY_FAQ) {
    const reply = createReply(`/topic ${topic.id}`, 'ramkpraja05', bot.username)
    assert.match(reply, /automated product FAQ/); assert.match(reply, /Reviewed sources/)
    assert.ok(reply.length < 3900, topic.id)
  }
  assert.ok(createReply('/start', 'ramkpraja05', bot.username).length < 3900)
  assert.match(createReply('/topics', 'ramkpraja05', bot.username), /\/topic backup/)
  assert.match(createReply('/privacy', 'ramkpraja05', bot.username), /Telegram has its own retention/)
  assert.match(createReply('/clear', 'ramkpraja05', bot.username), /does not delete Telegram/)
  assert.match(createReply('/owner', 'ramkpraja05', bot.username), /https:\/\/t.me\/ramkpraja05/)
  assert.equal(createReply('/start@AnotherBot', 'ramkpraja05', bot.username), null)
  assert.match(createReply('/bogus', 'ramkpraja05', bot.username), /Unknown command/)
})
test('unknown policy, sensitive inputs, ambiguous topics and media fail safely without echo', () => {
  assert.match(createReply('Promise a refund', 'ramkpraja05', bot.username), /do not have an approved answer/)
  assert.match(createReply('Image generation costs?', 'ramkpraja05', bot.username), /\/topic media/)
  assert.match(createReply(undefined, 'ramkpraja05', bot.username), /Attachments are not downloaded/)
  const secret = 'password=DO_NOT_ECHO_THIS'
  assert.ok(!createReply(secret, 'ramkpraja05', bot.username).includes(secret))
  assert.ok(!createReply('<script>alert(1)</script>', 'ramkpraja05', bot.username).includes('<script>'))
  assert.match(BOT_PRIVACY, /No access to your private Ragam workspace/)
})
test('checkpoint persists only bot identity/update offset and locks one process', t => {
  const dir = temporary(t), state = openBotState(dir)
  state.initialize(bot.id, 5)
  assert.equal(state.claim(4), false); assert.equal(state.claim(5), true)
  assert.throws(() => openBotState(dir), { code: 'bot_state_unavailable_or_locked' })
  state.close()
  assert.equal(existsSync(join(dir, '.telegram-bot.lock')), false)
  const reopened = openBotState(dir)
  assert.deepEqual({ ...reopened.current() }, { botId: bot.id, nextUpdate: 6 }); reopened.close()
  assert.ok(!readFileSync(join(dir, 'checkpoint.sqlite')).includes(Buffer.from(token)))
})
test('checkpoint refuses repository directories and malformed IDs', t => {
  assert.throws(() => openBotState(fileURLToPath(new URL('../../', import.meta.url))), { code: 'bot_data_directory_must_be_outside_repository' })
  const state = openBotState(temporary(t))
  try {
    assert.throws(() => state.initialize(-1, 0))
    state.initialize(bot.id, 0)
    for (const id of [-1, 0.1, NaN, Number.MAX_SAFE_INTEGER]) assert.throws(() => state.claim(id))
  } finally { state.close() }
})
test('rate limits bound per-chat, global and total RAM records with expiry', () => {
  let time = 1000
  const allow = createRateLimiter({ now: () => time, maxChats: 2 })
  for (let i = 0; i < 6; i++) assert.equal(allow(1), true)
  assert.equal(allow(1), false); assert.equal(allow(2), true); assert.equal(allow(3), false)
  time += 60_000; assert.equal(allow(3), true)
  const global = createRateLimiter({ now: () => time })
  for (let id = 1; id <= 20; id++) assert.equal(global(id), true)
  assert.equal(global(21), false); time += 1000; assert.equal(global(21), true)
  allow.close(); global.close(); assert.equal(allow(4), false)
})
test('sorted/deduplicated private human enquiries are claimed before sends', async () => {
  const state = memoryState({ botId: bot.id, nextUpdate: 0 }), sent = []
  const summary = await processUpdates([update(3), update(2), update(2)], { state, api: async (method, body) => { assert.equal(method, 'sendMessage'); assert.ok(state.current().nextUpdate >= 3); assert.equal(body.parse_mode, undefined); assert.equal(body.reply_parameters, undefined); assert.equal(body.link_preview_options.is_disabled, true); sent.push(body) }, allow: () => true, bot, config: config() })
  assert.deepEqual(summary, { sent: 2, skipped: 1, failed: 0 }); assert.equal(sent.length, 2)
})
test('groups, edited/channel posts, bot senders and rate-denied chats never reply', async () => {
  const group = update(1); group.message.chat.type = 'group'
  const robot = update(2); robot.message.from.is_bot = true
  const mismatched = update(3); mismatched.message.from.id = 99
  const summary = await processUpdates([group, robot, mismatched, { update_id: 4, edited_message: update(4).message }, { update_id: 5, channel_post: {} }, update(6)], { state: memoryState({ botId: bot.id, nextUpdate: 0 }), api: async () => assert.fail('must not send'), allow: () => false, bot, config: config() })
  assert.equal(summary.skipped, 6)
})
test('uncertain send failures are not automatically retried after restart/replay', async () => {
  const state = memoryState({ botId: bot.id, nextUpdate: 0 }); let sends = 0
  const context = { state, api: async () => { sends++; throw new BotError('telegram_transport_failed') }, allow: () => true, bot, config: config() }
  assert.equal((await processUpdates([update(1)], context)).failed, 1)
  assert.equal((await processUpdates([update(1)], context)).skipped, 1)
  assert.equal(sends, 1)
})
test('batch validation rejects malformed/oversized updates before any checkpoint claim', () => {
  for (const batch of [{}, [null], [{ update_id: -1 }], Array.from({ length: 26 }, () => update(1))]) assert.throws(() => validatedUpdates(batch))
})
test('startup verifies identity/webhook and skips old backlog by default without deleting a webhook', async () => {
  const state = memoryState(), stop = new AbortController(), offsets = [], methods = []
  await runBot(config(), { stateFactory: () => state, signal: stop.signal, wait: async () => {}, log() {}, api: async (method, body) => {
    methods.push(method)
    if (method === 'getMe') return bot
    if (method === 'getWebhookInfo') return { url: '' }
    assert.equal(method, 'getUpdates'); offsets.push(body.offset)
    if (body.offset === -1) return [update(90)]
    stop.abort(); return []
  } })
  assert.deepEqual(offsets, [-1, 91]); assert.equal(state.closed, true)
  assert.ok(!methods.includes('deleteWebhook')); assert.ok(!methods.includes('sendMessage'))
})
test('wrong identity, existing webhook, or another bot checkpoint fail closed and release state', async () => {
  const calls = []
  const checked = await checkBot(config(), { api: async method => { calls.push(method); return method === 'getMe' ? bot : { url: '' } } })
  assert.deepEqual(checked, { id: bot.id, username: bot.username })
  assert.deepEqual(calls, ['getMe', 'getWebhookInfo'], 'preflight must not poll, send, change state or alter profile/webhook')
  for (const scenario of ['identity', 'webhook', 'checkpoint']) {
    const state = memoryState(scenario === 'checkpoint' ? { botId: 99, nextUpdate: 5 } : null)
    await assert.rejects(runBot(config(), { stateFactory: () => state, log() {}, api: async method => {
      if (method === 'getMe') return { ...bot, username: scenario === 'identity' ? 'WrongBot' : bot.username }
      if (method === 'getWebhookInfo') return { url: 'https://existing.invalid/webhook' }
      assert.fail('must not poll or send')
    } }))
    assert.equal(state.closed, true)
  }
})
test('rate-limited polling backs off, retains offset and shuts down cleanly', async () => {
  const state = memoryState({ botId: bot.id, nextUpdate: 123 }), stop = new AbortController(), delays = []
  await runBot(config(), { stateFactory: () => state, signal: stop.signal, log() {}, wait: async ms => { delays.push(ms); stop.abort() }, api: async method => {
    if (method === 'getMe') return bot
    if (method === 'getWebhookInfo') return { url: '' }
    throw new BotError('telegram_rate_limited', 42)
  } })
  assert.deepEqual(delays, [42000]); assert.equal(state.current().nextUpdate, 123); assert.equal(state.closed, true)
})

test('full polling/reply lifecycle runs against an isolated HTTP service, never Telegram', async t => {
  const bot = { id: 123456, is_bot: true, username: 'klyvaron_bot', first_name: 'Ragam' }
  const stop = new AbortController(), received = []
  const server = createServer(async (req, res) => {
    let input = ''
    for await (const chunk of req) input += chunk
    const body = JSON.parse(input)
    received.push({ path: req.url, body })
    const result = req.url === '/getMe' ? bot : req.url === '/getWebhookInfo' ? { url: '' }
      : req.url === '/getUpdates' ? [update(777, '/topic backup')] : { message_id: 888 }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  const origin = `http://127.0.0.1:${server.address().port}`
  const client = createTelegramClient(token, { fetchImpl: (url, init) => {
    assert.equal(new URL(url).hostname, 'api.telegram.org')
    return fetch(`${origin}/${new URL(url).pathname.split('/').at(-1)}`, init)
  } })
  const dir = temporary(t)
  await runBot({ ...config(), expectedUsername: 'klyvaron_bot', dataDir: dir, processBacklog: true }, { signal: stop.signal, log() {}, api: async (method, body, options) => {
    const result = await client(method, body, options)
    if (method === 'sendMessage') stop.abort()
    return result
  } })
  const send = received.find(call => call.path === '/sendMessage')
  assert.equal(send.body.chat_id, 42)
  assert.match(send.body.text, /Encrypt backups/)
  assert.match(send.body.text, /https:\/\/t.me\/ramkpraja05/)
  assert.equal(send.body.parse_mode, undefined)
  const state = openBotState(dir)
  assert.equal(state.current().nextUpdate, 778); state.close()
  assert.ok(!readFileSync(join(dir, 'checkpoint.sqlite')).includes(Buffer.from('/topic backup')))
})
