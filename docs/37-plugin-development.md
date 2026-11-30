# 37 — Plugin development guide

> **Phase 2 deliverable.** How to author, validate, publish to the marketplace,
> and install a Ragam plugin. The plugin system is a declared-manifest model:
> a plugin is a validated manifest plus, for local plugins, an in-process
> handler. Ragam never downloads or executes remote plugin code — remote
> plugins run only at their configured endpoint under the reviewed
> `ragam-plugin/1` protocol.

## 1. What a plugin is

A plugin is a **manifest** describing its identity, protocol, requested scopes
and callable capabilities. For `local_tool` plugins the host binds an
implementation in code (the same way the built-ins are); for `http_api` and
`mcp` plugins the plugin is a server the host *connects* to, never executes.

```jsonc
{
  "manifestVersion": 1,
  "id": "my.example-plugin",      // lowercase, 2-64 chars: [a-z0-9][a-z0-9._-]*
  "name": "Example Plugin",
  "version": "1.0.0",             // semver
  "protocol": "local_tool",       // local_tool | http_api | mcp | sandboxed_wasm
  "description": "What this plugin does.",
  "scopes": ["fs.read"],          // see §3
  "capabilities": [
    {
      "name": "summarize",        // lowercase dotted identifier
      "description": "Summarise a path.",
      "inputSchema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] },
      "outputSchema": { "type": "object", "properties": { "summary": { "type": "string" } }, "required": ["summary"] },
      "requiredScopes": ["fs.read"],
      "readOnly": true
    }
  ]
}
```

## 2. Author with the SDK

The SDK (`services/core/src/plugins/sdk.mjs`) builds manifests the registry
accepts and validates them at authoring time.

```js
import { capability, definePlugin, localToolPlugin, installPlugin } from 'ragam-core/plugins/sdk.mjs'

const { manifest, handler } = localToolPlugin(
  {
    id: 'my.example-plugin',
    name: 'Example Plugin',
    version: '1.0.0',
    scopes: ['fs.read'],
    capabilities: [
      capability('summarize', {
        description: 'Summarise a path.',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
        requiredScopes: ['fs.read'],
      }),
    ],
  },
  {
    // The host binds the implementation. The handler receives validated input.
    summarize: async (input) => ({ summary: `${input.path} has files` }),
  },
)

// installPlugin(registry, { manifest, handler }) registers it.
```

`definePlugin()` validates the whole manifest and throws `ManifestError`
listing every problem before anything is returned. Forbidden scopes
(`credentials.write`, `policy.override`, `godcore.bypass`, `audit.erase`) and
unknown scopes are rejected at authoring time.

## 3. Scopes

Scopes are deliberately coarse. A plugin requests only what it needs.

| Scope | Meaning | Elevated? |
|---|---|---|
| `fs.read` / `fs.write` | local filesystem read / write | write is elevated |
| `terminal.exec` | run a terminal command | elevated |
| `network.local` / `network.external` | local / external network | external is elevated |
| `credentials.read` | read stored credentials | elevated |
| `service.external` | call an external service | elevated |
| `device.access` | device access | elevated |
| `knowledge.read` / `knowledge.write` | knowledge base read / write | write is elevated |
| `media.write` | write media assets | — |

Elevated scopes require an explicit human approval gate per invocation. Four
scopes can **never** be granted to a plugin.

## 4. Validate a manifest

```bash
node scripts/validate-plugin.mjs path/to/manifest.json
cat manifest.json | node scripts/validate-plugin.mjs
```

Exits `0` when valid (printing the normalized identity) and `1` when invalid
(listing every problem). This is a developer tool: it never installs, downloads
or executes anything.

## 5. The marketplace

The marketplace (`services/core/src/plugins/marketplace.mjs`) is a **declared
catalog** of available plugins (`services/core/src/plugins/catalog.mjs`). Each
offer is a validated manifest plus a source.

- **Hosted offers** are installed by registering their reviewed manifest; the
  host binds the implementation in code.
- **Remote offers** are connected through the reviewed `ragam-plugin/1`
  protocol and are never executed inside Core.

The marketplace never downloads or runs remote code. Whether a hosted offer can
be installed depends on the scopes the installation grants: an offer that
requests a scope the host does not grant is refused fail-closed.

API:

- `GET /api/plugins/marketplace` — browse offers + summary
- `GET /api/plugins/marketplace/:id` — a single offer
- `POST /api/plugins/marketplace/:id/install` — install a hosted offer (owner)

## 6. Install lifecycle

`PluginRegistry` owns the full lifecycle: **install → enable → (invoke) →
disable → uninstall**, with scope enforcement, preflight, approval gates,
signature checks and a full audit trail. Installing raw executable code is
closed: a user-managed HTTP plugin must use the bounded `ragam-plugin/1`
remote contract. Plugin output is always marked untrusted.
