# Ragam Universal API JavaScript SDK

Zero dependencies; Node 22+ or a modern browser/bundler with JSON module support. `operations.json` and `../docs/api/openapi.json` are generated from the exact route/scope manifest. Run `npm run api:generate`; CI rejects stale artifacts with `npm run api:check`.

```js
import { RagamClient } from './client.mjs'
const client = new RagamClient({ baseUrl: 'https://your-ragam-host/api/v1', apiKey: process.env.RAGAM_API_KEY })
const discovery = await client.call('capabilities')
const models = await client.call('models.list')
const abort = new AbortController()
for await (const frame of client.stream('chat.stream', {
  body: { model: 'exact-discovered-model', prompt: 'Explain this code', localOnly: true },
  signal: abort.signal,
})) console.log(frame)
```

Use `/api/aetheris/v1` as `baseUrl` for compatibility; semantics and scopes are identical. Native handler aliases are resolved by the same manifest. Saved connection metadata uses `/connections` in v1 to avoid colliding with provider catalogue discovery at `/providers`.

`call()` returns JSON, or `Uint8Array` for media content. `stream()` yields `{event,data}` SSE frames, cancels its reader on early return, and supports caller abort and a deadline. There are no retries or provider/model fallbacks. `RagamApiError` includes `status`, `code`, and `requestId`, not raw response bodies. Path parameters cannot change the route structure. Treat all model/tool output as untrusted data.

Owner operations intentionally refuse bearer keys. In the local browser, omit `apiKey` and use a relative same-origin base. Configure cloud or optional local-model connectors in Provider Settings, explicitly discover models, select an exact reported model with `models.select`, then call `chat.complete` or `chat.stream`. There is no separate local/offline deployment or `local.probe` API. Provider inference still requires explicit provider-revision/egress consent in its request body. Stub-only edit/understanding/speech operations are not in the manifest.

## Contract/version policy

The OpenAPI uses 3.1 / JSON Schema 2020-12. Request/response schemas describe extensible JSON envelopes; operation handlers additionally enforce domain-specific constraints, readiness, consent and payload limits. This is not an assertion that arbitrary objects succeed. No `ANY` or wildcard operation is generated. Unknown methods/paths/scopes fail closed.

Additive optional fields may ship within v1. Removing/renaming routes, changing required fields, or widening authorization requires a manifest version/review and a new major API version when breaking. The compatibility prefix is not deprecated. Future deprecations must set `deprecated` in the manifest, document the replacement and migration window, and remain covered by contract tests until removal in a new major version.
