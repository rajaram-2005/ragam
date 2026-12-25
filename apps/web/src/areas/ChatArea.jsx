import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api, streamChat } from '../api.js'
import { Banner, Button, CopyButton, Disclosure, Field, Note } from '../components/ui.jsx'
import { KnowledgePanel, MemoryPanel, HistoryPanel, SkillsPanel } from '../components/ContextPanels.jsx'
import GettingStarted from '../components/GettingStarted.jsx'
import ChatToolRunner from '../components/ChatToolRunner.jsx'
import ChatRequestReview from '../components/ChatRequestReview.jsx'
import LocalReadAloud from '../components/LocalReadAloud.jsx'
import OwnerDevicesPanel from '../components/OwnerDevicesPanel.jsx'
import { chatFailureAdvice, chatReviewMatches } from '../chat-workflow.js'
import { recommendationsForProfile } from '../profile.js'
import { CHAT_FILE_LIMITS, messageWithChatFiles, readChatAttachment } from '../chat-files.js'
import { CHAT_MESSAGE_CHAR_LIMIT, clearChatDraft, computeChatBudget, readChatDraft, writeChatDraft } from '../chat-draft.js'
import { CHAT_TRANSCRIPT_SEARCH_LIMIT, cleanPinnedIds, contextLimitLabel, downloadMarkdownFile, highlightSegments, isClearSearchKey, isSearchShortcut, isStopShortcut, messageText, normalizeSearchQuery, outputLimitLabel, replaceLastMessage, replaceLastTurn, selectVisibleMessages, transcriptToMarkdown, transcriptToPlainText, validateStructuredOutput, withMessageId } from '../chat-transcript.js'
import { buildLocalOrchestrationContext, buildLocalOrchestrationEnvelope, ORCHESTRATION_CAPABILITY_OPTIONS } from '../orchestration-client.js'
import { setSetupGuideDismissed, setupGuideDismissed } from '../onboarding.js'

const PROCESSOR_PROFILE_TASK_LIMITS = Object.freeze({ lite: 2, pro: 5, max: 8 })
const PROCESSOR_TASK_OPTIONS = Object.freeze([
  { id: 'summarize', label: 'Extractive summary' }, { id: 'inspect', label: 'Inspect input' },
  { id: 'extract', label: 'Pattern-based extraction' }, { id: 'outline', label: 'Build outline' },
  { id: 'retrieve', label: 'Retrieve local knowledge' }, { id: 'answer', label: 'Show local evidence for a query (no generated answer)' },
  { id: 'compare', label: 'Compare text lexically' }, { id: 'calculate', label: 'Calculate arithmetic' },
])
const BUILT_IN_RECOMMENDATIONS = [
  { id: 'summarize', number: '01', title: 'Summarize a passage', detail: 'Select informative sentences from the original text', prompt: 'Summarize the most informative original sentences in this passage:\n\n' },
  { id: 'inspect', number: '02', title: 'Inspect supplied text', detail: 'See bounded counts, structure and input metadata', prompt: 'Inspect this text and report its bounded metadata:\n\n' },
  { id: 'extract', number: '03', title: 'Extract common patterns', detail: 'Find supported dates, email addresses, URLs and phone-like strings', prompt: 'Extract supported dates, email addresses, URLs and phone-like strings from this text:\n\n' },
  { id: 'outline', number: '04', title: 'Build a short outline', detail: 'Create an outline from headings and source sentences', prompt: 'Build a short outline from the following text:\n\n' },
]

// Replies longer than this render collapsed with a Show more toggle; the full text
// stays in the transcript and is always available via Copy/Export.
const COLLAPSE_LIMIT = 1400
function truncateText(value, max) {
  if (value.length <= max) return value
  const cut = value.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return `${lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut.replace(/\s+$/, '')}…`
}

export default function ChatArea({ provider, readiness, refreshReadiness, onSettings, onProfile, profile, account, industryMode = false, industryPrompt = '', onIndustryPromptConsumed }) {
  const gatewayModels = provider?.models ?? []
  const hasSelectableModels = gatewayModels.length > 0
  const preferredDefault = readiness?.provider?.selectedModel || provider?.selectedModel || ''

  const [messages, setMessages] = useState([]), [prompt, setPrompt] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(null)
  const [model, setModel] = useState(preferredDefault), [saving, setSaving] = useState(false)
  const [loadedSavedSession, setLoadedSavedSession] = useState(false), [loadedSavedSessionHasMedia, setLoadedSavedSessionHasMedia] = useState(false)
  const [showSetupGuide, setShowSetupGuide] = useState(() => !setupGuideDismissed())
  const [attachments, setAttachments] = useState([]), [attachmentError, setAttachmentError] = useState(''), [mediaConsent, setMediaConsent] = useState(false)
  const [offeredTools, setOfferedTools] = useState([]), [toolsConsent, setToolsConsent] = useState(false), [nativeSearchConsent, setNativeSearchConsent] = useState(false)
  const [useKnowledge, setUseKnowledge] = useState(false), [useMemory, setUseMemory] = useState(false), [allowSensitive, setAllowSensitive] = useState(false)
  const [processingMode, setProcessingMode] = useState('klyvaron')
  useEffect(() => { if (readiness?.localRuntime) setProcessingMode('provider') }, [Boolean(readiness?.localRuntime)])
  const [processorTier, setProcessorTier] = useState('lite'), [processorTask, setProcessorTask] = useState('summarize')
  const [processorAdditionalTasks, setProcessorAdditionalTasks] = useState([])
  const processorTasks = [processorTask, ...processorAdditionalTasks.filter((task) => task !== processorTask)]
  const processorTaskLimitExceeded = processorTasks.length > PROCESSOR_PROFILE_TASK_LIMITS[processorTier]
  const modelIndependent = processingMode === 'klyvaron'
  const recommendations = modelIndependent ? BUILT_IN_RECOMMENDATIONS : recommendationsForProfile(profile)
  const [comparisonInput, setComparisonInput] = useState(''), [saveProcessedInput, setSaveProcessedInput] = useState(false)
  const [searchQuery, setSearchQuery] = useState(''), [pinnedIds, setPinnedIds] = useState(new Set()), [pinnedOnly, setPinnedOnly] = useState(false)
  const [expandedIds, setExpandedIds] = useState(new Set()), [atBottom, setAtBottom] = useState(true)
  const [structuredOutputCheck, setStructuredOutputCheck] = useState(false), [transcriptNotice, setTranscriptNotice] = useState('')
  const [orchestrationCapability, setOrchestrationCapability] = useState('document.parse'), [orchestrationProfile, setOrchestrationProfile] = useState('lite')
  const [orchestrationPlanResult, setOrchestrationPlanResult] = useState(null), [orchestrationRunResult, setOrchestrationRunResult] = useState(null)
  const [orchestrationError, setOrchestrationError] = useState(''), [orchestrationBusy, setOrchestrationBusy] = useState(false)
  const orchestrationAbort = useRef(null)
  const [temperature, setTemperature] = useState('0.2'), [maxTokens, setMaxTokens] = useState('512'), [sessionId, setSessionId] = useState(null), [skill, setSkill] = useState(''), [style, setStyle] = useState(''), [styles, setStyles] = useState([])
  const [approvedReview, setApprovedReview] = useState(null), [requestStatus, setRequestStatus] = useState('')
  const abort = useRef(null), thread = useRef(null), composerInput = useRef(null), searchInput = useRef(null)
  const normalizedSearchQuery = normalizeSearchQuery(searchQuery)
  const visibleMessages = useMemo(() => selectVisibleMessages(messages, { query: normalizedSearchQuery, pinnedOnly, pinnedIds }), [messages, normalizedSearchQuery, pinnedOnly, pinnedIds])
  const pinnedMessages = useMemo(() => messages.map((message, index) => ({ message, index })).filter(({ message }) => pinnedIds.has(message.id)), [messages, pinnedIds])
  const budget = useMemo(() => computeChatBudget({ prompt, attachments }), [prompt, attachments])

  useEffect(() => {
    setModel(readiness?.provider?.selectedModel || provider?.selectedModel || '')
  }, [readiness?.provider?.selectedModel, provider?.selectedModel, provider?.revision])
  useEffect(() => () => {
    abort.current?.abort()
  }, [])
  // Restore a locally saved draft once on mount. Only text and local-only mode/option
  // selections are restored; attachments are never persisted, so the user re-adds them.
  // Model selection is left to the readiness-driven default (no silent substitution).
  useEffect(() => {
    const draft = readChatDraft()
    if (!draft) return
    setPrompt(draft.prompt)
    if (draft.processingMode) setProcessingMode(draft.processingMode)
    if (draft.processorTier) setProcessorTier(draft.processorTier)
    if (draft.processorTask) setProcessorTask(draft.processorTask)
    if (Array.isArray(draft.processorAdditionalTasks)) setProcessorAdditionalTasks(draft.processorAdditionalTasks)
    if (draft.temperature) setTemperature(draft.temperature)
    if (draft.maxTokens) setMaxTokens(draft.maxTokens)
    setTranscriptNotice('Draft restored from a previous session. Re-attach any files before sending.')
    composerInput.current?.focus()
  }, [])
  // Persist the local-only draft as the user types; an empty draft is removed, not stored.
  useEffect(() => {
    if (prompt.trim()) writeChatDraft({ prompt, processingMode, processorTier, processorTask, processorAdditionalTasks, temperature, maxTokens })
    else clearChatDraft()
  }, [prompt, processingMode, processorTier, processorTask, processorAdditionalTasks, temperature, maxTokens])
  // The preference is read from the server, never inferred from what is typed here.
  useEffect(() => { api.styles().then((data) => { setStyles(data.styles); setStyle(data.preference?.style ?? '') }).catch(() => {}) }, [])
  useEffect(() => { if (thread.current) thread.current.scrollTop = thread.current.scrollHeight }, [messages])
  // Track whether the transcript is scrolled to the bottom so the jump-to-latest
  // control only appears when the user has deliberately scrolled up to read history.
  useEffect(() => {
    const el = thread.current
    if (!el || typeof el.addEventListener !== 'function') return
    const onScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight
      setAtBottom(distance < 40)
    }
    el.addEventListener('scroll', onScroll)
    onScroll()
    return () => el.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => {
    setPinnedIds((current) => {
      const next = cleanPinnedIds(current, messages)
      return next.size === current.size && [...current].every((id) => next.has(id)) ? current : next
    })
  }, [messages])
  useEffect(() => { if (pinnedOnly && pinnedMessages.length === 0) setPinnedOnly(false) }, [pinnedOnly, pinnedMessages.length])
  useEffect(() => {
    if (!industryPrompt) return
    setPrompt(industryPrompt)
    onIndustryPromptConsumed?.()
  }, [industryPrompt, onIndustryPromptConsumed])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onKeyDown = (event) => {
      if (isSearchShortcut(event)) {
        event.preventDefault()
        searchInput.current?.focus()
        searchInput.current?.select?.()
        return
      }
      if (isStopShortcut(event) && busy) {
        event.preventDefault()
        abort.current?.abort()
        return
      }
      if (isClearSearchKey(event) && (searchQuery || pinnedOnly)) {
        event.preventDefault()
        setSearchQuery('')
        setPinnedOnly(false)
        setTranscriptNotice('')
        composerInput.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, searchQuery, pinnedOnly])

  const requestReview = useMemo(() => ({
    provider: provider?.kind, endpoint: provider?.baseUrl, revision: provider?.revision,
    model, processingMode, prompt, attachments, messages, sessionId,
    temperature, maxTokens, useKnowledge, useMemory, allowSensitive,
    nativeSearchConsent, toolsConsent, offeredTools, skill, style, industryMode,
  }), [provider?.kind, provider?.baseUrl, provider?.revision, model, processingMode,
    prompt, attachments, messages, sessionId, temperature, maxTokens, useKnowledge,
    useMemory, allowSensitive, nativeSearchConsent, toolsConsent, offeredTools, skill, style, industryMode])
  const requestApproved = chatReviewMatches(approvedReview, requestReview)
  useEffect(() => { setApprovedReview(null) }, [requestReview])
  useEffect(() => {
    setApprovedReview(null); setMediaConsent(false); setToolsConsent(false)
    setNativeSearchConsent(false); setAllowSensitive(false)
  }, [provider?.revision, provider?.kind, model, processingMode])

  const selectedModelEvidence = provider?.modelDetails?.find((entry) => entry.id === model) ?? null
  const industryUnsupported = Boolean(!modelIndependent && industryMode && selectedModelEvidence?.instructionTuned === false)
  const selectedModelReady = Boolean(model && gatewayModels.includes(model))
  const setSetupGuideOpen = (open) => {
    setShowSetupGuide(open)
    setSetupGuideDismissed(!open)
  }

  const send = async (event) => {
    event.preventDefault(); if (abort.current || busy || saving || (!prompt.trim() && !attachments.length) || (!modelIndependent && !model)) return
    if (modelIndependent && processorTaskLimitExceeded) { setError(Error(`The ${processorTier.toUpperCase()} profile permits at most ${PROCESSOR_PROFILE_TASK_LIMITS[processorTier]} task(s). Remove a processing step or choose a larger profile.`)); return }
    if (modelIndependent && processorTasks.includes('compare') && !comparisonInput.trim()) { setError(Error('Add comparison text for the lexical comparison task.')); return }
    if (!modelIndependent && industryUnsupported) { setError(Error('Manufacturing Operations mode needs a model documented as instruction-tuned. Switch the mode off or choose a compatible Chat model.')); return }
    if (!modelIndependent && !requestApproved) { setError(Error('Review the recipient, exact model and possible charges, then approve this one Chat request.')); return }
    const content = messageWithChatFiles(prompt, attachments)
    const mediaAttachments = attachments.filter((file) => ['image', 'audio', 'video'].includes(file.kind))
    if (modelIndependent && mediaAttachments.length) {
      setError(Error('The built-in Klyvaron processor handles text and locally extracted document text only. It does not interpret image, audio or video bytes.'))
      return
    }
    const allowedMediaKinds = new Set(provider?.chatInputKinds ?? [])
    const unsupportedMedia = mediaAttachments.filter((file) => !allowedMediaKinds.has(file.kind))
    if (unsupportedMedia.length) {
      setError(Error(`The selected Chat wire cannot send ${[...new Set(unsupportedMedia.map((file) => file.kind))].join(', ')} attachments. Choose a compatible listed provider; no fallback will occur.`))
      return
    }
    if (mediaAttachments.length && !mediaConsent) {
      setError(Error('Before sending, confirm that these selected media files may be transferred to the selected provider.'))
      return
    }
    if (!modelIndependent && nativeSearchConsent && !provider?.chatNativeSearch) {
      setError(Error('Provider-native search is not available on the selected Chat wire.'))
      return
    }
    if (!modelIndependent && toolsConsent && offeredTools.length && !provider?.chatTools) {
      setError(Error('Function tool proposals are not available on the selected Chat wire.'))
      return
    }
    if (content.length > 100_000) {
      setError(Error('The question and attached text exceed the 100,000-character message limit. Remove a file or shorten the question.'))
      return
    }
    const providerText = messageWithChatFiles(prompt, attachments.filter((file) => !['image', 'audio', 'video'].includes(file.kind)))
    const providerContent = mediaAttachments.length
      ? [{ type: 'text', text: providerText }, ...mediaAttachments.map(({ kind, name, mimeType, data }) => ({ type: kind, name, mimeType, data }))]
      : content
    const controller = new AbortController(); abort.current = controller
    const history = [...messages.filter((m) => !m.failed).map(({ role, content }) => ({ role, content })), { role: 'user', content: providerContent }]
    const attachmentLabels = attachments.map(({ name, kind, size }) => ({ name, kind, size }))
    const userMessage = withMessageId({ role: 'user', content, draftPrompt: prompt, attachments: attachmentLabels })
    const assistantMessage = withMessageId({ role: 'assistant', content: '', pending: true, requestLabel: modelIndependent ? 'Klyvaron Processor' : `${provider?.name ?? 'Selected provider'} · ${model}` })
    setBusy(true); setError(null); setAllowSensitive(false); setApprovedReview(null); setRequestStatus('Preparing request…')
    setMessages((old) => [...old, userMessage, assistantMessage])
    let text = '', completed = false
    try {
      let id = sessionId
      if (!id) { const s = await api.startSession(content.slice(0, 80), { signal: controller.signal }); id = s.id; setSessionId(id) }
      if (modelIndependent) {
        const result = await api.processKlyvaron({
          tier: processorTier,
          input: providerText,
          tasks: processorTasks,
          ...(processorTasks.includes('compare') ? { comparisonInput } : {}),
          useKnowledge,
          useMemory,
          saveToKnowledge: saveProcessedInput,
          title: `Klyvaron ${processorTasks.join(' + ')} input`,
          sessionId: id,
        }, { signal: controller.signal })
        text = result.text
        completed = true
        setMessages((old) => replaceLastMessage(old, { role: 'assistant', content: result.text, meta: result, pending: false }))
      } else {
        await streamChat({
          messages: history,
          model,
          sessionId: id,
          temperature: Number(temperature),
          maxTokens: Number(maxTokens),
          ...(industryMode ? { industryMode: 'manufacturing' } : {}),
          useKnowledge,
          useMemory,
          ...(nativeSearchConsent ? { nativeSearch: true } : {}),
          ...(toolsConsent && offeredTools.length ? { tools: offeredTools } : {}),
          ...(skill ? { skill } : {}),
          ...(style ? { style } : {}),
          authorization: {
            confirmed: true,
            providerRevision: provider?.revision ?? 0,
            includeContext: useKnowledge || useMemory,
            allowSensitive,
            mediaConfirmed: mediaAttachments.length > 0 && mediaConsent,
            nativeSearchConfirmed: nativeSearchConsent,
            toolsConfirmed: toolsConsent && offeredTools.length > 0,
          },
        }, {
          signal: controller.signal,
          onEvent: ({ name, data }) => {
            if (name === 'redaction') setMessages(old => replaceLastMessage(old, { redacted: data.findings.length > 0 }))
            if (name === 'delta') { setRequestStatus('Receiving response…'); text += data.text; setMessages((old) => replaceLastMessage(old, { role: 'assistant', content: text, pending: true, failed: false })) }
            if (name === 'done') { completed = true; setMessages((old) => replaceLastMessage(old, { role: 'assistant', content: data.text, meta: data, pending: false, failed: false })) }
          },
        })
      }
      if (!completed) throw Error('The response did not complete. Your draft is retained.')
      setRequestStatus('Response completed. No follow-up request was sent.')
      setPrompt((draft) => draft.trim() === prompt.trim() ? '' : draft)
      setAttachments([])
      setAttachmentError('')
    } catch (e) {
      const advice = chatFailureAdvice(e, { stopped: controller.signal.aborted })
      setError(Object.assign(Error(advice.message), { recovery: advice.recovery }))
      setRequestStatus(controller.signal.aborted ? 'Stopped; review before sending again.' : 'Not completed; review before sending again.')
      setMessages((old) => replaceLastTurn(old, { failed: true }, { content: text, failed: true, pending: false }))
    } finally { abort.current = null; setBusy(false); setMediaConsent(false); setToolsConsent(false); setNativeSearchConsent(false); setSaveProcessedInput(false); refreshReadiness?.() }
  }

  const retry = (index) => {
    // Restore text only: never resend, remove partial output or reuse approvals.
    if (abort.current || busy || saving) return
    const failedUser = messages[index]
    if (!failedUser?.failed || failedUser.role !== 'user') return
    setAttachments([]); setApprovedReview(null); setToolsConsent(false); setNativeSearchConsent(false); setAllowSensitive(false)
    setTranscriptNotice('Draft text restored without sending. Reattach any files and review the current recipient and charges. Earlier partial output is retained.')
    setAttachmentError('')
    setMediaConsent(false)
    setPrompt(failedUser.draftPrompt ?? failedUser.content)
    composerInput.current?.focus()
  }

  const useStarter = (value, task) => {
    if (modelIndependent && PROCESSOR_PROFILE_TASK_LIMITS[processorTier] && PROCESSOR_TASK_OPTIONS.some((item) => item.id === task)) setProcessorTask(task)
    setPrompt(value)
    composerInput.current?.focus()
  }
  const addToolResultToDraft = (value) => {
    setPrompt((current) => current.trim() ? `${current.trim()}\n\n${value}` : value)
    composerInput.current?.focus()
  }
  const attachChatFiles = async (event) => {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    const additions = []
    const problems = []
    let chars = attachments.reduce((sum, file) => sum + (file.text?.length ?? 0), 0)
    let mediaBytes = attachments.filter((file) => ['image', 'audio', 'video'].includes(file.kind)).reduce((sum, file) => sum + file.size, 0)
    for (const file of selected) {
      if (attachments.length + additions.length >= CHAT_FILE_LIMITS.files) {
        problems.push(`Attach no more than ${CHAT_FILE_LIMITS.files} files per message.`)
        break
      }
      try {
        const attachment = await readChatAttachment(file)
        if (['image', 'audio', 'video'].includes(attachment.kind)) {
          if (!(provider?.chatInputKinds ?? []).includes(attachment.kind)) {
            problems.push(`${attachment.kind} attachments cannot be sent through the currently selected Chat wire. Choose a compatible provider; there is no fallback.`)
            continue
          }
          if (mediaBytes + attachment.size > CHAT_FILE_LIMITS.mediaBytesTotal) {
            problems.push(`Binary attachments are limited to ${(CHAT_FILE_LIMITS.mediaBytesTotal / 1024 / 1024).toFixed(0)} MiB total.`)
            continue
          }
          mediaBytes += attachment.size
        } else {
          if (chars + (attachment.text?.length ?? 0) > CHAT_FILE_LIMITS.charsTotal) {
            problems.push(`Attached and extracted text is limited to ${CHAT_FILE_LIMITS.charsTotal.toLocaleString()} characters total.`)
            continue
          }
          chars += attachment.text?.length ?? 0
        }
        additions.push({ ...attachment, id: `${Date.now()}-${additions.length}-${attachment.name}` })
      } catch (caught) { problems.push(caught.message) }
    }
    if (additions.length) {
      setAttachments((current) => [...current, ...additions].slice(0, CHAT_FILE_LIMITS.files))
      setMediaConsent(false)
    }
    setAttachmentError(problems.join(' '))
  }
  const clearTranscriptState = () => {
    setSearchQuery('')
    setPinnedIds(new Set())
    setPinnedOnly(false)
    setTranscriptNotice('')
  }
  const togglePinned = (id) => {
    if (!id) return
    setPinnedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const exportCurrentTranscript = () => {
    const markdown = transcriptToMarkdown(visibleMessages.map(({ message }) => message), {
      query: normalizedSearchQuery,
      pinnedOnly,
      pinnedIds,
    })
    const exported = downloadMarkdownFile(markdown)
    setTranscriptNotice(exported
      ? `Exported ${visibleMessages.length} visible message${visibleMessages.length === 1 ? '' : 's'} as Markdown.`
      : 'This browser blocked the local Markdown export. No data left the page.')
  }
  const copyCurrentTranscript = async () => {
    const text = transcriptToPlainText(visibleMessages.map(({ message }) => message), {
      query: normalizedSearchQuery, pinnedOnly, pinnedIds,
    })
    try {
      if (globalThis.navigator?.clipboard?.writeText) await globalThis.navigator.clipboard.writeText(text)
      else throw Error('clipboard unavailable')
      setTranscriptNotice(`Copied ${visibleMessages.length} visible message${visibleMessages.length === 1 ? '' : 's'} as text.`)
    } catch {
      setTranscriptNotice('This browser blocked copying the transcript. No data left the page.')
    }
  }
  const toggleExpanded = (id) => {
    if (!id) return
    setExpandedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const reviseMessage = (message) => {
    const text = messageText(message)
    if (!text.trim()) return
    setPrompt(text)
    setAttachments([])
    setApprovedReview(null)
    setTranscriptNotice('Loaded a previous message into the composer. Review and send when ready.')
    composerInput.current?.focus()
  }
  const scrollToLatest = () => {
    const el = thread.current
    if (!el) return
    if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight })
    else el.scrollTop = el.scrollHeight
    setAtBottom(true)
  }
  const renderMessageText = (message) => {
    const fallback = message.pending
      ? (modelIndependent ? 'Processing with deterministic Klyvaron workflows…' : 'Waiting for the gateway…')
      : 'No completed response.'
    const text = messageText(message) || fallback
    if (!normalizedSearchQuery) return text
    return highlightSegments(text, normalizedSearchQuery).map((segment, index) => segment.match
      ? <mark className="chat-search-hit" key={index}>{segment.text}</mark>
      : <span key={index}>{segment.text}</span>)
  }
  const structuredValidationFor = (message) => structuredOutputCheck && message.role === 'assistant' && !message.pending
    ? validateStructuredOutput(messageText(message))
    : null
  const runLocalOrchestration = async (mode) => {
    const controller = new AbortController()
    orchestrationAbort.current = controller
    setOrchestrationBusy(true)
    setOrchestrationError('')
    const envelope = buildLocalOrchestrationEnvelope({ prompt, capability: orchestrationCapability, profile: orchestrationProfile })
    const context = buildLocalOrchestrationContext(prompt, orchestrationCapability)
    try {
      const result = mode === 'plan'
        ? await api.orchestrationPlan(envelope, { signal: controller.signal })
        : await api.orchestrationExecute({ envelope, context }, { signal: controller.signal })
      if (mode === 'plan') setOrchestrationPlanResult(result)
      else setOrchestrationRunResult(result)
    } catch (caught) {
      setOrchestrationError(caught?.message ?? 'Local orchestration failed.')
    } finally {
      orchestrationAbort.current = null
      setOrchestrationBusy(false)
    }
  }

  const openSavedSession = (session) => {
    if (abort.current || busy || saving) return
    if (!session?.id || !Array.isArray(session.turns)) {
      setError(Error('This saved conversation could not be opened because its transcript was unavailable.'))
      return
    }
    setRequestStatus(''); setApprovedReview(null)
    setMessages(session.turns
      .filter((turn) => ['user', 'assistant'].includes(turn.role))
      .map((turn) => withMessageId({ role: turn.role, content: turn.content, historical: true })))
    setSessionId(session.id)
    setPrompt('')
    setAttachments([])
    setAttachmentError('')
    setLoadedSavedSessionHasMedia(session.turns.some((turn) => typeof turn.content === 'string' && /\[Attached (?:image|audio|video):/.test(turn.content)))
    setLoadedSavedSession(true)
    setMediaConsent(false)
    setError(null)
    clearTranscriptState()
  }
  const handleDeletedSession = (id) => {
    if (id !== sessionId) return
    setMessages([])
    setSessionId(null)
    setLoadedSavedSession(false)
    setLoadedSavedSessionHasMedia(false)
    setPrompt('')
    setError(null)
    clearTranscriptState()
  }

  const resetConversation = () => {
    if (abort.current || busy || saving) return
    setRequestStatus(''); setApprovedReview(null)
    setMessages([]); setSessionId(null); setLoadedSavedSession(false); setLoadedSavedSessionHasMedia(false)
    setMediaConsent(false); setToolsConsent(false); setNativeSearchConsent(false); setError(null)
    setPrompt(''); setAttachments([]); setAttachmentError(''); clearTranscriptState()
    clearChatDraft()
  }

  return <div className="online-chat chat-shell">
    {industryMode ? <Banner tone="info" title="Manufacturing Operations">
      <Note terse="Safety-first context added to this request." detail={modelIndependent ? 'The deterministic Klyvaron processor can inspect or summarize supplied text, but it does not provide manufacturing advice or operate equipment.' : 'Safety-first context is added to this text Chat request for the selected gateway model. This does not train model weights or guarantee correct advice. Retrieved files are included only when you separately enable Knowledge and approve context transfer; verify every action against approved site procedures.'} />
    </Banner> : null}
    {industryUnsupported ? <Banner tone="bad" title="Model cannot use this mode">
      <Note terse="Choose an instruction-tuned Chat model." detail="The provider's catalogue does not mark this model as instruction-tuned. Turn Manufacturing Operations mode off or choose a compatible Chat model; Ragam will not switch models for you." />
    </Banner> : null}

    <aside className="chat-sidebar" aria-label="Chat workspace controls">
      <GettingStarted
        providerReady={Boolean(provider?.configured)}
        modelReady={selectedModelReady}
        modelIndependent={modelIndependent}
        onSettings={onSettings}
        onUseExample={() => useStarter('The project stores supplied knowledge in an account-isolated local index. Retrieval uses deterministic token ranking. A user can delete saved knowledge at any time.')}
        onDismiss={() => setSetupGuideOpen(false)}
        hidden={!showSetupGuide}
      />
      {!modelIndependent && !showSetupGuide && !provider?.configured ? <Banner tone="info" title="Connect an optional model provider"><Note terse="Klyvaron works without a model." detail="If you switch to the optional provider engine, connect using your own API key. Provider API use may incur charges and follow that provider's policies." /><Button onClick={onSettings}>Choose a provider</Button></Banner> : null}

      <section className="chat-sidebar-card" aria-label="Engine and model">
        <h3 className="chat-sidebar-title">Engine &amp; model</h3>
        <div className="chat-model-fields">
          <Field label="Processing engine">
            <select aria-label="Processing engine" className="select" value={processingMode} disabled={busy} onChange={(event) => { setProcessingMode(event.target.value); setMediaConsent(false); setError(null) }}>
              <option value="klyvaron">Klyvaron built-in (no AI model)</option>
              <option value="provider">Optional connected AI provider</option>
            </select>
          </Field>
          {modelIndependent ? <>
            <Field label="Klyvaron tier">
              <select aria-label="Klyvaron tier" className="select" value={processorTier} disabled={busy} onChange={(event) => setProcessorTier(event.target.value)}>
                <option value="lite">Lite · concise local workflows</option>
                <option value="pro">Pro · larger context and multi-step workflows</option>
                <option value="max">Max · largest bounded workflows</option>
              </select>
            </Field>
            <Field label="Processing task">
              <select aria-label="Klyvaron processing task" className="select" value={processorTask} disabled={busy} onChange={(event) => {
                const next = event.target.value
                setProcessorTask(next)
                setProcessorAdditionalTasks((current) => current.filter((task) => task !== next))
              }}>
                {PROCESSOR_TASK_OPTIONS.map((task) => <option key={task.id} value={task.id}>{task.label}</option>)}
              </select>
            </Field>
            <details className="processor-task-details">
              <summary>Additional independent steps ({processorTasks.length - 1} selected)</summary>
              <p className="small">Selected tasks each process the same input independently; they are not chained. {processorTier.toUpperCase()} allows up to {PROCESSOR_PROFILE_TASK_LIMITS[processorTier]} task(s). Retrieval uses local account data only when you separately opt in below.</p>
              <div role="group" aria-label="Additional independent Klyvaron tasks">
                {PROCESSOR_TASK_OPTIONS.filter((task) => task.id !== processorTask).map((task) => {
                  const checked = processorAdditionalTasks.includes(task.id)
                  const atLimit = processorTasks.length >= PROCESSOR_PROFILE_TASK_LIMITS[processorTier]
                  return <label className="checkbox" key={task.id}>
                    <input type="checkbox" checked={checked} disabled={busy || (!checked && atLimit)} onChange={(event) => {
                      const enabled = event.target.checked
                      setProcessorAdditionalTasks((current) => enabled
                        ? [...current, task.id]
                        : current.filter((item) => item !== task.id))
                    }} />
                    {task.label}
                  </label>
                })}
              </div>
            </details>
            {processorTaskLimitExceeded ? <p className="small" role="alert">This task set exceeds the {processorTier.toUpperCase()} profile limit. Remove steps or choose a larger profile.</p> : null}
          </> : null}
          <Field label="Optional provider">
            <span className="chat-provider-value"><i className="chat-provider-dot" aria-hidden="true" />{modelIndependent ? 'Not used by built-in processor' : (provider?.name ?? 'No provider connected')}</span>
          </Field>
          <Field label="Optional model" hint="Used only with the optional provider engine. No silent substitution: the built-in Klyvaron processor never loads weights.">
            <select aria-label="Model" className="select" value={model} disabled={modelIndependent || busy || saving || !hasSelectableModels} onChange={async (e) => { const next = e.target.value; setSaving(true); setError(null); try { await api.selectModel(next, { providerId: provider?.kind, providerRevision: provider?.revision }); setModel(next); setMediaConsent(false); setToolsConsent(false); setNativeSearchConsent(false); await refreshReadiness?.() } catch (err) { setError(err) } finally { setSaving(false) } }}>
              <option value="" disabled>Choose a model</option>
              {gatewayModels.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </Field>
        </div>

        <details className="context-section chat-evidence">
          <summary>Engine &amp; evidence details</summary>
          <p className="small chat-model-note">
            {modelIndependent
              ? `Klyvaron deterministic processor · ${processorTier.toUpperCase()} · tasks: ${processorTasks.join(', ')} · no model, weights, training, download, provider or network call.`
              : `${provider?.baseUrl || 'No gateway configured'} · Listed models are not inference-verified until a request succeeds.`}
          </p>
          {modelIndependent ? <Banner tone="info" title="Model-independent Klyvaron processing">
            <Note terse="Local, deterministic, no model." label="Details" detail="Uses deterministic parsing, extractive ranking, local retrieval and bounded arithmetic. It does not train or download AI models and does not claim open-ended language reasoning. Text and locally extracted document text only; binary image, audio and video understanding are not included." />
          </Banner> : null}
          {modelIndependent && processorTasks.includes('compare') ? <Field label="Comparison text">
            <textarea aria-label="Comparison text" className="textarea" value={comparisonInput} disabled={busy} maxLength={100000} onChange={(event) => setComparisonInput(event.target.value)} placeholder="Paste the second text to compare lexically…" />
          </Field> : null}
          {selectedModelEvidence?.capabilities ? <p className="small chat-capability-evidence" aria-label="Selected model capability evidence">
            Provider catalogue for {selectedModelEvidence.name ?? model}: input {(selectedModelEvidence.capabilities.input ?? ['unknown']).join(', ')}, output {(selectedModelEvidence.capabilities.output ?? ['unknown']).join(', ')}, streaming {selectedModelEvidence.capabilities.streaming ?? 'unknown'}, image input {selectedModelEvidence.capabilities.imageInput ?? 'unknown'}, tools {provider?.chatTools && selectedModelEvidence.capabilities.tools === 'not_exposed_by_ragam' ? 'unknown' : selectedModelEvidence.capabilities.tools ?? 'unknown'}.
            {selectedModelEvidence.capabilities.provenance?.source ? ` Evidence source: ${selectedModelEvidence.capabilities.provenance.source}.` : ''}
            {' '}Catalogue metadata is not an inference or modality test. This wire accepts function schemas, but the selected model may not support them. Search and function calls are opt-in; any returned function call is a proposal, never automatic execution.
          </p> : model ? <p className="small chat-capability-evidence">This provider has not supplied capability evidence for the selected model. Ragam does not infer image, search, audio or tool support from a model name.</p> : null}
          <p className="small chat-provider-fabric" aria-label="Provider fabric evidence">
            Provider fabric: {readiness?.providerFabric?.counts?.total ?? 'unknown'} catalogued · {readiness?.providerFabric?.counts?.local ?? 0} local · {readiness?.providerFabric?.counts?.cloud ?? 0} cloud · {readiness?.providerFabric?.counts?.unknown ?? 0} unknown · evidence {readiness?.providerFabric?.evidenceState ?? 'unknown'} · live qualification {readiness?.providerFabric?.liveQualification?.state ?? 'not_requested'}.
          </p>
          <p className="small chat-context-limit" aria-label="Selected engine and context evidence">
            {modelIndependent
              ? 'Route: local deterministic Klyvaron · no provider, model context window, weights or network call. Context limits are bounded input/task limits, not a model context window. Evidence state: implemented and contract-tested; live provider verification is not applicable.'
              : `Route: optional provider with no silent substitution · context limit ${contextLimitLabel(selectedModelEvidence)} · max output ${outputLimitLabel(selectedModelEvidence)}. Evidence state: catalogue metadata, contract-tested only; not live-verified.`}
          </p>
          {loadedSavedSession ? <p className="small chat-history-disclosure" role="status">Saved conversation opened. The earlier provider/model was not recorded. When you press Send, this visible transcript will be processed by the selected engine.{loadedSavedSessionHasMedia ? ' Earlier binary media is not stored in history; reattach it if you want an optional model provider to inspect it again.' : ''}</p> : null}
        </details>
      </section>

      <details className="context-section workspace-tools"><summary>Tools &amp; context</summary>
        <details className="context-section"><summary>Conversation history</summary><HistoryPanel sessionId={sessionId} onOpen={openSavedSession} onDelete={handleDeletedSession} disabled={busy || saving} /></details>
        <details className="context-section"><summary>Use a connected MCP tool (manual, optional)</summary><ChatToolRunner onAddResult={addToolResultToDraft} onToolsChange={setOfferedTools} /></details>
        <details className="context-section"><summary>Optional files &amp; knowledge</summary><KnowledgePanel /></details>
        <details className="context-section"><summary>Optional approved memory</summary><MemoryPanel /></details>
        <details className="context-section"><summary>Reviewed procedure (optional)</summary><SkillsPanel value={skill} onChange={setSkill} account={account} model={model} provider={provider} /></details>
        <details className="context-section orchestration-panel"><summary>Phase 3–9 local orchestration</summary>
        <Note terse="Local workflows only." label="Details" detail="Contract-tested local workflows only. Live provider calls, model inference, sandboxes, deployments, telemetry and release publication are refused; unknown capabilities are never substituted." />
        <div className="orchestration-row">
          <Field label="Capability"><select aria-label="Local orchestration capability" className="select" value={orchestrationCapability} onChange={(event) => setOrchestrationCapability(event.target.value)} disabled={orchestrationBusy}>
            {ORCHESTRATION_CAPABILITY_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select></Field>
          <Field label="Profile"><select aria-label="Local orchestration profile" className="select" value={orchestrationProfile} onChange={(event) => setOrchestrationProfile(event.target.value)} disabled={orchestrationBusy}>
            <option value="lite">Lite</option><option value="pro">Pro</option><option value="max">Max</option>
          </select></Field>
          <Button type="button" className="ghost small" disabled={orchestrationBusy || !prompt.trim()} onClick={() => runLocalOrchestration('plan')}>Preview local workflow</Button>
          <Button type="button" className="ghost small" disabled={orchestrationBusy || !prompt.trim()} onClick={() => runLocalOrchestration('execute')}>Run local workflow</Button>
          {orchestrationBusy ? <Button type="button" variant="danger" onClick={() => orchestrationAbort.current?.abort()}>Stop</Button> : null}
        </div>
        {orchestrationError ? <p className="small chat-attachment-error" role="status">{orchestrationError}</p> : null}
        {orchestrationPlanResult ? <pre className="code orchestration-output" aria-label="Local workflow plan">{JSON.stringify(orchestrationPlanResult, null, 2).slice(0, 4000)}</pre> : null}
        {orchestrationRunResult ? <pre className="code orchestration-output" aria-label="Local workflow result">{JSON.stringify(orchestrationRunResult, null, 2).slice(0, 4000)}</pre> : null}
        </details>
        <OwnerDevicesPanel account={account} />
      </details>
    </aside>

    <main className="chat-main">
      <div className="row between chat-topbar">
        <div className="chat-topbar-model">
          <span className="chat-provider-dot" aria-hidden="true" />
          <strong>{modelIndependent ? 'Klyvaron built-in' : (provider?.name ?? 'No provider connected')}</strong>
          <span className="chat-online-label"><i aria-hidden="true" />Online</span>
        </div>
        <div className="chat-topbar-actions">
          <Button className="ghost small" type="button" aria-expanded={showSetupGuide} aria-controls="chat-getting-started" onClick={() => setSetupGuideOpen(!showSetupGuide)}>Setup guide</Button>
          <Button disabled={busy} onClick={resetConversation}>New conversation</Button>
          <Button className="chat-settings-button" disabled={busy} onClick={onSettings}>Provider Settings</Button>
        </div>
      </div>

      <div className="chat-transcript-tools" role="search" aria-label="Transcript tools">
        <input
          ref={searchInput}
          className="input chat-search-input"
          aria-label="Search transcript"
          aria-controls="chat-transcript"
          type="search"
          value={searchQuery}
          maxLength={CHAT_TRANSCRIPT_SEARCH_LIMIT}
          disabled={!messages.length}
          placeholder="Search transcript"
          onChange={(event) => { setSearchQuery(normalizeSearchQuery(event.target.value)); setTranscriptNotice('') }}
        />
        <span className="chat-transcript-count" role="status">{visibleMessages.length} of {messages.length} visible</span>
        <label className="checkbox chat-pinned-filter">
          <input type="checkbox" checked={pinnedOnly} disabled={!pinnedMessages.length} onChange={(event) => { setPinnedOnly(event.target.checked); setTranscriptNotice('') }} />Pinned only
        </label>
        <Button type="button" className="ghost small" disabled={!visibleMessages.length} onClick={exportCurrentTranscript}>Export Markdown</Button>
        <Button type="button" className="ghost small" disabled={!visibleMessages.length} onClick={copyCurrentTranscript}>Copy text</Button>
        {transcriptNotice ? <span className="small chat-transcript-notice" role="status">{transcriptNotice}</span> : null}
      </div>
      {pinnedMessages.length ? <div className="chat-pinned-list" aria-label="Pinned messages">
        <strong>Pinned messages ({pinnedMessages.length})</strong>
        <ul>{pinnedMessages.map(({ message, index }) => <li key={message.id ?? index}>
          <span>{message.role === 'user' ? 'You' : 'Assistant'}: {messageText(message).replace(/\s+/g, ' ').slice(0, 120) || '(no text)'}</span>
          <Button type="button" className="ghost small" aria-label={`Unpin message ${index + 1}`} onClick={() => togglePinned(message.id)}>Unpin</Button>
        </li>)}</ul>
      </div> : null}

      {!atBottom && visibleMessages.length ? <div className="chat-jump-latest"><Button type="button" className="ghost small" onClick={scrollToLatest}>Jump to latest ↓</Button></div> : null}
      <div className="thread" id="chat-transcript" ref={thread} aria-live="polite" aria-label="Conversation transcript">
        {visibleMessages.length ? visibleMessages.map(({ message: m, index: i }) => (
          <div className={`message ${m.role}${pinnedIds.has(m.id) ? ' pinned' : ''}`} data-role={m.role} key={m.id ?? i}>
            <div className="message-head">
              <strong className="message-role">{m.historical && m.role === 'assistant' ? 'Earlier assistant reply' : m.role === 'user' ? 'You' : m.meta?.engine ? 'Klyvaron Processor' : m.meta?.modelId ?? m.requestLabel ?? model}</strong>
              <div className="message-actions" style={{ marginLeft: 'auto' }}>
                {messageText(m) ? <CopyButton text={messageText(m)} label="Copy" className="ghost small" /> : null}
                {m.role === 'user' && messageText(m) ? <Button type="button" className="ghost small" aria-label={`Revise message ${i + 1}`} onClick={() => reviseMessage(m)}>Revise</Button> : null}
                <Button type="button" className="ghost small" aria-pressed={pinnedIds.has(m.id)} aria-label={pinnedIds.has(m.id) ? `Unpin message ${i + 1}` : `Pin message ${i + 1}`} onClick={() => togglePinned(m.id)}>{pinnedIds.has(m.id) ? 'Unpin' : 'Pin'}</Button>
              </div>
            </div>
            {(() => {
              const full = messageText(m)
              const long = full.length > COLLAPSE_LIMIT
              const expanded = expandedIds.has(m.id)
              const shown = long && !expanded ? truncateText(full, COLLAPSE_LIMIT) : full
              return <>
                <div className="message-body message-text" style={{ whiteSpace: 'pre-wrap' }}>{expanded ? renderMessageText(m) : shown}</div>
                {long ? <button type="button" className="chat-collapse-toggle" aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} message ${i + 1}`} onClick={() => toggleExpanded(m.id)}>{expanded ? 'Show less' : 'Show more'}</button> : null}
              </>
            })()}
            {(() => { const check = structuredValidationFor(m); return check ? <small className={check.ok ? 'chat-json-ok' : 'chat-json-fail'}>Client-side JSON syntax check: {check.ok ? `PASS (${check.kind})` : `FAIL — ${check.error}`}. No provider schema was enforced; the reply is shown unchanged.</small> : null })()}
            {m.meta?.toolCalls?.length ? <div className="chat-tool-proposals" role="status"><strong>Provider function-call proposals — not executed</strong><p className="small">Review before running. Nothing runs automatically.</p>{m.meta.toolCalls.map((call, index) => <details key={`${call.name}-${index}`}><summary>{call.name}</summary><pre className="code">{JSON.stringify(call.arguments, null, 2)}</pre></details>)}</div> : null}
            {(() => { const sources = m.meta?.grounding?.sources ?? m.meta?.grounding?.provider?.sources ?? []; return sources.length ? <div className="chat-grounding-sources"><strong>Provider search sources</strong><ul>{sources.map((source, index) => <li key={`${source.url}-${index}`}><a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a></li>)}</ul><small>Sources were returned by the provider; verify them independently.</small></div> : null })()}
            {m.role === 'assistant' && !m.pending && !m.failed && messageText(m) ? <LocalReadAloud text={messageText(m)} /> : null}
            {m.attachments?.length ? <small>Attached: {m.attachments.map((file) => `${file.kind} ${file.name}`).join(', ')}. Binary content is not stored in this transcript.</small> : null}
            {m.redacted ? <small>Credential-like content was redacted before transfer.</small> : null}
            {m.failed ? <small>Not completed {m.role === 'user' ? <Button type="button" className="ghost small" disabled={busy || saving} onClick={() => retry(i)}>Restore draft</Button> : null}</small> : null}
            {m.meta ? (m.meta.engine === 'klyvaron-deterministic-v1' ? <small>Processed by {m.meta.engine} · tier {m.meta.tier} · modelUsed: false · weightsUsed: false · networkUsed: false{m.meta.persistence?.requested ? ' · saved to local knowledge by explicit request' : ''}</small> : <small>Executed online via {m.meta.provider ?? provider?.name ?? 'the gateway'}{m.meta.redaction?.findings?.length ? ' · credentials redacted' : ''}</small>) : null}
            {typeof m.meta?.providerModel === 'string' && m.meta.providerModel !== m.meta.modelId ? <small>Reported model: {m.meta.providerModel}</small> : null}
            {m.meta?.industryMode === 'manufacturing' ? <small>Manufacturing Operations guidance was applied to this text Chat request; verify the answer against your approved procedures.</small> : null}
            {m.meta?.skill ? <small>Procedure used: {m.meta.skill.name} v{m.meta.skill.version}</small> : null}
            {m.meta?.styleAudit && !m.meta.styleAudit.ok ? <small>Style check: {m.meta.styleAudit.violations.join(', ')}. The answer is shown unchanged; it was not rewritten.</small> : null}
            {m.meta?.grounding?.citations?.length ? <details><summary>File references sent with this request</summary><ul>{m.meta.grounding.citations.map((c, index) => <li key={index}>{c.ref} · {c.title ?? c.documentId}</li>)}</ul></details> : null}
          </div>
        )) : <div className="chat-welcome">
          <div className="chat-welcome-mark" aria-hidden="true"><span>R</span><i /></div>
          <p className="chat-welcome-eyebrow">RAGAM · YOUR WORKSPACE</p>
          <h2>{profile?.name ? `What would you like to work through, ${profile.name}?` : 'What would you like to work through?'}</h2>
          <p className="chat-welcome-copy">{modelIndependent ? 'Choose a supported local task and supply text or an arithmetic expression. These starters match the built-in processor’s bounded capabilities; nothing is sent until you press Send.' : profile?.profession ? `A few starting points for ${profile.profession}. Choose one to draft a prompt; nothing is sent until you press Send.` : 'Choose an available model, then start with a question or one of these ideas. Nothing is sent until you press Send.'}</p>
          {!profile?.profession ? <Button className="ghost small profile-welcome-action" type="button" onClick={onProfile}>Add your name and profession for tailored ideas</Button> : null}
          <div className="chat-starter-grid" aria-label="Draft prompt ideas">
            {recommendations.map((item) => <button className="chat-starter" type="button" key={item.id} onClick={() => useStarter(item.prompt, item.id)}>
              <span className="chat-starter-number">{item.number}</span>
              <span className="chat-starter-copy"><strong>{item.title}</strong><small>{item.detail}</small></span>
              <span className="chat-starter-arrow" aria-hidden="true">↗</span>
            </button>)}
          </div>
        </div>}
      </div>

      {requestStatus ? <p className="small" role="status">{requestStatus}</p> : null}
      {error ? <Banner tone="bad" title={error.message}>{error.recovery ? <p>{error.recovery}</p> : null}</Banner> : null}
      <form onSubmit={send}>
        <div className="composer">
          <div className="composer-row">
            <textarea
              ref={composerInput}
              className="textarea"
              aria-label={modelIndependent ? 'Input for Klyvaron processing' : 'Message your selected model'}
              value={prompt}
              onChange={(e) => { setPrompt(e.target.value); setMediaConsent(false) }}
              placeholder={modelIndependent ? 'Paste text or enter a bounded task…' : 'Message your selected model…'}
              maxLength={CHAT_MESSAGE_CHAR_LIMIT}
              disabled={busy}
              rows={1}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing && !e.isComposing) { e.preventDefault(); send(e) }
              }}
            />
          </div>
          <div className="chat-budget" role="status" aria-live="polite">
            <span className={budget.charOver ? 'over' : ''}>{budget.combinedChars.toLocaleString('en-US')} / {budget.charLimit.toLocaleString('en-US')} chars</span>
            <span className={budget.filesOver ? 'over' : ''}>{budget.fileCount} / {budget.fileLimit} files</span>
            {budget.mediaBytes > 0 ? <span className={budget.mediaOver ? 'over' : ''}>{(budget.mediaBytes / (1024 * 1024)).toFixed(1)} / {(budget.mediaLimit / (1024 * 1024)).toFixed(0)} MiB media</span> : null}
          </div>
          {budget.over ? <p className="small chat-budget-error" role="alert">This message is over a Chat limit. Shorten the text or remove a file before sending.</p> : null}
          {!modelIndependent ? <ChatRequestReview
            provider={provider} model={model} historyCount={messages.filter(message => !message.failed).length}
            useKnowledge={useKnowledge} useMemory={useMemory} approved={requestApproved}
            disabled={busy || saving || !selectedModelReady}
            onApprove={approved => setApprovedReview(approved ? requestReview : null)}
          /> : null}
          <div className="chat-attachment-box">
            <Note
              terse={`Attach up to ${CHAT_FILE_LIMITS.files} files.`}
              detail={modelIndependent ? 'Text/PDF text extraction stays in this browser; only extracted text is processed locally. Image, audio and video bytes are not interpreted by this engine.' : 'Text/PDF extraction stays in this browser; the extracted text joins your message only when you press Send. Images, audio and video are encoded only when you press Send, after the per-turn transfer approval below. Binary media is not saved in conversation history. File selection never calls a provider. Actual model modality may be unknown; unsupported models can refuse, with no fallback. Vendor use may incur charges.'}
            />
            <Field label="Attach text, PDF, image, audio or video">
              <input
                aria-label="Attach files to this message"
                type="file"
                accept=".txt,.md,.csv,.json,.log,.pdf,.jpg,.jpeg,.png,.webp,.gif,.wav,.mp3,.m4a,.ogg,.flac,.mp4,.webm,text/plain,text/markdown,text/csv,application/json,application/pdf,image/jpeg,image/png,image/webp,image/gif,audio/*,video/mp4,video/webm"
                multiple
                disabled={busy || attachments.length >= CHAT_FILE_LIMITS.files}
                onChange={attachChatFiles}
              />
            </Field>
            {attachmentError ? <p className="small chat-attachment-error" role="status">{attachmentError}</p> : null}
            {attachments.length ? <ul className="chat-attachment-list" aria-label="Attached files">{attachments.map((file) => <li key={file.id}>
              <div><strong>{file.name}</strong> <span className="small">{file.kind} · {file.size.toLocaleString()} bytes · inspected in this browser</span>
                {file.text !== undefined ? <details><summary>Review extracted text before sending</summary><pre className="code chat-attachment-preview">{file.text}</pre></details> : null}
                {file.kind === 'image' ? <details><summary>Preview image locally</summary><img className="chat-attachment-image" src={`data:${file.mimeType};base64,${file.data}`} alt={`Local preview of ${file.name}`} /></details> : null}
                {file.kind === 'audio' ? <details><summary>Preview audio locally</summary><audio controls src={`data:${file.mimeType};base64,${file.data}`} /></details> : null}
                {file.kind === 'video' ? <details><summary>Preview video locally</summary><video controls preload="metadata" src={`data:${file.mimeType};base64,${file.data}`} /></details> : null}
              </div>
              <Button type="button" className="ghost small" aria-label={`Remove ${file.name}`} disabled={busy} onClick={() => { setAttachments((current) => current.filter((item) => item.id !== file.id)); setMediaConsent(false) }}>Remove</Button>
            </li>)}</ul> : null}
            {!modelIndependent && attachments.some((file) => ['image', 'audio', 'video'].includes(file.kind)) ? <label className="checkbox chat-media-consent"><input type="checkbox" checked={mediaConsent} disabled={busy} onChange={(event) => setMediaConsent(event.target.checked)} />I approve sending these selected binary attachments to {provider?.name ?? 'the selected provider'} with this one Chat request. The selected model's support may be unknown and the provider may retain data or charge for use.</label> : null}
          </div>
          {provider?.chatNativeSearch ? <label className="checkbox chat-media-consent"><input type="checkbox" checked={nativeSearchConsent} disabled={busy} onChange={(event) => setNativeSearchConsent(event.target.checked)} />I approve provider-native web search for this one request to {provider?.name ?? 'the selected provider'}. The provider and its search service may receive the query and prompt context; data may be retained and charges may apply. OpenAI-compatible endpoints must implement Responses API web search; OpenRouter uses its documented openrouter:web_search tool. No Chat Completions fallback is attempted. Search is not enabled unless checked.</label> : null}
          {offeredTools.length ? <label className="checkbox chat-media-consent"><input type="checkbox" checked={toolsConsent} disabled={busy || !provider?.chatTools} onChange={(event) => setToolsConsent(event.target.checked)} />I approve sending {offeredTools.length} selected MCP function schema{offeredTools.length === 1 ? '' : 's'} to {provider?.name ?? 'the selected provider'} for this request. The model may propose a call; Ragam will never execute it automatically.</label> : null}
          {offeredTools.length && !provider?.chatTools ? <p className="small">The current Chat wire cannot receive function tool schemas. Choose a supported provider; no fallback occurs.</p> : null}
          <div className="composer-actions">
            <details style={{ display: 'inline-block' }}>
              <summary style={{ listStyle: 'none', cursor: 'pointer', fontSize: 'var(--font-size-xs)', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>Context &amp; options</summary>
              <div style={{ padding: '10px 0 4px' }}>
                <div className="row" style={{ marginBottom: 8 }}>
                  <Field label="Temperature"><input className="input" type="number" min="0" max="2" step="0.1" value={temperature} onChange={(e) => setTemperature(e.target.value)} style={{ width: 90 }} /></Field>
                  <Field label="Max tokens"><input className="input" type="number" min="1" max="8192" value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} style={{ width: 90 }} /></Field>
                </div>
                <label className="checkbox"><input type="checkbox" checked={useKnowledge} onChange={(e) => setUseKnowledge(e.target.checked)} />{modelIndependent ? 'Search my account-local knowledge' : 'Send matching file excerpts to this gateway'}</label>
                <label className="checkbox"><input type="checkbox" checked={useMemory} onChange={(e) => setUseMemory(e.target.checked)} />{modelIndependent ? 'Search my approved local memories' : 'Send matching approved memories to this gateway'}</label>
                {modelIndependent ? <label className="checkbox"><input type="checkbox" checked={saveProcessedInput} disabled={busy} onChange={(e) => setSaveProcessedInput(e.target.checked)} />Save this supplied text to my local knowledge base after successful processing</label> : null}
                {!modelIndependent ? <label className="checkbox"><input type="checkbox" checked={allowSensitive} onChange={(e) => setAllowSensitive(e.target.checked)} />I authorize sensitive content in this request and selected context to be sent to this gateway (one request)</label> : null}
                <label className="checkbox"><input type="checkbox" checked={structuredOutputCheck} onChange={(e) => setStructuredOutputCheck(e.target.checked)} />Validate assistant replies as JSON in this browser (syntax only; no provider schema, no rewriting and no live-verification claim)</label>
                <Field label="Response style" hint="A preference you set. It changes how an answer is phrased, not the facts or the result; the server checks the reply and never rewrites it.">
                  <select aria-label="Response style" className="select" value={style} disabled={busy} onChange={async (event) => { const next = event.target.value; setStyle(next); try { await api.setStyle(next || null) } catch (err) { setError(err) } }}>
                    <option value="">No style instruction</option>
                    {styles.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </Field>
              </div>
            </details>
            {busy ? <Button type="button" variant="danger" onClick={() => abort.current?.abort()}>{modelIndependent ? 'Stop processing' : 'Stop generation'}</Button> : <Button type="submit" variant="primary" disabled={saving || budget.over || (modelIndependent && processorTaskLimitExceeded) || (!modelIndependent && (!selectedModelReady || !requestApproved)) || industryUnsupported || (!prompt.trim() && !attachments.length)}>Send</Button>}
          </div>
        </div>
        <div className="chat-composer-foot"><span>Enter to send <b>·</b> Shift + Enter for a new line <b>·</b> Ctrl/⌘+K search <b>·</b> Esc clear <b>·</b> Ctrl/⌘+Shift+S stop</span><span>{modelIndependent ? `Klyvaron ${processorTier.toUpperCase()} · deterministic local processing · no model, weights or network` : 'Sent to the selected provider · charges and retention policies may apply'}</span></div>
      </form>
    </main>
  </div>
}
