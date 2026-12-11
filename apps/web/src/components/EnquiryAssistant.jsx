import React, { useEffect, useRef, useState } from 'react'
import { TELEGRAM_SUPPORT } from '../support-identity.js'
import { Button } from './ui.jsx'
import { answerEnquiry, answerFaq, ENQUIRY_FAQ, ENQUIRY_LIMITS } from '../enquiry-faq.js'
import { telegramContactHref } from '../workspace-options.js'

export default function EnquiryAssistant({ contactUsername = '', onClose }) {
  const dialog = useRef(null), log = useRef(null)
  const [draft, setDraft] = useState(''), [turns, setTurns] = useState([]), [notice, setNotice] = useState('')
  const href = telegramContactHref(contactUsername)
  const full = turns.length >= ENQUIRY_LIMITS.turns
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal() }, [])
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight }, [turns])
  const close = () => { dialog.current?.close(); onClose?.() }
  const add = (question, result) => {
    if (full) return
    if (result.kind === 'invalid' || result.kind === 'sensitive') { setNotice(result.answer); setDraft(''); return }
    setNotice(''); setDraft('')
    setTurns(current => current.length >= ENQUIRY_LIMITS.turns ? current : [...current, { question, result }])
  }
  return <dialog className="provider-dialog enquiry-dialog" ref={dialog} aria-labelledby="enquiry-title" onCancel={event => { event.preventDefault(); close() }}>
    <header className="row between">
      <div><h2 id="enquiry-title">Ragam help &amp; enquiries</h2><p className="small">Automated, reviewed FAQs—not the owner or a general AI model.</p></div>
      <Button type="button" onClick={close}>Close help</Button>
    </header>
    <p className="small">This window does not read your chats, files, account, provider settings or credentials. Questions stay in memory while open. Answering uses no model, network call, analytics or storage. Never paste secrets. Closing or clearing this window discards the enquiry conversation.</p>
    <details><summary>Browse reviewed product topics ({ENQUIRY_FAQ.length})</summary>
    <div className="enquiry-topics" aria-label="Reviewed FAQ topics">
      {ENQUIRY_FAQ.map(item => <Button key={item.id} type="button" disabled={full} onClick={() => add(item.question, answerFaq(item.id))}>{item.question}</Button>)}
    </div></details>
    <div className="enquiry-log" role="log" aria-label="Enquiry conversation" aria-live="polite" aria-relevant="additions" ref={log}>
      {!turns.length ? <p>Ask about setup, privacy, pricing boundaries, Chat, Image/Video, voice or tools. I only answer the reviewed FAQs and will say when I do not know.</p> : null}
      {turns.map(({ question, result }, index) => <article className="enquiry-turn" key={index}>
        <p><strong>You:</strong> {question}</p>
        <p><strong>Automated FAQ:</strong> {result.answer}</p>
        {result.sources?.length ? <details><summary>Reviewed documentation sources</summary><ul>{result.sources.map(source => <li key={source}><code>{source}</code></li>)}</ul><p className="small">Bundled product guidance, not live documentation retrieval or a check of your installation.</p></details> : null}
        {result.matches.length ? <div className="enquiry-topics" aria-label="Choose a matching FAQ topic">{result.matches.map(id => {
          const item = ENQUIRY_FAQ.find(item => item.id === id)
          return <Button key={id} type="button" disabled={full} onClick={() => add(item.question, answerFaq(id))}>{item.question}</Button>
        })}</div> : null}
      </article>)}
    </div>
    {notice ? <p role="status">{notice}</p> : null}
    {full ? <p role="status">This temporary conversation has reached {ENQUIRY_LIMITS.turns} questions. Clear it to start again or contact the owner.</p> : null}
    <form className="enquiry-form" aria-label="Ask a product enquiry" onSubmit={event => { event.preventDefault(); add(draft.trim(), answerEnquiry(draft)) }}>
      <label className="field"><span>Your product question</span><textarea className="input" aria-label="Your product question" rows={2} maxLength={ENQUIRY_LIMITS.questionChars} value={draft} disabled={full} onChange={event => setDraft(event.target.value)} placeholder="For example: do I need a company server?" /></label>
      <div className="row between">
        <Button type="button" onClick={() => { setDraft(''); setTurns([]); setNotice('Enquiry conversation cleared from this window.') }}>Clear enquiry chat</Button>
        <Button type="submit" variant="primary" disabled={full || !draft.trim()}>Ask FAQ assistant</Button>
      </div>
    </form>
    <footer className="enquiry-contact">
      <a className="btn" href={TELEGRAM_SUPPORT.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Ask Ragam bot on Telegram ↗</a>
      <p className="small">Ragam · @{TELEGRAM_SUPPORT.username}. Optional external bot; replies require its owner-operated service to be running. No enquiry text or workspace data is attached to this link. Availability has not been live-verified here.</p>
      {href ? <><a className="btn" href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Contact owner on Telegram ↗</a><p className="small">Destination: @{contactUsername}. Opens externally only when clicked. No enquiry text or workspace data is attached; send only what you choose. No guaranteed response time.</p></> : <p>No owner contact is configured. You can set a public username under Chat → Workspace preferences.</p>}
      <p className="small">Telegram automatic replies require a separately configured owner-side bot service. This website assistant does not send Telegram messages or read replies.</p>
    </footer>
  </dialog>
}
