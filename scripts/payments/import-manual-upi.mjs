// Operator-only local import. No personal payment information belongs in Git.
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { BillingStore } from '../../services/core/src/online/billing.mjs'
import { ManualUpi } from '../../services/core/src/online/manual-upi.mjs'

const args = process.argv.slice(2), options = {}
for (let i = 0; i < args.length; i++) {
  if (['--enable', '--replace'].includes(args[i])) options[args[i]] = true
  else if (['--data-dir', '--qr-file', '--recipient-name'].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith('--')) options[args[i]] = args[++i]
  else throw new Error('Usage: node scripts/payments/import-manual-upi.mjs --data-dir PRIVATE_CORE_DATA_DIR --qr-file PRIVATE_QR.png [--recipient-name NAME] [--enable] [--replace]')
}
if (!options['--data-dir'] || !options['--qr-file']) throw new Error('Both --data-dir and --qr-file are required. No image is copied to source or public assets.')
const input = resolve(options['--qr-file'])
if (!statSync(input).isFile() || statSync(input).size > 512 * 1024) throw new Error('The QR must be a local PNG file at most 512 KiB.')
const billing = new BillingStore(resolve(options['--data-dir'], 'billing.sqlite'))
try {
  const manual = new ManualUpi(billing.db), current = manual.settings()
  if (current.hasQr && !options['--replace']) throw new Error('A QR is already configured. Use --replace only after reviewing the current settings.')
  const saved = manual.configure({ expectedRevision: current.revision, enabled: options['--enable'] === true, recipientName: options['--recipient-name'] ?? 'Configured UPI recipient', qrBase64: readFileSync(input).toString('base64') })
  console.log(JSON.stringify({ imported: true, revision: saved.revision, enabled: saved.enabled, automaticConfirmation: false, note: 'Private Core data only. No bank verification, payment transaction, or deployment performed.' }))
} finally { billing.close() }
