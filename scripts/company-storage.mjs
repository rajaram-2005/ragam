#!/usr/bin/env node
// Offline snapshots only: refuses a live launcher lock; never copies invitations/key files.
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, copyFileSync, rmSync, openSync, closeSync, readSync } from 'node:fs'
import { resolve, join, dirname, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
const digest = path => {
  const hash = createHash('sha256'), fd = openSync(path, 'r'), chunk = Buffer.allocUnsafe(1024 * 1024)
  try { let size; while ((size = readSync(fd, chunk, 0, chunk.length, null))) hash.update(chunk.subarray(0, size)); return hash.digest('hex') } finally { closeSync(fd) }
}
const absolute = path => { if (!isAbsolute(path ?? '')) throw Error('Absolute private paths are required.'); return resolve(path) }
const offline = dir => { if (existsSync(join(dir, '.ragam-company.lock'))) throw Error('Stop the company service and resolve its process lock before storage maintenance.') }
const maintenance = dir => {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, '.ragam-company.lock'), fd = openSync(path, 'wx', 0o600)
  try { writeFileSync(fd, String(process.pid)) } finally { closeSync(fd) }
  return () => rmSync(path, { force: true })
}
const integrity = db => { if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('SQLite integrity verification failed.'); for (const name of ['members', 'channels', 'messages', 'audit', 'sessions', 'invitations']) if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)) throw Error('Not a company workspace snapshot.') }

export function backupCompany({ dir, output }) {
  dir = absolute(dir); output = absolute(output); offline(dir)
  if (!existsSync(join(dir, 'company.sqlite')) || existsSync(output) || existsSync(output + '.json')) throw Error('Source is missing or backup output already exists.')
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 })
  const unlock = maintenance(dir)
  const mask = process.umask(0o077)
  let db, owned = false, ownedManifest = false
  try {
    closeSync(openSync(output, 'wx', 0o600)); owned = true
    closeSync(openSync(output + '.json', 'wx', 0o600)); ownedManifest = true
    db = new DatabaseSync(join(dir, 'company.sqlite')); integrity(db)
    db.prepare('VACUUM INTO ?').run(output); chmodSync(output, 0o600)
    writeFileSync(output + '.json', JSON.stringify({ schema: 'ragam-company-backup/1', sha256: digest(output), createdAt: new Date().toISOString() }) + '\n', { mode: 0o600 })
    return { backedUp: true }
  } catch (error) { if (owned) rmSync(output, { force: true }); if (ownedManifest) rmSync(output + '.json', { force: true }); throw error }
  finally { db?.close(); unlock(); process.umask(mask) }
}
export function restoreCompany({ dir, input }) {
  dir = absolute(dir); input = absolute(input); offline(dir)
  if (existsSync(join(dir, 'company.sqlite'))) throw Error('Restore requires a fresh target without a company database. Never overwrite live data.')
  const manifest = JSON.parse(readFileSync(input + '.json', 'utf8'))
  if (manifest.schema !== 'ragam-company-backup/1' || manifest.sha256 !== digest(input)) throw Error('Backup digest/format verification failed.')
  let source, restored
  try { source = new DatabaseSync(input, { readOnly: true }); integrity(source) } finally { source?.close() }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const target = join(dir, 'company.sqlite'), unlock = maintenance(dir)
  let owned = false
  try {
    // EXCL avoids overwriting a concurrent restore. Operators must keep the service stopped.
    copyFileSync(input, target, 1); owned = true; chmodSync(target, 0o600)
    restored = new DatabaseSync(target); integrity(restored)
    restored.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; DELETE FROM sessions; DELETE FROM invitations;')
    restored.prepare('INSERT INTO audit(actor,action,subject,at) VALUES(NULL,?,?,?)').run('storage_restore', manifest.sha256, Date.now())
    restored.exec('COMMIT')
    return { restored: true, sessionsRevoked: true, ownerRecoveryRequired: true }
  } catch (error) { restored?.close(); restored = null; if (owned) rmSync(target, { force: true }); throw error }
  finally { restored?.close(); unlock() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const value = name => { const index = process.argv.indexOf(name); return index < 0 ? undefined : process.argv[index + 1] }
  try {
    const action = process.argv[2], options = { dir: value('--data-dir'), input: value('--input'), output: value('--output') }
    if (!['backup', 'restore'].includes(action)) throw Error('Choose backup or restore.')
    console.log(JSON.stringify(action === 'backup' ? backupCompany(options) : restoreCompany(options)))
  } catch { console.error('Company storage operation refused/failed. Stop the service, use absolute private paths, verify snapshot integrity and use a fresh restore directory. No contents or credentials are printed.'); process.exitCode = 1 }
}
