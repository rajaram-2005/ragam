// Generate a sanitized parity manifest for the Node and Python secret redactors.
//
// The parity tests build ephemeral credential-shaped probes at runtime so no
// synthetic token, JWT, private-key block, or connection string is committed.
//
//   node scripts/generate-redaction-parity-fixture.mjs > tests/fixtures/redaction-parity.json
//
// The normal output contains only pattern names and redacted-length metadata. The
// test suite passes --include-probes and captures the ephemeral inputs in memory;
// never redirect that mode into a tracked file or CI log.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { redactSecrets } from '../../core/src/policy/classify.mjs'

const hex = (size = 16) => randomBytes(size).toString('hex')
const base64url = (size = 24) => randomBytes(size).toString('base64url')
const syntheticToken = (...parts) => [...parts, hex(16)].join('-')
const jwt = () => [
  Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: hex(12) })).toString('base64url'),
  base64url(32),
].join('.')

const PROBE_FACTORIES = [
  ['openai_style_key', () => `export const KEY = "${syntheticToken('sk', 'proj')}"`],
  ['anthropic_style_key', () => `ANTHROPIC_KEY=${[ 'sk', 'ant', 'api03', hex(12) ].join('-')}`],
  ['github_token', () => `git remote set-url origin https://${['gh', 'p'].join('')}_${hex(18)}@github.com`],
  ['aws_access_key_id', () => `aws_access_key_id = ${['AK', 'IA'].join('')}${hex(8).toUpperCase()}`],
  ['google_api_key', () => `maps key ${['AI', 'za'].join('')}${base64url(24)}`],
  ['slack_token', () => `slack bot token ${['xo', 'xb'].join('')}-${hex(6)}-${hex(8)}`],
  ['stripe_key', () => `const stripe = require("stripe")("${['sk', 'live', hex(12)].join('_')}")`],
  ['private_key_block', () => {
    const boundary = '-'.repeat(5)
    const label = ['RSA', 'PRIVATE', 'KEY'].join(' ')
    return [
      `${boundary}${['BEGIN', label].join(' ')}${boundary}`,
      randomBytes(48).toString('base64'),
      `${boundary}${['END', label].join(' ')}${boundary}`,
    ].join('\n')
  }],
  ['jwt', () => `Authorization: Bearer ${jwt()}`],
  ['bearer_header', () => `authorization = bearer ${hex(12)}`],
  ['generic_assignment_secret', () => `password: "${hex(16)}"`],
  ['env_style_secret', () => `${['AWS', 'SECRET', 'ACCESS', 'KEY'].join('_')}=${hex(20).toUpperCase()}`],
  ['azure_account_key', () => `AccountKey=${randomBytes(24).toString('base64')}`],
  ['npm_token', () => `//registry.npmjs.org/:_authToken=${['npm', ''].join('_')}${hex(18)}`],
  ['connection_string', () => `postgres://${hex(8)}:${hex(16)}@db.invalid:5432/production`],
  ['url_basic_auth', () => `https://${hex(8)}:${hex(16)}@internal.example.invalid/api/v1`],
]

// Known-clean probes ensure we detect over-redaction as well as missed patterns.
const CLEAN_PROBES = [
  'The contactor must open within 250 milliseconds when any cell exceeds 68 degrees Celsius.',
  'This document describes the retention policy and how the audit ledger is queried.',
  'password policy: at least twelve characters, rotated every ninety days',
  'the token bucket refills at eight requests per second',
  'See services/core/src/policy/egress.mjs for the allowlist implementation.',
  `A short key like ${['sk', 'abc'].join('-')} is not a credential and must not be redacted.`,
  'The function returns { status: 200, body: null } on success.',
]

const PROBES = [
  ...PROBE_FACTORIES.map(([expected, makeText]) => [expected, makeText()]),
  ...CLEAN_PROBES.map((text) => ['', text]),
]

const results = PROBES.map(([expected, text]) => {
  const { text: redacted, findings } = redactSecrets(text)
  return {
    expectedPattern: expected || null,
    text,
    findings,
    redacted,
    changed: redacted !== text,
    redactedLength: redacted.length,
  }
})

// Coverage: every pattern in classify.mjs must be exercised by some probe.
const source = readFileSync(new URL('../../core/src/policy/classify.mjs', import.meta.url), 'utf8')
const block = source.slice(source.indexOf('const SECRET_PATTERNS'), source.indexOf('export function redactSecrets'))
const declared = [...block.matchAll(/\{\s*name:\s*'([a-z_]+)'/g)].map((match) => match[1])
const exercised = new Set(results.flatMap((result) => result.findings))
const unexercised = declared.filter((name) => !exercised.has(name))
if (unexercised.length) {
  console.error(
    `FIXTURE IS INCOMPLETE: ${unexercised.length} pattern(s) declared but not exercised: ${unexercised.join(', ')}`,
  )
  process.exit(1)
}
const undeclared = [...exercised].filter((name) => !declared.includes(name))
if (undeclared.length) {
  console.error(`a probe tripped undeclared pattern(s): ${undeclared.join(', ')}`)
  process.exit(1)
}

const cleanLabelled = results.filter((result) => !result.expectedPattern)
const overRedacted = cleanLabelled.filter((result) => result.findings.length > 0)
if (overRedacted.length) {
  console.error(`A probe marked clean was redacted: ${JSON.stringify(overRedacted.map((result) => result.findings))}`)
  process.exit(1)
}

const mismatch = results.filter((result) => result.expectedPattern && !result.findings.includes(result.expectedPattern))
if (mismatch.length) {
  console.error(`A probe failed to exercise its expected pattern: ${JSON.stringify(mismatch.map((result) => ({
    expected: result.expectedPattern,
    found: result.findings,
  })))}`)
  process.exit(1)
}

const includeProbes = process.argv.includes('--include-probes')
const probes = results.map(({ expectedPattern, findings, changed, redactedLength, text, redacted }) => ({
  expectedPattern,
  findings,
  changed,
  redactedLength,
  ...(includeProbes ? { text, redacted } : {}),
}))
console.log(JSON.stringify({
  schema: 'ragam-redaction-parity/2',
  note: 'Generated from the Node redactor. Checked-in output contains metadata only; ephemeral probe inputs are generated at runtime.',
  generatedFrom: 'services/core/src/policy/classify.mjs',
  declaredPatterns: declared,
  probes,
}, null, 2))
