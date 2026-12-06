// Browser/OS playback only. No synthesis provider, fetch, download or microphone.
export const LOCAL_SPEECH_TEXT_LIMIT = 12000
export function localSpeechVoices(voices) {
  return Array.from(voices ?? []).filter(voice => voice.localService === true && typeof voice.voiceURI === 'string' && voice.voiceURI && typeof voice.lang === 'string')
}

export function createLocalSpeech(synthesis, Utterance) {
  let current = null
  return {
    start(text, voiceURI, notify = () => {}) {
      if (!synthesis || typeof Utterance !== 'function') throw Error('Local speech playback is not supported by this browser.')
      if (typeof text !== 'string' || !text.trim() || text.length > LOCAL_SPEECH_TEXT_LIMIT) throw Error(`Choose nonempty text of at most ${LOCAL_SPEECH_TEXT_LIMIT} characters; nothing was played.`)
      if (current || synthesis.speaking || synthesis.pending) throw Error('Speech playback is already active. Stop it before starting another reply.')
      const matches = localSpeechVoices(synthesis.getVoices()).filter(voice => voice.voiceURI === voiceURI)
      if (matches.length !== 1) throw Error('The selected local voice is missing or ambiguous. Choose a current local voice; no fallback was used.')
      const utterance = new Utterance(text)
      utterance.voice = matches[0]; utterance.lang = matches[0].lang
      const finish = state => { if (current !== utterance) return; current = null; notify(state) }
      utterance.onend = () => finish('Playback finished.')
      utterance.onerror = () => finish('Local playback failed. No remote voice was selected; retry only if you choose.')
      current = utterance
      try { synthesis.speak(utterance); notify('Playing with the selected local OS voice.') }
      catch { current = null; throw Error('Local speech could not start. No fallback was used.') }
    },
    stop() {
      if (!current) return
      const previous = current; current = null
      previous.onend = null; previous.onerror = null
      synthesis.cancel()
    },
  }
}
