// Synthetic credential-shaped inputs are assembled only when tests run. Keep them
// local to the process and avoid checking complete test secrets into source/history.
import { randomBytes } from 'node:crypto'

const hex = (bytes = 16) => randomBytes(bytes).toString('hex')

export const openAiKey = () => [...['sk', 'proj'], hex()].join('-')
export const anthropicKey = () => [...['sk', 'ant', 'api03'], hex()].join('-')
export const githubToken = () => `${['gh', 'p'].join('')}_${hex()}`
export const awsAccessKeyId = () => `${['AK', 'IA'].join('')}${hex(8).toUpperCase()}`
export const googleApiKey = () => `${['AI', 'za'].join('')}${randomBytes(24).toString('base64url')}`
export const slackToken = () => `${['xo', 'xb'].join('')}-${hex(8)}-${hex(6)}`
export const stripeKey = () => ['sk', 'live', hex(10)].join('_')

export function privateKeyBlock() {
  const boundary = '-'.repeat(5)
  const label = ['RSA', 'PRIVATE', 'KEY'].join(' ')
  const body = randomBytes(48).toString('base64')
  return `${boundary}BEGIN ${label}${boundary}\n${body}\n${boundary}END ${label}${boundary}`
}

export const jwtToken = () => [
  Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: hex(12) })).toString('base64url'),
  randomBytes(32).toString('base64url'),
].join('.')

export const bearerHeader = () => `Bearer ${hex(16)}`
export const genericSecretAssignment = () => `${['api', 'key'].join('_')}=${hex(16)}`
export const passwordAssignment = () => `${['pass', 'word'].join('')}=${hex(16)}`
export const awsEnvSecret = () => `${['AWS', 'SECRET', 'ACCESS', 'KEY'].join('_')}=${hex(24)}`
export const azureAccountKey = () => `AccountKey=${randomBytes(32).toString('base64')}`
export const npmToken = () => `${['npm', ''].join('_')}${hex(18)}`
export const connectionString = () => `postgres://${hex(8)}:${hex(16)}@db.internal:5432/app`
export const urlBasicAuth = () => `https://${hex(8)}:${hex(16)}@internal.example/api`

export const databasePassword = () => `${['DATABASE', 'PASSWORD'].join('_')}=${hex(16)}`
export const servicePrivateKey = () => `${['SERVICE', 'PRIVATE', 'KEY'].join('_')}=${hex(16)}`
export const githubTokenAssignment = () => `${['GITHUB', 'TOKEN'].join('_')}: ${githubToken()}`
