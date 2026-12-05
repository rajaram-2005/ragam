import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateOpenApi } from '../../services/core/src/online/openapi.mjs'
import { CAPABILITY_MANIFEST } from '../../services/core/src/online/capability-manifest.mjs'
import { providerQualificationMatrix } from '../../services/core/src/online/provider-qualification.mjs'
const root = fileURLToPath(new URL('../../', import.meta.url))
const files = {
  'docs/api/openapi.json': generateOpenApi(),
  'docs/api/route-scope-audit.md': '# Generated route-to-scope audit\n\nUnknown methods/paths deny all bearer keys. Universal never bypasses interactive-owner operations. Public health/account authentication, state-bound OAuth callbacks, retired endpoints and explicitly disabled extension installation remain outside the developer capability surface.\n\n| Operation | Method | Canonical path | Scope | Owner only | Deployment |\n|---|---|---|---|---|---|\n' + CAPABILITY_MANIFEST.map((op) => `| ${op.id} | ${op.method} | ${op.versionedPath} | ${op.scope ?? 'authenticated'} | ${op.ownerOnly} | ${op.deployment} |`).join('\n') + '\n',
  'sdk/operations.json': CAPABILITY_MANIFEST,
  'docs/api/provider-qualification.json': providerQualificationMatrix(),
}
for (const [path, data] of Object.entries(files)) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'
  const target = resolve(root, path)
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== text) throw new Error(`Stale generated contract: ${path}`)
  } else { mkdirSync(resolve(target, '..'), { recursive: true }); writeFileSync(target, text) }
}
console.log(`${Object.keys(files).length} manifest-derived API artifacts ${process.argv.includes('--check') ? 'verified' : 'generated'}`)
