// Private manual UPI instructions and receipt CLAIMS, not bank verification.
// No gateway, automatic settlement, balance credit, or tax invoice is created.
import { createHash, randomUUID } from 'node:crypto'
import { failure } from './failure.mjs'

const invalid = (message) => { throw failure('invalid_manual_upi', message, 400) }
const revision = (n) => Number.isSafeInteger(n) && n >= 0
const amount = (n) => Number.isSafeInteger(n) && n >= 1 && n <= 100_000_000
const referenceOf = (value) => typeof value === 'string' ? value.trim().toUpperCase() : ''
const accountOf = (value) => typeof value === 'string' && value.length > 0 && value.length <= 240
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

export function manualUpiPng(encoded) {
  if (typeof encoded !== 'string' || encoded.length > 700_000 || (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))) invalid('Upload a base64 PNG QR image, at most 512 KiB.')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.toString('base64') !== encoded || bytes.length < 45 || bytes.length > 512 * 1024 || !bytes.subarray(0, 8).equals(pngSignature) || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') invalid('Upload a PNG image, not SVG, HTML or an external URL.')
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  if (width < 64 || height < 64 || width > 4096 || height > 4096 || width * height > 12_000_000) invalid('QR image dimensions must be 64–4096 pixels and at most 12 megapixels.')
  let cursor = 8, imageData = false, ended = false
  while (cursor + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(cursor), type = bytes.toString('ascii', cursor + 4, cursor + 8)
    if (length > bytes.length - cursor - 12) invalid('The PNG is truncated.')
    if (type === 'IDAT') imageData = true
    cursor += length + 12
    if (type === 'IEND') { ended = length === 0 && cursor === bytes.length; break }
  }
  if (!ended || !imageData) invalid('The PNG is incomplete.')
  return bytes
}

export class ManualUpi {
  constructor(db) {
    this.db = db
    db.exec(`CREATE TABLE IF NOT EXISTS manual_upi_settings (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, enabled INTEGER NOT NULL, recipient TEXT NOT NULL, qr BLOB);
      INSERT OR IGNORE INTO manual_upi_settings VALUES (1, 0, 0, '', NULL);
      CREATE TABLE IF NOT EXISTS manual_upi_claims (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, account TEXT NOT NULL, amount INTEGER NOT NULL, reference TEXT NOT NULL UNIQUE, recipient_revision INTEGER NOT NULL, recipient TEXT NOT NULL, qr_sha256 TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, created_at INTEGER NOT NULL, reviewed_at INTEGER, reviewed_by TEXT);
      CREATE INDEX IF NOT EXISTS manual_upi_claims_account ON manual_upi_claims(account, seq);`)
  }
  settings() {
    const row = this.db.prepare('SELECT revision, enabled, recipient, qr IS NOT NULL AS hasQr FROM manual_upi_settings WHERE id=1').get()
    return { revision: row.revision, enabled: Boolean(row.enabled), recipientName: row.recipient, hasQr: Boolean(row.hasQr), method: 'manual_upi', currency: 'INR', automaticConfirmation: false, gateway: null }
  }
  configure({ expectedRevision, enabled, recipientName, qrBase64 } = {}) {
    if (!revision(expectedRevision) || typeof enabled !== 'boolean' || typeof recipientName !== 'string' || !recipientName.trim() || recipientName.length > 120 || /[\x00-\x1f\x7f]/.test(recipientName)) invalid('Supply expectedRevision, enabled and a recipient display name (1–120 characters).')
    const qr = qrBase64 === undefined ? null : manualUpiPng(qrBase64)
    if (enabled && !qr && !this.settings().hasQr) invalid('A QR image is required before enabling manual UPI.')
    const result = this.db.prepare('UPDATE manual_upi_settings SET revision=revision+1, enabled=?, recipient=?, qr=COALESCE(?, qr) WHERE id=1 AND revision=?').run(enabled ? 1 : 0, recipientName.trim(), qr, expectedRevision)
    if (!result.changes) throw failure('manual_upi_revision_conflict', 'Payment instructions changed. Reload before saving.', 409)
    return this.settings()
  }
  qr() {
    const row = this.db.prepare('SELECT enabled, qr FROM manual_upi_settings WHERE id=1').get()
    if (!row.enabled || !row.qr) throw failure('manual_upi_disabled', 'Manual UPI instructions are not enabled.', 409)
    return Buffer.from(row.qr)
  }
  claim(accountId, { amountPaise, reference, expectedRevision } = {}) {
    reference = referenceOf(reference)
    if (!accountOf(accountId) || !amount(amountPaise) || !/^[A-Z0-9]{8,40}$/.test(reference) || !revision(expectedRevision)) invalid('Supply an integer INR amount in paise (1–100000000), bank transaction reference (8–40 letters/digits), and instruction revision.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const settings = this.settings()
      if (!settings.enabled) throw failure('manual_upi_disabled', 'Manual UPI instructions are not enabled.', 409)
      if (settings.revision !== expectedRevision) throw failure('manual_upi_revision_conflict', 'Payment instructions changed. Check the recipient again.', 409)
      const old = this.db.prepare('SELECT * FROM manual_upi_claims WHERE reference=?').get(reference)
      if (old) {
        if (old.account !== accountId || old.amount !== amountPaise) throw failure('manual_upi_reference_conflict', 'This reference cannot be submitted again. Contact the owner for reconciliation.', 409)
        this.db.exec('COMMIT'); return this.publicClaim(old)
      }
      const pending = this.db.prepare("SELECT COUNT(*) AS n FROM manual_upi_claims WHERE account=? AND status='pending_owner_review'").get(accountId).n
      if (pending >= 10) throw failure('manual_upi_pending_limit', 'Wait for the owner to review your pending payment claims.', 429)
      const id = randomUUID(), digest = createHash('sha256').update(this.qr()).digest('hex')
      this.db.prepare("INSERT INTO manual_upi_claims(id,account,amount,reference,recipient_revision,recipient,qr_sha256,status,revision,created_at) VALUES (?,?,?,?,?,?,?,'pending_owner_review',0,?)").run(id, accountId, amountPaise, reference, settings.revision, settings.recipientName, digest, Date.now())
      const row = this.db.prepare('SELECT * FROM manual_upi_claims WHERE id=?').get(id)
      this.db.exec('COMMIT'); return this.publicClaim(row)
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  review(ownerId, id, { expectedRevision, decision, bankReceiptChecked, verifiedAmountPaise, verifiedReference } = {}) {
    if (!accountOf(ownerId) || !revision(expectedRevision) || !['confirm', 'reject'].includes(decision)) invalid('Choose confirm or reject and supply the claim revision.')
    const row = this.db.prepare('SELECT * FROM manual_upi_claims WHERE id=?').get(id)
    if (!row) throw failure('manual_upi_claim_not_found', 'Payment claim not found.', 404)
    if (decision === 'confirm' && (bankReceiptChecked !== true || verifiedAmountPaise !== row.amount || referenceOf(verifiedReference) !== row.reference)) throw failure('bank_receipt_check_required', 'Independently check your bank receipt and enter the matching amount and reference. A screenshot is not proof.', 403)
    const result = this.db.prepare("UPDATE manual_upi_claims SET status=?, revision=revision+1, reviewed_at=?, reviewed_by=? WHERE id=? AND revision=? AND status='pending_owner_review'").run(decision === 'confirm' ? 'owner_confirmed' : 'owner_rejected', Date.now(), ownerId, id, expectedRevision)
    if (!result.changes) throw failure('manual_upi_claim_conflict', 'This claim has already been reviewed or changed. Reload it.', 409)
    return this.publicClaim(this.db.prepare('SELECT * FROM manual_upi_claims WHERE id=?').get(id))
  }
  list(accountId, { owner = false, before = Number.MAX_SAFE_INTEGER } = {}) {
    if (!accountOf(accountId) || !Number.isSafeInteger(before) || before < 1) invalid('Invalid claim cursor.')
    const rows = this.db.prepare('SELECT * FROM manual_upi_claims WHERE (?=1 OR account=?) AND seq<? ORDER BY seq DESC LIMIT 51').all(owner ? 1 : 0, accountId, before)
    return { claims: rows.slice(0, 50).map((row) => this.publicClaim(row)), nextCursor: rows.length > 50 ? rows[49].seq : null, automaticConfirmation: false }
  }
  publicClaim(row) {
    return { id: row.id, seq: row.seq, accountId: row.account, amountPaise: row.amount, currency: 'INR', reference: row.reference, recipientRevision: row.recipient_revision, recipientName: row.recipient, qrSha256: row.qr_sha256, status: row.status, revision: row.revision, createdAt: row.created_at, reviewedAt: row.reviewed_at, reviewedBy: row.reviewed_by, automaticConfirmation: false }
  }
}
