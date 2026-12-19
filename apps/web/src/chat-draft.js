// Local-only Chat composer draft persistence and live budget math. No provider
// calls, credentials, model weights or binary attachment bytes are handled here.
// Binary attachment content is intentionally never written to storage (quota and
// leak safety); a restored draft shows the text and the user re-adds files.
import { CHAT_FILE_LIMITS } from './chat-files.js'

const STORAGE_KEY = 'ragam.chat-draft.v1'
export const CHAT_MESSAGE_CHAR_LIMIT = 100_000

function browserStorage() {
  try { return globalThis.localStorage ?? null } catch { return null }
}

const cleanString = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '')

// Keep only the safe, local-only subset: the typed text plus engine/mode and
// bounded option selections. Never persist attachments, messages, approvals or
// provider identity.
function normalizeDraft(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) return null
  const prompt = cleanString(value.prompt, CHAT_MESSAGE_CHAR_LIMIT)
  if (!prompt.trim()) return null
  const draft = { version: 1, prompt }
  if (value.processingMode === 'klyvaron' || value.processingMode === 'provider') draft.processingMode = value.processingMode
  if (value.processorTier === 'lite' || value.processorTier === 'pro' || value.processorTier === 'max') draft.processorTier = value.processorTier
  if (typeof value.processorTask === 'string') draft.processorTask = value.processorTask.slice(0, 40)
  if (Array.isArray(value.processorAdditionalTasks)) {
    draft.processorAdditionalTasks = value.processorAdditionalTasks
      .filter((task) => typeof task === 'string')
      .slice(0, 8)
      .map((task) => task.slice(0, 40))
  }
  if (typeof value.temperature === 'string') draft.temperature = value.temperature.slice(0, 8)
  if (typeof value.maxTokens === 'string') draft.maxTokens = value.maxTokens.slice(0, 8)
  return draft
}

/** Read a previously saved draft, or null when none/blocked/invalid. */
export function readChatDraft(storage = browserStorage()) {
  if (!storage) return null
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return null
    return normalizeDraft(JSON.parse(raw))
  } catch { return null }
}

/** Best-effort persistence of the local-only draft; returns false when empty or blocked. */
export function writeChatDraft(value, storage = browserStorage()) {
  const draft = normalizeDraft({ version: 1, ...value })
  if (!draft) return false
  if (!storage) return false
  try { storage.setItem(STORAGE_KEY, JSON.stringify(draft)); return true } catch { return false }
}

/** Remove any saved draft. Harmless when storage is missing or blocked. */
export function clearChatDraft(storage = browserStorage()) {
  if (!storage) return false
  try { storage.removeItem(STORAGE_KEY); return true } catch { return false }
}

// Text attachments are wrapped in a fixed marker envelope when sent, so the
// effective character cost is the extracted text plus a small per-file overhead.
const TEXT_WRAPPER_OVERHEAD = 64

/** Live budget for the current composer state, against the documented Chat limits. */
export function computeChatBudget({ prompt = '', attachments = [] } = {}) {
  const safeAttachments = Array.isArray(attachments) ? attachments : []
  const promptChars = typeof prompt === 'string' ? prompt.length : 0
  let attachedTextChars = 0
  let mediaBytes = 0
  let fileCount = 0
  for (const file of safeAttachments) {
    if (!file || typeof file !== 'object') continue
    fileCount += 1
    if (typeof file.text === 'string') attachedTextChars += file.text.length + TEXT_WRAPPER_OVERHEAD
    if (['image', 'audio', 'video'].includes(file.kind)) mediaBytes += Number(file.size) || 0
  }
  const combinedChars = promptChars + attachedTextChars
  const charOver = combinedChars > CHAT_MESSAGE_CHAR_LIMIT
  const filesOver = fileCount > CHAT_FILE_LIMITS.files
  const mediaOver = mediaBytes > CHAT_FILE_LIMITS.mediaBytesTotal
  return {
    promptChars,
    attachedTextChars,
    combinedChars,
    charLimit: CHAT_MESSAGE_CHAR_LIMIT,
    charOver,
    fileCount,
    fileLimit: CHAT_FILE_LIMITS.files,
    filesOver,
    mediaBytes,
    mediaLimit: CHAT_FILE_LIMITS.mediaBytesTotal,
    mediaOver,
    over: charOver || filesOver || mediaOver,
  }
}
