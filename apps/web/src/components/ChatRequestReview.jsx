import React from 'react'

export default function ChatRequestReview({ provider, model, historyCount, useKnowledge, useMemory, approved, disabled, onApprove }) {
  return <section className="cc-setup chat-request-review" aria-label="Review this Chat transfer">
    <strong>Review this Chat transfer</strong>
    <p className="small">Recipient: {provider?.name ?? 'No provider selected'} · endpoint: {provider?.baseUrl || 'Not configured'} · exact model: <code>{model || 'Not selected'}</code>.</p>
    <p className="small">Includes your message, selected attachments, {historyCount} prior completed transcript messages{useKnowledge ? ', matching knowledge excerpts' : ''}{useMemory ? ', matching approved memories' : ''}, and enabled instructions/options. Search, binary media and tool schemas require their separate approvals below. The provider may retain data and charge for this request; exact cost is not known in advance. Stopping does not guarantee cancellation of provider processing or charges.</p>
    <label className="checkbox"><input type="checkbox" checked={approved} disabled={disabled} onChange={event => onApprove(event.target.checked)} />I approve this one request to the displayed provider and exact model, including possible provider charges.</label>
    <p className="small">Changing the draft, recipient, context or request options requires review again. Nothing is sent by checking this box; press Send when ready.</p>
  </section>
}
