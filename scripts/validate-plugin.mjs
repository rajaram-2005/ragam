#!/usr/bin/env node
// Validate a Ragam plugin manifest (Directive §11, Phase 2).
//
// Reads a manifest JSON file (or stdin when no path is given) and reports
// whether it is a valid Ragam plugin manifest, listing every problem found.
// Exits 0 when valid, 1 when invalid. This is a developer tool: it never
// installs, downloads or executes anything.
//
//   node scripts/validate-plugin.mjs path/to/manifest.json
//   cat manifest.json | node scripts/validate-plugin.mjs

import { readFileSync } from 'node:fs'
import { validateManifest } from '../services/core/src/plugins/manifest.mjs'

async function readInput(path) {
  if (path && path !== '-') return readFileSync(path, 'utf8')
  // Read all of stdin (stdin is closed in this environment, so the empty case
  // is handled by the caller passing an explicit file).
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function main() {
  const path = process.argv[2] ?? null
  let text
  try {
    text = await readInput(path)
  } catch (error) {
    console.error(`Could not read manifest: ${error.message}`)
    process.exit(1)
  }

  let manifest
  try {
    manifest = JSON.parse(text)
  } catch (error) {
    console.error('Invalid: manifest is not valid JSON.')
    console.error(error.message)
    process.exit(1)
  }

  try {
    const { manifest: normalized } = validateManifest(manifest)
    console.log('Valid: plugin manifest passed validation.')
    console.log(`  id:          ${normalized.id}`)
    console.log(`  name:        ${normalized.name}`)
    console.log(`  version:     ${normalized.version}`)
    console.log(`  protocol:    ${normalized.protocol}`)
    console.log(`  scopes:      ${normalized.scopes.length ? normalized.scopes.join(', ') : '(none)'}`)
    console.log(`  capabilities: ${normalized.capabilities.map((c) => c.name).join(', ')}`)
    process.exit(0)
  } catch (error) {
    console.error(`Invalid: ${error.message}`)
    if (Array.isArray(error.errors) && error.errors.length) {
      console.error('Problems:')
      for (const problem of error.errors) console.error(`  - ${problem}`)
    }
    process.exit(1)
  }
}

main()
