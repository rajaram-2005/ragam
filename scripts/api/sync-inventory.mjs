// Refresh filesystem-derived source inventories. Test totals come only from executed suites.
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
    const child = path + '/' + entry.name
    if (entry.isDirectory() && !['node_modules', '.render-build', '.a11y-build', '__pycache__'].includes(entry.name)) result.push(...files(child, extensions))
    else if (entry.isFile() && extensions.includes(extname(entry.name))) result.push(child)
  }
  return result
}

const coreModules = files('services/core/src', ['.mjs'])
const inventory = {
  'services/core': { source: coreModules.reduce((total, path) => total + lineCount(path), 0), tests: files('services/core/test', ['.mjs']).reduce((total, path) => total + lineCount(path), 0) },
  'apps/web': { source: files('apps/web/src', ['.js', '.jsx', '.css']).reduce((total, path) => total + lineCount(path), 0), tests: files('apps/web/test', ['.mjs']).reduce((total, path) => total + lineCount(path), 0) },
}
const format = (value) => value.toLocaleString('en-US')
let architecture = read('docs/02-architecture.md')
let readme = read('README.md')
const architectureLines = architecture.split('\n')
const documentedRows = []
for (let index = 0; index < architectureLines.length; index++) {
  const match = architectureLines[index].match(/^\| `([\w/.-]+\.mjs)` \| ([\d,]+) \| (.*) \|$/)
  if (match) documentedRows.push({ index, path: match[1], description: match[3] })
}
const allDocumented = documentedRows.map((row) => row.path)
const activeDocumented = documentedRows.filter((row) => !/\bRetired\b/.test(row.description)).map((row) => row.path)
const onDisk = coreModules.map((path) => path.slice('services/core/src/'.length))
const missing = onDisk.filter((path) => !activeDocumented.includes(path))
const extra = activeDocumented.filter((path) => !onDisk.includes(path))
const duplicates = allDocumented.filter((path, index) => allDocumented.indexOf(path) !== index)
if (missing.length || extra.length || duplicates.length) throw new Error('Review module descriptions first. Missing active: ' + missing.join(', ') + '; extra active: ' + extra.join(', ') + '; duplicate rows: ' + duplicates.join(', '))
for (const row of documentedRows) {
  if (/\bRetired\b/.test(row.description)) continue
  architectureLines[row.index] = '| `' + row.path + '` | ' + format(lineCount('services/core/src/' + row.path)) + ' | ' + row.description + ' |'
}
for (let index = 0; index < architectureLines.length; index++) {
  if (architectureLines[index].startsWith('| **Source module total** |')) architectureLines[index] = '| **Source module total** | **' + format(inventory['services/core'].source) + ' total** | Counted from all ' + coreModules.length + ' active source modules; retired history rows excluded |'
}
architecture = architectureLines.join('\n')
for (const [component, counts] of Object.entries(inventory)) {
  const headerPrefix = '### `' + component + '` — '
  const headerIndex = architectureLines.findIndex((line) => line.startsWith(headerPrefix))
  if (headerIndex < 0) throw new Error('Missing architecture inventory header for ' + component)
  const headerSuffix = architectureLines[headerIndex].slice(headerPrefix.length).replace(/^[\d,]+ source lines, [\d,]+ test lines/, '')
  architectureLines[headerIndex] = headerPrefix + format(counts.source) + ' source lines, ' + format(counts.tests) + ' test lines' + headerSuffix
  const tablePrefix = '| `' + component + '` | '
  const readmeLines = readme.split('\n')
  const rowIndex = readmeLines.findIndex((line) => line.startsWith(tablePrefix))
  if (rowIndex < 0) throw new Error('Missing README inventory row for ' + component)
  const parts = readmeLines[rowIndex].split('|')
  if (parts.length < 7) throw new Error('Malformed README inventory row for ' + component)
  parts[3] = ' ' + format(counts.source) + ' '
  parts[4] = ' ' + format(counts.tests) + ' '
  readmeLines[rowIndex] = parts.join('|')
  readme = readmeLines.join('\n')
}
architecture = architectureLines.join('\n')
let stale = false
for (const [path, content] of [['README.md', readme], ['docs/02-architecture.md', architecture]]) {
  if (read(path) === content) continue
  stale = true
  if (write) writeFileSync(resolve(root, path), content)
  console.log((write ? 'Updated' : 'Stale') + ' filesystem inventory: ' + path)
}
if (stale && !write) process.exitCode = 1
else console.log('Filesystem line inventories verified. Measured test totals were not modified.')
