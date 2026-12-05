// Private installation contact settings only. No payment or messaging API.
import { failure } from './failure.mjs'

export function normaliseWhatsAppPhone(value) {
  if (typeof value !== 'string' || !/^\+?[1-9][0-9]{7,14}$/.test(value.trim())) throw failure('invalid_contact_phone', 'Use an international number with country code, 8–15 digits, optionally prefixed by +. No links or extensions.', 400)
  return value.trim().replace(/^\+/, '')
}
export class PaymentContact {
  constructor(db) {
    this.db = db
    db.exec(`CREATE TABLE IF NOT EXISTS billing_contact_settings (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, enabled INTEGER NOT NULL, phone TEXT NOT NULL);
      INSERT OR IGNORE INTO billing_contact_settings VALUES (1,0,0,'');`)
    // Retire sharing without deleting any historical QR, claim or review record.
    // No old manual-payment route or import tool remains active in this build.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_upi_settings'").get()) {
      db.exec('UPDATE manual_upi_settings SET enabled=0, revision=revision+1 WHERE enabled<>0')
    }
  }
  view({ owner = false } = {}) {
    const row = this.db.prepare('SELECT revision, enabled, phone FROM billing_contact_settings WHERE id=1').get()
    const enabled = Boolean(row.enabled)
    return { method: 'whatsapp_contact', revision: row.revision, enabled,
      href: enabled ? `https://wa.me/${normaliseWhatsAppPhone(row.phone)}` : null,
      label: 'Contact on WhatsApp', automaticPayments: false, paymentVerification: false,
      ...(owner ? { phone: row.phone } : {}),
      note: 'Contact only. Opens an external service when clicked. No message, account details or usage data are prefilled. No payment is collected or verified.' }
  }
  configure({ expectedRevision, enabled, phone } = {}) {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || typeof enabled !== 'boolean') throw failure('invalid_payment_contact', 'Supply expectedRevision and enabled.', 400)
    const number = !enabled && phone === '' ? '' : normaliseWhatsAppPhone(phone)
    const result = this.db.prepare('UPDATE billing_contact_settings SET revision=revision+1, enabled=?, phone=? WHERE id=1 AND revision=?').run(enabled ? 1 : 0, number, expectedRevision)
    if (!result.changes) throw failure('payment_contact_revision_conflict', 'Contact settings changed. Reload before saving.', 409)
    return this.view({ owner: true })
  }
}
