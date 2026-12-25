import React, { useEffect, useRef, useState } from 'react'
import { createLocalSpeech, localSpeechVoices, LOCAL_SPEECH_TEXT_LIMIT } from '../local-speech.js'
import { Button } from './ui.jsx'

export default function LocalReadAloud({ text }) {
  const [voices, setVoices] = useState([]), [supported, setSupported] = useState(false)
  const [selected, setSelected] = useState(''), [status, setStatus] = useState('')
  const engine = useRef(null)
  useEffect(() => {
    const synthesis = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance
    if (!synthesis?.getVoices || typeof Utterance !== 'function') return
    const local = createLocalSpeech(synthesis, Utterance); engine.current = local
    setSupported(true)
    const update = () => { local.stop(); setStatus(''); setSelected(''); setVoices(localSpeechVoices(synthesis.getVoices())) }
    update(); synthesis.addEventListener?.('voiceschanged', update)
    return () => { synthesis.removeEventListener?.('voiceschanged', update); local.stop(); engine.current = null }
  }, [])
  useEffect(() => { engine.current?.stop(); setStatus('') }, [text])
  if (!supported) return null
  return <details className="local-read-aloud">
    <summary>Read aloud with a local OS voice</summary>
    <p className="small">Local voices only.</p>
    {!voices.length ? <p className="small">No local voice available. Remote voices are not offered.</p> : <>
      <select className="select" aria-label="Local read-aloud voice" value={selected} onChange={event => { engine.current?.stop(); setStatus(''); setSelected(event.target.value) }}>
        <option value="">Choose an installed local voice</option>
        {voices.map(voice => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang}</option>)}
      </select>
      <Button type="button" disabled={!selected || !text?.trim() || text.length > LOCAL_SPEECH_TEXT_LIMIT} onClick={() => {
        try { engine.current.start(text, selected, setStatus) } catch (error) { setStatus(error.message) }
      }}>Read this reply aloud</Button>
      <Button type="button" onClick={() => { engine.current?.stop(); setStatus('Playback stopped.') }}>Stop reading</Button>
    </>}
    {text?.length > LOCAL_SPEECH_TEXT_LIMIT ? <p className="small">This reply exceeds the {LOCAL_SPEECH_TEXT_LIMIT}-character playback limit; it will not be truncated silently.</p> : null}
    {status ? <p className="small" role="status">{status}</p> : null}
  </details>
}
