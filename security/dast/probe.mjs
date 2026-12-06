
const base = process.env.RAGAM_DAST_BASE_URL
if (base !== 'http://edge:8080') {
  console.log(`RAGAM_DAST_PROBE_JSON=${JSON.stringify({ schema: 'ragam-dast-authz-probes/1', probes: [], fatal: 'refused_non_local_target' })}`)
  process.exit(2)
}
const origin = 'http://localhost:8080'
const probes = []

async function request(method, path, { body, authorization, csrf = true, requestOrigin = origin } = {}) {
  const headers = {
    accept: 'application/json',
    origin: requestOrigin,
    ...(csrf ? { 'x-aetheris-request': '1' } : {}),
  }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (authorization) headers.authorization = authorization
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  })
  let data = null
  try { data = await response.json() } catch { /* response body is never copied into evidence */ }
  const errorCode = typeof data?.error === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(data.error) ? data.error : null
  return { status: response.status, errorCode, data, setCookie: response.headers.get('set-cookie') ?? '' }
}

function record({ id, method, path, expectedStatus, result, predicate = null, expectedAuthenticated, expectedRole }) {
  const actualAuthenticated = typeof result.data?.authenticated === 'boolean' ? result.data.authenticated : null
  const actualRole = ['owner', 'member'].includes(result.data?.account?.role) ? result.data.account.role : null
  const passed = result.status === expectedStatus
    && (expectedAuthenticated === undefined || actualAuthenticated === expectedAuthenticated)
    && (expectedRole === undefined || actualRole === expectedRole)
    && (!predicate || predicate(result))
  probes.push({
    id,
    method,
    path,
    expectedStatus,
    actualStatus: result.status,
    actualErrorCode: result.errorCode,
    ...(expectedAuthenticated === undefined ? {} : { expectedAuthenticated, actualAuthenticated }),
    ...(expectedRole === undefined ? {} : { expectedRole, actualRole }),
    passed,
  })
  return passed
}

const specs = {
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
}
async function main() {
  for (const [id, spec] of Object.entries(specs)) {
    const options = spec.method === 'GET' ? {} : { body: {} }
    if (id.startsWith('invalid-bearer-')) options.authorization = 'Bearer ragam_invalid_fixture'
    if (id.startsWith('cross-origin-')) options.requestOrigin = 'https://attacker.invalid'
    if (id.startsWith('missing-csrf-')) options.csrf = false
    if (id === 'scoped-key-cannot-administer') {
      const issued = await request('POST', '/api/api-keys', { body: { label: 'Ephemeral DAST fixture', scopes: ['usage.read'] } })
      if (issued.status !== 201 || typeof issued.data?.secret !== 'string') throw Error('Fixture key setup failed')
      options.authorization = `Bearer ${issued.data.secret}`
    }
    const result = await request(spec.method, spec.path, options)
    record({ id, ...spec, result,
      ...(id === 'personal-workspace-identity' ? { predicate: value => value.data?.mode === 'local' && !value.setCookie && !('email' in value.data.account) } : {}),
    })
  }
  console.log(`RAGAM_DAST_PROBE_JSON=${JSON.stringify({ schema: 'ragam-dast-authz-probes/1', target: base, generatedAt: new Date().toISOString(), probes })}`)
  if (probes.some(probe => !probe.passed)) process.exitCode = 1
}

main().catch(() => {
  const report = {
    schema: 'ragam-dast-authz-probes/1',
    target: base,
    generatedAt: new Date().toISOString(),
    probes,
    fatal: 'A local request failed before all authentication/authorization boundaries could be checked; raw exception details withheld.',
  }
  console.log(`RAGAM_DAST_PROBE_JSON=${JSON.stringify(report)}`)
  process.exitCode = 1
})
