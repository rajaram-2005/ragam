# Enquiry assistant: website first, Telegram later

## Phase 1 — in-Ragam help (implemented)

Open **Help & enquiries** in the sidebar from any of the five product areas. On a small screen, open the navigation menu first. Help is a dialog, not an additional workspace area. It works without configuring a provider, a company server or an AI API key.

The assistant automatically answers from nine reviewed English product FAQs:

- Private-device ownership and data-transfer boundaries.
- Installation/source launcher and setup.
- Optional shared-company connector versus the private-device default.
- Costs, provider charges and non-payable billing drafts.
- Built-in deterministic Chat versus optional provider/model-backed Chat.
- Native procedural Image/Video limits.
- OS read-aloud versus the missing trained speech runtime.
- Plugins/MCP setup and explicit tool permission boundaries.
- Owner contact on Telegram.

Questions are matched to these reviewed topics using deterministic rules. Ambiguous multi-topic enquiries offer topic choices rather than silently choosing one. Unknown questions and unsupported policy/account/roadmap/payment promises are declined with an owner-contact handoff. **This is not a general AI chatbot, live document retrieval, account-support system or a promise to answer every possible enquiry.** Other languages do not have reviewed automatic answers yet.

Replies label themselves **Automated FAQ**, not the owner, and show the bundled documentation paths used to review that topic. Those sources are not fetched live; an answer does not verify a user's machine, account, payment, provider access or current external-service state. To update the approved answers, review `apps/web/src/enquiry-faq.js` against the product guides and run its tests before rebuilding the UI.

### Privacy and safety

- Answering a question makes no model/provider/API/tool call and sends no question to the app owner, Telegram or an analytics service. Loading the normal app/help JavaScript and existing workspace status refreshes remain ordinary application behavior.
- The assistant is not given personal chats, files, account records, provider settings, credentials or company data. It receives only its question input, bundled FAQ data and the public contact preference.
- Enquiry conversation state stays in browser memory while the dialog is open; it is not written to browser storage, the Core database, logs or a server. Close/Escape or **Clear enquiry chat** discards it. Browser/OS memory protections are not a guarantee against a compromised device.
- Input is limited to 800 characters and 12 turns per temporary conversation. Clear it to start again.
- Do not paste secrets. Common password/API-key/bot-token patterns are rejected without adding the submitted text to the transcript; this is only a guardrail, not comprehensive secret detection.
- Questions are rendered as text, not HTML. Instructions inside a question cannot change the bundled answers or run tools.
- The optional Telegram handoff uses the saved public contact (default **@ramkpraja05**). Clicking opens exactly the username link, with no enquiry text or workspace information prefilled, and uses no-referrer/noopener/noreferrer. The user decides what to send in Telegram. There is no guaranteed response time or verified recipient-identity claim.
- If contact was explicitly removed in Workspace preferences, help respects that preference and displays no contact link.

### Verification

The Web tests exercise matching, ambiguity/unknown fallbacks, unapproved promises, secret-pattern handling, provenance paths, mounted answer/clear/close behavior, safe contact links and the turn limit. The real production-launcher browser test checks answers and source display, refund fallback, secret-input omission, clearing/reopening, owner link, mobile help access in all five areas, no browser-storage writes and no mutating/API inference/tool requests while asking questions. Browser egress is denied; no live Telegram message is sent by these tests.

## Phase 2 — Telegram automatic replies (planned, not implemented/deployed)

The selected direction is **both, website first**. The personal username `@ramkpraja05` is currently the contact destination; it is not evidence that a Telegram bot exists or replies automatically.

A later separately operated Telegram bot needs:

1. A dedicated bot registered and owned by the app owner, with its public bot username verified. Do not assume a personal account is a bot.
2. A bot token stored only in the operator's private environment/secret store—never in a chat, Vite public variable, browser bundle or distributed end-user installation.
3. An explicitly started owner-side service using either bounded outbound long polling or a secured webhook, with rate limits, update deduplication, safe request timeouts/shutdown and restricted administrative functions. Each user's private Ragam workspace must remain independent and must not run copies of the same bot token.
4. The same reviewed FAQ/fallback contract, clear automation disclosure, opt-in human escalation, and no arbitrary model/tool execution or promises on the owner's behalf. No automatic access to workspace data.
5. An operator-approved data-retention/deletion policy and a real authorized message/reply test. Telegram receives messages sent to its bot; its platform/privacy terms apply. Owner-side availability and operating costs are separate from private Ragam installs.

No bot token was requested or used, no Bot API call was made, and no polling service/webhook/remote deployment was created in Phase 1. Telegram automatic replies remain pending, not implicitly enabled by the contact link or website FAQ helper.
