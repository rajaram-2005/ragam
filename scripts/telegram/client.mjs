// Owner-side only. Telegram requires the secret in its URL path: never log URLs,
// Response objects, vendor descriptions or raw exceptions from this client.
export class BotError extends Error {
  constructor(code, retryAfter = 0) { super(code); this.name = 'BotError'; this.code = code; this.retryAfter = retryAfter }
}
const METHODS = new Set(['getMe', 'getWebhookInfo', 'getUpdates', 'sendMessage'])
export function createTelegramClient(token, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof token !== 'string' || !/^[1-9][0-9]{4,19}:[A-Za-z0-9_-]{30,80}$/.test(token)) throw new BotError('invalid_bot_token_configuration')
  return async (method, body = {}, { signal } = {}) => {
    if (!METHODS.has(method)) throw new BotError('unsupported_bot_method')
    const timeout = AbortSignal.timeout(method === 'getUpdates' ? 40_000 : 15_000)
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      if (Number(response.headers.get('content-length')) > 1_048_576) { await response.body?.cancel(); throw new BotError('telegram_response_too_large') }
      if (!response.body) throw new BotError('telegram_invalid_response')
      const reader = response.body.getReader(), chunks = []
      let bytes = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > 1_048_576) { await reader.cancel(); throw new BotError('telegram_response_too_large') }
          chunks.push(Buffer.from(value))
        }
      } finally { reader.releaseLock() }
      let data
      try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new BotError('telegram_invalid_response') }
      if (response.status === 401 || data.error_code === 401) throw new BotError('telegram_unauthorized')
      if (response.status === 409 || data.error_code === 409) throw new BotError('telegram_poll_conflict')
      if (response.status === 429 || data.error_code === 429) {
        const delay = data.parameters?.retry_after
        throw new BotError('telegram_rate_limited', Number.isSafeInteger(delay) ? Math.min(300, Math.max(1, delay)) : 30)
      }
      if (!response.ok || data.ok !== true) throw new BotError('telegram_request_failed')
      return data.result
    } catch (error) {
      if (error instanceof BotError) throw error
      if (signal?.aborted) throw new BotError('bot_stopped')
      throw new BotError('telegram_transport_failed')
    }
  }
}
