import { CAPABILITY_MANIFEST, CAPABILITY_MANIFEST_VERSION } from './capability-manifest.mjs'

/** Pure deterministic OpenAPI 3.1 generation; no independent route or scope list. */
export function generateOpenApi() {
  const paths = {}
  for (const op of CAPABILITY_MANIFEST) {
    const path = op.versionedPath.slice('/api/v1'.length)
    paths[path] ??= {}
    paths[path][op.method.toLowerCase()] = {
      operationId: op.id, description: op.description, deprecated: op.deprecated,
      tags: [op.modality],
      security: op.ownerOnly ? [{ ownerSession: [] }] : [{ bearerAuth: [] }, { ownerSession: [] }],
      'x-required-scopes': op.scope ? [op.scope] : [],
      'x-owner-only': op.ownerOnly, 'x-streaming': op.streaming, 'x-job': op.job,
      'x-evidence': op.evidence,
      parameters: [...(op.queryParameters ?? []), ...[...op.versionedPath.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string', minLength: 1, maxLength: 256 } }))],
      ...(op.requestSchema ? { requestBody: { required: op.id === 'billing.config.save' || op.id.startsWith('billing.manual.'), content: { 'application/json': { schema: op.requestSchema } } }, parameters: [
        ...[...op.versionedPath.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string', minLength: 1, maxLength: 256 } })),
        { name: 'x-aetheris-request', in: 'header', required: true, schema: { const: '1', type: 'string' } },
      ] } : {}),
      responses: {
        '2XX': {
          description: 'Successful operation; readiness and provider policy still apply.',
          content: { [op.streaming ? 'text/event-stream' : op.id === 'billing.manual.qr' ? 'image/png' : op.binary ? 'application/octet-stream' : 'application/json']: { schema: op.responseSchema } },
        },
        default: { description: 'Fail-closed application error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
    }
  }
  return {
    openapi: '3.1.0', jsonSchemaDialect: 'https://json-schema.org/draft/2020-12/schema',
    info: { title: 'Ragam Universal API', version: CAPABILITY_MANIFEST_VERSION, description: 'Schemas describe the extensible JSON envelope. Individual handlers enforce operation-specific fields and readiness. No live provider qualification is implied.' },
    servers: [{ url: '/api/v1' }, { url: '/api/aetheris/v1', description: 'Compatibility alias; same contract.' }], paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' }, ownerSession: { type: 'apiKey', in: 'cookie', name: 'aetheris_session' } },
      schemas: { Error: { type: 'object', required: ['error', 'message'], properties: { error: { type: 'string' }, message: { type: 'string' } }, additionalProperties: false } },
    },
  }
}
