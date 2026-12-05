// Process-wide Node networking boundary for the dedicated local runtime process.
// This is defense in depth, not an OS sandbox for arbitrary native extensions or subprocesses.
import net from 'node:net'
import dns from 'node:dns'
import dnsPromises from 'node:dns/promises'
import dgram from 'node:dgram'
import { syncBuiltinESMExports } from 'node:module'

export function isLoopback(host) {
  const value = String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '')
  return value === 'localhost' || value === '::1' || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(value) && net.isIP(value) === 4
}
export function assertLoopback(host) {
  if (!isLoopback(host)) throw Object.assign(new Error('Strict-offline mode permits loopback destinations only.'), { code: 'offline_egress_blocked', status: 403 })
}
export function localEndpoint(value) {
  const url = new URL(value)
  assertLoopback(url.hostname)
  if (url.protocol !== 'http:' || url.username || url.password || url.search || url.hash) throw new Error('Local runtime requires an HTTP loopback URL without credentials, query or fragment.')
  return url.href.replace(/\/$/, '')
}
export function installOfflineBoundary() {
  const restores = []
  const patch = (object, key, wrap) => { const previous = object[key]; object[key] = wrap(previous); restores.unshift(() => { object[key] = previous }) }
  patch(globalThis, 'fetch', (previous) => (input, init) => {
    try { assertLoopback(new URL(input instanceof Request ? input.url : input).hostname) } catch (error) { return Promise.reject(error) }
    // Redirects cannot move a loopback request to another destination.
    return previous(input, { ...init, redirect: 'error' })
  })
  patch(net.Socket.prototype, 'connect', (previous) => function (...args) {
    const normalized = Array.isArray(args[0]) ? args[0] : args
    const options = typeof normalized[0] === 'object' ? normalized[0] : { host: typeof normalized[1] === 'string' ? normalized[1] : 'localhost' }
    if (options.path) throw Object.assign(new Error('Unix-socket egress is disabled in strict-offline mode.'), { code: 'offline_egress_blocked' })
    assertLoopback(options.host ?? options.hostname ?? 'localhost')
    // Never trust a hosts-file/DNS mapping for the special localhost name.
    if (typeof normalized[0] === 'object' && (options.host ?? options.hostname) === 'localhost') options.host = '127.0.0.1'
    else if (normalized[1] === 'localhost') normalized[1] = '127.0.0.1'
    return previous.apply(this, args)
  })
  // Stop external resolution before it can transmit a query, including direct DNS calls.
  for (const object of [dns, dnsPromises, dns.Resolver.prototype, dnsPromises.Resolver.prototype]) {
    for (const key of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse']) {
      if (typeof object[key] !== 'function') continue
      patch(object, key, (previous) => function (host, ...args) {
        if (key !== 'lookup') throw Object.assign(new Error('Direct DNS queries are disabled in strict-offline mode.'), { code: 'offline_egress_blocked' })
        assertLoopback(host)
        return previous.call(this, host === 'localhost' ? '127.0.0.1' : host, ...args)
      })
    }
  }
  // No UDP feature is required by the runtime; disabling it also closes direct DNS/QUIC bypasses.
  patch(dgram.Socket.prototype, 'send', () => function () { throw Object.assign(new Error('UDP is disabled in strict-offline mode.'), { code: 'offline_egress_blocked' }) })
  syncBuiltinESMExports()
  let restored = false
  return () => { if (!restored) { restored = true; restores.forEach((restore) => restore()); syncBuiltinESMExports() } }
}
