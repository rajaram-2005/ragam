// Reviewed product support answers only. No model, network, workspace reads or
// business-policy guessing. Documentation paths are provenance, not live retrieval.
export const ENQUIRY_LIMITS = Object.freeze({ questionChars: 800, turns: 12 })
export const ENQUIRY_FAQ = Object.freeze([
  { id: 'privacy', question: 'Is my workspace private?',
    patterns: [/\b(private|privacy|data|files|credentials)\b/i, /\b(who can (see|read)|access my|read my|send my|share my)\b/i],
    answer: 'Each user runs an independent private workspace on their own device. Owner contact does not give the app owner access to your chats, files or credentials. Explicitly approved cloud-provider and remote-tool requests can send the selected content to those services. Local hosting is not a guarantee that every optional action stays on-device.',
    sources: ['docs/private-device-contact.md', 'docs/personal-self-host.md'] },
  { id: 'setup', question: 'How do I start Ragam?',
    patterns: [/\b(install|installation|setup|download|launch)\b/i, /\b(start|run|open) ragam\b/i, /\bwindows\b/i],
    answer: 'Run Ragam on your own device using the desktop package or personal self-host launcher. For source setup, install the prerequisites in the setup guide, run npm ci --prefix apps/web, then npm run self-host from the repository root. The launcher builds the UI and serves your private workspace on loopback. No central Ragam account, company host or VPN is required. Target-machine installation still needs testing; I cannot inspect your computer.',
    sources: ['docs/04-setup.md', 'docs/personal-self-host.md'] },
  { id: 'company', question: 'Do I need a company server or VPN?',
    patterns: [/\b(company|vpn|enrollment|enrolment|employee|team|shared server)\b/i],
    answer: 'No. Your device is your independent private workspace. The older shared-company connector is an advanced opt-in hidden by default under Chat → Workspace preferences. Showing it does not connect or enroll you. A real shared-team deployment is separate and optional. Hiding a previously used connector does not revoke its saved session; disconnect inside that screen first if needed.',
    sources: ['docs/private-device-contact.md', 'docs/company-workspace.md'] },
  { id: 'cost', question: 'Is Ragam free? What can cost money?',
    patterns: [/\b(free|cost|costs|price|prices|pricing|charge|charges|subscription|billing|payment|pay)\b/i],
    answer: 'The private-device design does not require a paid hosting subscription or company server. Your own internet, electricity and optional infrastructure can still cost money. Optional cloud providers bill your own provider account and require separate approval. Rate/credit drafts are not payable invoices; automatic payment collection and guaranteed monetary spending caps are not implemented. I cannot quote a custom plan, approve a payment or promise a refund.',
    sources: ['docs/private-device-contact.md', 'docs/feature-phases.md'] },
  { id: 'processing', question: 'Does Chat require a model or API key?',
    patterns: [/\b(model|models|api key|api keys|provider|providers|ollama|klyvaron|chat|offline|internet)\b/i],
    answer: 'Built-in Klyvaron processes text deterministically: inspection, extractive summaries, pattern extraction, outlines, lexical comparison, bounded calculation and source-based retrieval/answers. Lite/Pro/Max are resource profiles, not reasoning models. This path needs no model weights, provider key or network call. Optional model-backed Chat uses your explicitly selected compatible provider/model and transfer/cost approval. Ragam has no separate product offline mode.',
    sources: ['docs/33-model-independent-klyvaron.md', 'docs/provider-connection-center.md'] },
  { id: 'media', question: 'What can Image and Video generate?',
    patterns: [/\b(image|images|video|videos|photo|photos|cinematic|photorealistic|render|rendering|3d)\b/i],
    answer: 'Native Image and Video use bounded procedural HSG rendering, with Lite/Pro/Max resource profiles. They are not trained photorealistic or unrestricted cinematic models; native video is silent. Compatible external generation providers are optional, separately configured and can charge. I cannot generate or inspect your media from this help window.',
    sources: ['docs/creative-studios.md'] },
  { id: 'voice', question: 'Can Ragam transcribe or speak?',
    patterns: [/\b(voice|speech|speak|transcribe|transcription|recording|read aloud|tts|asr)\b/i],
    answer: 'Chat has opt-in read-aloud using an installed local browser/OS voice where supported, with explicit Read and Stop controls. Trained transcription and generated speech are not an operational service in the active model-independent product. Retained recording/legacy tests do not supply a usable trained speech runtime.',
    sources: ['docs/29-assistant-platform-parity.md', 'docs/workspace-feature-results.md'] },
  { id: 'tools', question: 'How do Plugins and MCP work?',
    patterns: [/\b(plugin|plugins|mcp|tools|tool call)\b/i],
    answer: 'Plugins and MCP are separate product areas. Remote endpoints must be compatible and explicitly configured by the operator. Review the exact destination, tool, arguments and data transfer before a call. Model proposals are untrusted and never execute automatically; adding a tool result to a Chat draft is a separate action. Catalogue entries or fixture tests do not prove that a real remote server is available.',
    sources: ['docs/28-user-managed-servers.md', 'docs/29-assistant-platform-parity.md'] },
  { id: 'tour', question: 'What are the five product areas?',
    patterns: [/\b(product tour|overview|five areas|product areas|what is ragam|what can ragam do)\b/i],
    answer: 'Ragam is a private self-hosted workspace, not a model or a central account service. Its five areas are Chat, Image, Video, Plugins and MCP. Provider Settings is a dialog; optional shared-company collaboration is inside Chat and hidden by default. Help answers reviewed product FAQs and does not perform your workspace tasks for you.',
    sources: ['README.md', 'docs/private-device-contact.md'] },
  { id: 'history', question: 'How do history, projects and pins work?',
    patterns: [/\b(history|saved conversation|projects|project labels|pinning|pins|transcript|export)\b/i],
    answer: 'Chat supports local saved conversations: open, search, continue and delete. Project labels, filters, pins and custom titles organize conversations; organization metadata is browser-local, not cross-device sync. Transcript controls include local search and Markdown export. Continuing with a different model can transfer earlier context only through the current reviewed request; the FAQ helper cannot read, recover or export your conversations.',
    sources: ['docs/29-assistant-platform-parity.md', 'discussed-features.md'] },
  { id: 'attachments', question: 'What can I attach to a request?',
    patterns: [/\b(attach|attachment|attachments|pdf|ocr|reference tray|reference file)\b/i],
    answer: 'Text and selectable PDF text can be extracted locally in the browser; scanned-PDF OCR is not implemented. Previewing or selecting a file is not permission to send it. Built-in Klyvaron handles text, not binary media understanding. Sending image/audio/video to a compatible optional model needs explicit per-request transfer approval. Creative Studios have a bounded local reference tray and a separately approved reference-analysis to editable-brief workflow. No automatic brief-to-generation action occurs.',
    sources: ['docs/29-assistant-platform-parity.md', 'docs/creative-studios.md'] },
  { id: 'memory', question: 'How do knowledge and memory stay under my control?',
    patterns: [/\b(knowledge|memory|memories|retrieval|documents|grounding)\b/i],
    answer: 'Local documents can be indexed for source-based retrieval, and optional approved memories can be managed locally. Context inclusion is explicit: uploading/indexing is not permission to transmit to a provider. Memory deletion has confirmation and duplicate-mutation guards. Built-in retrieval is bounded evidence matching, not a guarantee that a source is true or current. This support assistant cannot access that knowledge or memory.',
    sources: ['docs/33-model-independent-klyvaron.md', 'docs/29-assistant-platform-parity.md'] },
  { id: 'recovery', question: 'What happens if I stop a request or it fails?',
    patterns: [/\b(stop|cancel|cancellation|retry|failed request|restore draft|partial response)\b/i],
    answer: 'Stop cancels local processing/reads where supported; it cannot undo content already sent, provider processing or charges. Interrupted Chat keeps drafts and partial output for review. Restore draft never resends; resubmission is manual and requires fresh approval. Media status failures do not regenerate a job or prove vendor cancellation. Review existing outputs and possible charges before retrying; this bot does not cancel jobs for you.',
    sources: ['docs/personal-self-host.md', 'docs/creative-studios.md'] },
  { id: 'backup', question: 'How should I back up and restore?',
    patterns: [/\b(backup|backups|back up|restore|recovery drill)\b/i],
    answer: 'Stop the relevant instance and back up the complete private data directory or volume, including databases, encryption keys and artifacts. Encrypt backups and restrict access like credentials. Restore while stopped into a private location and retain the original backup. Use the instructions for your actual desktop/source/Compose installation; Compose Windows backup launchers are not a universal backup tool. Browser-only preferences and organization metadata are not included in Core data backups. Test recovery on the target machine; this helper cannot perform or verify it.',
    sources: ['docs/personal-self-host.md'] },
  { id: 'updates', question: 'How do I update safely?',
    patterns: [/\b(update|updates|upgrade|upgrades|new version)\b/i],
    answer: 'Before changing versions, back up your complete private data with the instance stopped and keep the original backup. Follow the setup/release instructions for your installation type, keep app code separate from private runtime data, and verify startup and saved data afterward. There is no automatic update or data migration performed by this FAQ helper, and it cannot promise compatibility with an arbitrary future version. Never post credentials or private backups to obtain support.',
    sources: ['docs/personal-self-host.md', 'docs/04-setup.md'] },
  { id: 'troubleshooting', question: 'Where do I start if something is not working?',
    patterns: [/\b(not working|troubleshoot|troubleshooting|unavailable|cannot connect|connection error|error message|broken)\b/i],
    answer: 'Check that your local Ragam instance is running and that its UI/API are reachable on your own device. For an optional provider, saving a connection, testing it, listing available models and performing approved inference are separate steps. Select an exact returned model and review the displayed recipient and possible costs. A catalogue entry is not proof of vendor access. Do not repeatedly resend an uncertain billed request. Contact the owner with a minimal redacted description if the documented checks do not resolve it; never share keys or private conversation dumps.',
    sources: ['docs/personal-self-host.md', 'docs/provider-connection-center.md'] },
  { id: 'security', question: 'What security and release checks are actually verified?',
    patterns: [/\b(security|vulnerability|vulnerabilities|signing|signed|release checks|ci checks)\b/i],
    answer: 'Security controls and fixture suites are distinct from fresh exact-commit scanner results, signed installers and target-OS qualification. Passing tests are not a penetration-test certificate or a guarantee of safety. Live provider access, Windows installation, local speech playback and real multi-device/network operations require their own authorized checks. See the documented release/evidence boundaries and report security concerns without posting secrets or private user data.',
    sources: ['SECURITY.md', 'docs/workspace-feature-qualification.md'] },
  { id: 'contact', question: 'How can I contact the owner?',
    patterns: [/\b(contact|owner|support|telegram|enquiry|enquiries|inquiry|inquiries|human)\b/i],
    answer: 'Use the optional Contact owner on Telegram link below, if configured. It opens the saved public username only when clicked and includes no prefilled message, chat history, files, usage data or credentials. You decide what to send in Telegram. This help assistant cannot send a message for you, read replies, verify the recipient or promise a response time. Contact preferences are under Chat → Workspace preferences.',
    sources: ['docs/private-device-contact.md'] },
])

const unapproved = /\b(refund|discount|warranty|guarantee|guaranteed|legal|contract|invoice|uptime|sla|roadmap|release date|when will|password|token|secret|balance|my account|my payment)\b/i
export function answerEnquiry(value) {
  const question = typeof value === 'string' ? value.trim() : ''
  if (!question || question.length > ENQUIRY_LIMITS.questionChars) return { kind: 'invalid', answer: `Ask a product question of 1–${ENQUIRY_LIMITS.questionChars} characters.`, matches: [] }
  if (/\bsk-[a-z0-9_-]{12,}|\b\d{6,}:[a-z0-9_-]{15,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(password|token|secret)\s*[:=]\s*\S+/i.test(question)) {
    return { kind: 'sensitive', answer: 'Do not paste passwords, API keys or bot tokens here. This help assistant does not need them. If you exposed a real credential, revoke/rotate it through the service that issued it. The submitted text was not added to this conversation.', matches: [] }
  }
  if (unapproved.test(question)) return { kind: 'unknown', answer: 'I do not have an approved answer for that specific policy, promise or account enquiry. I cannot inspect accounts, verify payments, commit to a roadmap or invent terms. Please contact the owner using the optional Telegram link and send only what you choose to share.', matches: [] }
  const matches = ENQUIRY_FAQ.filter(item => item.patterns.some(pattern => pattern.test(question)))
  // Several topics: offer choices instead of silently selecting the wrong policy.
  if (matches.length > 1) return { kind: 'choose', answer: 'Your question touches more than one FAQ topic. Choose a reviewed topic below; I will not guess which answer applies.', matches: matches.map(({ id }) => id) }
  if (matches.length === 1) {
    const { id, answer, sources } = matches[0]
    return { kind: 'faq', id, answer, sources: [...sources], matches: [] }
  }
  if (/^(hi|hello|hey|help|thanks|thank you)[!.?\s]*$/i.test(question)) return { kind: 'welcome', answer: 'Hello! I am Ragam’s automated FAQ assistant, not the owner or a general AI model. Choose a product topic or ask a short question. For anything outside the reviewed FAQs, contact the owner.', matches: [] }
  return { kind: 'unknown', answer: 'I do not have a reviewed answer to that enquiry. I answer documented product FAQs, not arbitrary questions, private account lookups or promises on behalf of the owner. Try a topic below or contact the owner on Telegram.', matches: [] }
}
export function answerFaq(id) {
  const item = ENQUIRY_FAQ.find(item => item.id === id)
  return item ? { kind: 'faq', id: item.id, answer: item.answer, sources: [...item.sources], matches: [] } : answerEnquiry('')
}
