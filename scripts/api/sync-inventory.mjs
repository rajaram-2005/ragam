// Refresh only filesystem-derived line inventories. Test case totals must still
// come from executed suites; this utility never guesses or changes those totals.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const args = process.argv.slice(2)
if (args.length > 1 || args.some((arg) => !['--write', '--check'].includes(arg))) throw new Error('Usage: node scripts/api/sync-inventory.mjs [--check|--write]')
const write = args.includes('--write')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const lineCount = (path) => (read(path).match(/\n/g) ?? []).length
function files(path, extensions) {
  const result = []
  for (const entry of readdirSync(resolve(root, path), { withFileTypes: true })) {
    const child = `${path}/${entry.name}`
    if (entry.isDirectory() && !['node_modules', '.render-build', '.a11y-build', '__pycache__'].includes(entry.name)) result.push(...files(child, extensions))
    else if (entry.isFile() && extensions.includes(extname(entry.name))) result.push(child)
  }
  return result
}
const coreModules = files('services/core/src', ['.mjs'])
const inventory = {
  'services/core': { source: coreModules.reduce((n, path) => n + lineCount(path), 0), tests: files('services/core/test', ['.mjs']).reduce((n, path) => n + lineCount(path), 0) },
  'apps/web': { source: files('apps/web/src', ['.js', '.jsx', '.css']).reduce((n, path) => n + lineCount(path), 0), tests: files('apps/web/test', ['.mjs']).reduce((n, path) => n + lineCount(path), 0) },
}
const format = (value) => value.toLocaleString('en-US')
let architecture = read('docs/02-architecture.md'), readme = read('README.md')
const documentedRows = [...architecture.matchAll(/^\\| `([\\w/.-]+\\.mjs)` \\| ([\\d,]+) \\|([^\\n]*)/gm)]
const documented = documentedRows.map((match) => match[1])
const activeRows = documentedRows.filter((match) => !/\\bRetired\\b/.test(match[3]))
const active = activeRows.map((match) => match[1])
const onDisk = coreModules.map((path) => path.slice('services/core/src/'.length))
const missing = onDisk.filter((path) => !active.includes(path))
const extra = active.filter((path) => !onDisk.includes(path))
if (missing.length || extra.length || new Set(documented).size !== documented.length) throw new Error(`Review module descriptions first. Missing active: ${missing.join(', ')}; extra active: ${extra.join(', ')}`)
architecture = architecture.replace(/^(\\| `([\\w/.-]+\\.mjs)` \\| )([\\d,]+)( \\|[^\\n]*)/gm, (_, prefix, path, count, suffix) => {
  if (/\\bRetired\\b/.test(suffix)) return `${prefix}${count}${suffix}`
  return `${prefix}${format(lineCount(`services/core/src/${path}`))}${suffix}`
})
architecture = architecture.replace(/^\\| \\*\\*Source module total\\*\\*[^\\n]*/m, `| **Source module total** | **${format(inventory['services/core'].source)} total** | Counted from all ${coreModules.length} active source modules; retired history rows excluded |`)
for (const [component, counts] of Object.entries(inventory)) {
  const escaped = component.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const header = new RegExp('(### `' + escaped + '` — )[\\d,]+ source lines, [\\d,]+ test lines')
  const table = new RegExp('(\\| `' + escaped + '` \\| [^|]+ \\| )[\\d,]+ \\| [\\d,]+ \\|')
  if (!header.test(architecture) || !table.test(readme)) throw new Error(`Missing inventory header/table for ${component}`)
  architecture = architecture.replace(header, (_, prefix) => `${prefix}${format(counts.source)} source lines, ${format(counts.tests)} test lines`)
  readme = readme.replace(table, (_, prefix) => `${prefix}${format(counts.source)} | ${format(counts.tests)} |`)
}
let stale = false
for (const [path, text] of [['README.md', readme], ['docs/02-architecture.md', architecture]]) {
  if (read(path) === text) continue
  stale = true
  if (write) writeFileSync(resolve(root, path), text)
  console.log(`${write ? 'Updated' : 'Stale'} filesystem inventory: ${path}`)
}
if (stale && !write) process.exitCode = 1
else console.log('Filesystem line inventories verified. Measured test totals were not modified.')
