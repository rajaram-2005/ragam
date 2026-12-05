// Operator-only import. Read the phone from stdin, never from source/argv.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { BillingStore } from '../../services/core/src/online/billing.mjs'
import { PaymentContact } from '../../services/core/src/online/payment-contact.mjs'
const args = process.argv.slice(2)
let dir, enabled = false
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--enable') enabled = true
  else if (args[i] === '--data-dir' && args[i + 1] && !args[i + 1].startsWith('--')) dir = args[++i]
  else throw new Error('Usage: node scripts/payments/import-whatsapp-contact.mjs --data-dir PRIVATE_CORE_DATA_DIR [--enable] < PRIVATE_NUMBER_FILE')
}
if (!dir) throw new Error('--data-dir is required. Supply the international phone number through stdin.')
const phone = readFileSync(0, 'utf8').trim()
const billing = new BillingStore(resolve(dir, 'billing.sqlite'))
try {
  const contact = new PaymentContact(billing.db)
  const next = contact.configure({ expectedRevision: contact.view().revision, enabled, phone })
  console.log(JSON.stringify({ configured: true, revision: next.revision, enabled: next.enabled, automaticPayments: false, note: 'Private Core data only. No message, bank connection, payment transaction or deployment.' }))
} finally { billing.close() }
