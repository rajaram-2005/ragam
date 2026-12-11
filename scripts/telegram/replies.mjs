import { answerEnquiry, answerFaq, ENQUIRY_FAQ } from '../../apps/web/src/enquiry-faq.js'
import { TELEGRAM_SUPPORT } from '../../apps/web/src/support-identity.js'
const DISCLOSURE = TELEGRAM_SUPPORT.name + ' automated product FAQ — reviewed guidance, not the owner or a general AI model.'
export const BOT_PRIVACY = 'Messages you send this bot go through Telegram and are processed on the operator’s bot service. No access to your private Ragam workspace is provided. The service does not retain enquiry text or chat IDs on disk; short-lived chat IDs/counters in RAM enforce rate limits. Only the bot identity and update checkpoint are stored. Telegram has its own retention/privacy rules; /clear does not delete Telegram messages. Do not send secrets, private files or payment details. This bot has no model/tool/account access and does not verify payments or promise response times.'
const topics = () => ENQUIRY_FAQ.map(item => `/topic ${item.id} — ${item.question}`).join('\n')
export function createReply(text, ownerUsername, botUsername) {
  const contact = `Owner contact (optional): https://t.me/${ownerUsername}\nNothing is forwarded automatically. Choose what to send to the owner.`
  if (typeof text !== 'string') return `${DISCLOSURE}\n\nOnly text enquiries are supported. Attachments are not downloaded. Use /topics or /privacy.\n\n${contact}`
  const input = text.trim()
  const command = /^\/([a-z]+)(?:@([A-Za-z0-9_]+))?(?:\s+(.*))?$/i.exec(input)
  if (command?.[2] && command[2].toLowerCase() !== botUsername.toLowerCase()) return null
  let answer
  if (command) {
    const [, name, , argument] = command
    switch (name.toLowerCase()) {
      case 'start': case 'help':
        return `${DISCLOSURE}\n\nAsk a short product question or choose a topic. No paid AI calls or private-workspace access.\n\n${topics()}\n\n/privacy — processing and retention\n/owner — human contact\n/clear — explain conversation reset\n\n${contact}`
      case 'topics': return `${DISCLOSURE}\n\n${topics()}`
      case 'privacy': return `${DISCLOSURE}\n\n${BOT_PRIVACY}`
      case 'owner': return `${DISCLOSURE}\n\n${contact}`
      case 'clear': return `${DISCLOSURE}\n\nThis bot keeps no conversation history to clear. Its rate-limit counters expire in RAM. This command does not delete Telegram messages or the update checkpoint. Manage Telegram message deletion within Telegram.\n\n${contact}`
      case 'topic': answer = answerFaq(argument?.trim()); break
      default: return `${DISCLOSURE}\n\nUnknown command. Use /help or /topics.`
    }
  } else answer = answerEnquiry(input)
  const sources = answer.sources?.length ? `\n\nReviewed sources (bundled, not live retrieval):\n${answer.sources.join('\n')}` : ''
  const choices = answer.matches.length ? `\n\n${answer.matches.map(id => `/topic ${id} — ${ENQUIRY_FAQ.find(item => item.id === id).question}`).join('\n')}` : ''
  // Text is never echoed; no parse_mode, HTML, quoted user input or implicit AI call.
  // Website-specific help-window wording is kept accurate for this transport.
  const body = answer.id === 'contact' ? contact : answer.answer.replace('from this help window', 'through this FAQ bot').replace('using the optional Telegram link', 'using /owner').replace('on Telegram.', 'using /owner.')
  return `${DISCLOSURE}\n\n${body}${choices}${sources}\n\n${contact}`
}
