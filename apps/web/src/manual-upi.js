export function manualAmountPaise(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) throw new Error('Enter an INR amount with at most two decimal places.')
  const [whole, fraction = ''] = value.split('.')
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(paise) || paise < 1 || paise > 100000000) throw new Error('Amount must be INR 0.01–1000000.00.')
  return paise
}
export function manualPaymentState(value) {
  return ({ pending_owner_review: 'Pending owner bank check — not confirmed', owner_confirmed: 'Receipt confirmed manually by owner — not gateway verified', owner_rejected: 'Rejected by owner' })[value] ?? 'Unknown — not confirmed'
}
