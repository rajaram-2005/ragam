import { constants, lstatSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, realpathSync, readdirSync } from 'node:fs'
import { resolve, relative, dirname, join, sep, isAbsolute } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

const error = (message, code = 'workspace_denied', status = 409) => Object.assign(new Error(message), { code, status })
const digest = (text) => createHash('sha256').update(text).digest('hex')
export class Workspace {
  constructor({ root, stateDir, ledger }) {
    this.root = realpathSync(root)
    this.dir = stateDir
    this.ledger = ledger
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
  }
  file(path) {
    if (typeof path !== 'string' || isAbsolute(path) || !path || path.length > 500 || path.includes('\\') || path.includes('\0')) throw error('Use a bounded workspace-relative path.')
    const target = resolve(this.root, path), rel = relative(this.root, target)
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || rel.split(sep).some((part) => /^\.(?:git|env|ssh|aetheris)/.test(part))) throw error('Path is outside the approved workspace or is protected.')
    let current = this.root
    for (const part of rel.split(sep)) {
      current = join(current, part)
      const info = lstatSync(current)
      if (info.isSymbolicLink()) throw error('Symlinks are not allowed in workspace operations.')
    }
    return target
  }
  read(path) {
    const file = this.file(path)
    const info = lstatSync(file)
    if (!info.isFile() || info.size > 256 * 1024) throw error('Only existing text files up to 256 KiB are supported.')
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const bytes = readFileSync(fd)
      if (bytes.length > 256 * 1024 || bytes.includes(0)) throw error('Only bounded text files are supported.')
      return { path, content: bytes.toString('utf8'), digest: digest(bytes), mode: info.mode & 0o777 }
    } finally { closeSync(fd) }
  }
  save(record) {
    const target = join(this.dir, `${record.id}.json`), temp = `${target}.${randomUUID()}.tmp`
    writeFileSync(temp, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
    renameSync(temp, target)
  }
  load(id, accountId) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw error('Unknown approval.', 'not_found', 404)
    let record
    try { record = JSON.parse(readFileSync(join(this.dir, `${id}.json`), 'utf8')) } catch { throw error('Unknown approval.', 'not_found', 404) }
    if (record.accountId !== accountId) throw error('Unknown approval.', 'not_found', 404)
    return record
  }
  preview({ path, content }, accountId) {
    if (typeof content !== 'string' || Buffer.byteLength(content) > 256 * 1024 || content.includes('\0')) throw error('Replacement must be bounded text.')
    if (readdirSync(this.dir).filter((name) => name.endsWith('.json')).length >= 128) throw error('Workspace approval capacity reached.', 'request_capacity', 429)
    const previous = this.read(path)
    const record = { id: randomUUID(), path, before: previous.content, beforeDigest: previous.digest, after: content, afterDigest: digest(content), mode: previous.mode, accountId, state: 'proposed', expiresAt: Date.now() + 10 * 60_000 }
    this.save(record)
    this.audit('preview', record)
    return { id: record.id, path, before: record.before, after: content, beforeDigest: record.beforeDigest, afterDigest: record.afterDigest, state: record.state, expiresAt: record.expiresAt, requiresApproval: true }
  }
  transition(id, { approved, expectedDigest, signal } = {}, accountId, rollback = false) {
    if (signal?.aborted) throw error('Cancelled.', 'cancelled', 499)
    if (approved !== true) throw error('Explicit approval is required.', 'approval_required', 403)
    const record = this.load(id, accountId)
    const from = rollback ? 'applied' : 'proposed', targetDigest = rollback ? record.afterDigest : record.beforeDigest
    if (record.state !== from || (!rollback && Date.now() > record.expiresAt)) throw error('Approval is stale or already consumed.')
    if (expectedDigest !== targetDigest || this.read(record.path).digest !== targetDigest) throw error('The file changed; review a new diff before writing.', 'workspace_conflict')
    const file = this.file(record.path), temp = join(dirname(file), `.ragam-${randomUUID()}.tmp`)
    // Persist intent before the write; an interrupted transition is not silently replayed.
    record.state = rollback ? 'rolling_back' : 'applying'; this.save(record)
    writeFileSync(temp, rollback ? record.before : record.after, { mode: record.mode, flag: 'wx' })
    renameSync(temp, file)
    const verified = this.read(record.path)
    if (verified.digest !== (rollback ? record.beforeDigest : record.afterDigest)) throw error('Write verification failed.')
    record.state = rollback ? 'rolled_back' : 'applied'; this.save(record); this.audit(record.state, record)
    return { id, state: record.state, digest: verified.digest, verified: true }
  }
  audit(action, record) { this.ledger?.record({ category: 'workspace', action, outcome: 'success', subject: record.accountId, detail: { approvalId: record.id, beforeDigest: record.beforeDigest, afterDigest: record.afterDigest } }) }
}
