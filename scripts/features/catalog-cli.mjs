#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { GUIDE, ROOT, loadCatalog, renderGuide } from './catalog.mjs'
const args = process.argv.slice(2)
if (args.length > 1 || (args.length && args[0] !== '--check')) throw new Error('Usage: node scripts/features/catalog-cli.mjs [--check]')
const catalog = loadCatalog()
const content = renderGuide(catalog)
const path = resolve(ROOT, GUIDE)
if (args[0] === '--check') {
  if (readFileSync(path, 'utf8') !== content) throw new Error('Feature map is stale. Run npm run features:catalog')
  console.log(`PASS: all ${catalog.length} feature references and generated guide`)
} else {
  writeFileSync(path, content)
  console.log(`Updated ${GUIDE}`)
}
