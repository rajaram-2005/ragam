// Bounded recovery guidance only. Never echo arbitrary upstream errors, tokens or URLs.
export function chatFailureAdvice(error, { stopped = false } = {}) {
  if (stopped || error?.name === 'AbortError') return {
    message: 'Request stopped. Your draft and any partial output are retained.',
    recovery: 'Stopping disconnects Ragam; the provider may already have processed or billed the request. Check saved history before sending again. No retry was made.',
  }
  const code = String(error?.code ?? '')
  let recovery = 'Check the selected connection and Core availability, then review your draft before sending again.'
  if (code === 'provider_changed' || code === 'model_unavailable') recovery = 'Refresh settings and review the exact provider and listed model. No replacement was selected.'
  else if (/auth|credential|expired/.test(code) || error?.status === 401) recovery = 'Review the credential in secure provider settings, then explicitly test the connection.'
  else if (/consent_required/.test(code)) recovery = 'Review the current recipient and the context, media, search, tool or sensitive-content approvals. Remove material you do not want to transfer; do not approve blindly.'
  else if (/quota|billing/.test(code)) recovery = 'Review the provider account quota and billing. Ragam will not purchase credits or switch providers.'
  else if (/rate_limit/.test(code) || error?.status === 429) recovery = 'Wait for the provider rate limit to recover, then choose whether to send again.'
  else if (/stream_|timeout|network/.test(code) || error instanceof TypeError) recovery = 'The response was incomplete or unreadable. Check Core and the provider connection, and check saved history before resending; the provider may have processed or billed it.'
  return { message: 'Chat request did not complete. Your draft and any partial output are retained.', recovery: `${recovery} No automatic retry or fallback was made.` }
}

// All reviewed request fields must still match. Reference comparison for immutable
// arrays avoids serializing prompts or binary attachments into approval tokens.
export function chatReviewMatches(approved, current) {
  return Boolean(approved && current
    && Object.keys(current).length === Object.keys(approved).length
    && Object.keys(current).every(key => Object.hasOwn(approved, key) && Object.is(approved[key], current[key])))
}
