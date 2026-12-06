// Explicit decimal integer inputs; never coerce blank/exponent/fraction to a price.
export function parseDraftPaise(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]*)$/.test(value) || value.length > 9) throw Error('Enter integer paise from 0 to 100000000 using decimal digits only. Blank values are not zero.')
  const amount = Number(value)
  if (!Number.isSafeInteger(amount) || amount > 100000000) throw Error('Draft prices and credit limits cannot exceed 100000000 paise.')
  return amount
}
export function formatDraftInr(value) {
  const raw = String(value ?? '')
  if (!/^[0-9]{1,80}$/.test(raw)) return 'INR amount unavailable'
  const paise = BigInt(raw)
  return `INR ${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`
}
