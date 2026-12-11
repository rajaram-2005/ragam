# Owner-operated Telegram automatic enquiry replies

**Implemented service, not a live deployment.** The owner must revoke the token previously exposed in chat, configure a replacement privately and start this service on their own machine or service host. No token was embedded in source, used for a live request or supplied to the tests. Do not paste the replacement in chat.

**Operator-supplied public identity:** display name **Ragam**, username **@klyvaron_bot**, public address `https://t.me/klyvaron_bot`. This is the default expected identity in the service and a separate optional link in the website. The human owner remains **@ramkpraja05**. No live ownership/availability verification or profile rename has been performed here. If the profile name needs changing, use your own verified BotFather session to set it to Ragam.

## What it answers

The website helper and Telegram service share **18 reviewed product FAQ topics**, covering the product overview/five areas, installation, privacy, optional company connector, costs/billing limits, deterministic Chat and optional providers, Image/Video, voice limits, Plugins/MCP, history/projects/pins/export, attachments/PDF/briefs, knowledge/memory, stop/failure/retry, backup/restore, updates, troubleshooting, security/release evidence and owner contact.

It answers automatically from that bundled guidance, not a paid/general AI model. Ambiguous enquiries offer topic choices; unknown enquiries and unapproved payment/refund/legal/roadmap/account promises are declined and offered human contact. It cannot answer every possible question, inspect a machine/account/payment or perform workspace operations. English product guidance is reviewed; unsupported language questions fall back rather than claim automatic translation.

The Telegram service is **separate from private end-user Ragam installs**. Users keep their own workspaces; only messages they deliberately send to the bot are processed. No personal Core, workspace database, files, provider keys or company credentials are accessed. The service uses Node standard libraries only and opens no inbound network port.

## Before starting

1. In Telegram's verified **@BotFather**, revoke any exposed token and obtain a new token for your own registered bot. The public contact **@ramkpraja05** remains human contact; it is not assumed to be the bot's username.
2. The default expected bot username is `klyvaron_bot`, as supplied by the owner. Startup checks `getMe` against that exact username (or an explicit operator override) and verifies this is a bot. A mismatch fails closed. The bot display name in replies is Ragam; this does not remotely rename a Telegram profile.
3. Use Node >=22.5 and this repository's current source. Choose one owner-controlled machine that can reach Telegram. The bot replies only while the process is running; power/internet/host availability and costs are yours. No always-on hosting or production availability is promised.
4. Run only **one long-poller per bot**, in a dedicated owner-side process. Never distribute a bot token to users, embed it in browser code or use a `VITE_` variable for it. No Ragam Core, Docker deployment, company host, VPN, webhook or paid AI account is required for this standalone service.

## Windows / PowerShell: start without putting the token in history

Open PowerShell in the repository root. Use a **newly rotated** token when prompted. Do not put its value directly into the command text, a screenshot or a source file.

```powershell
$secret = Read-Host 'NEW rotated Telegram bot token (hidden)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
  $env:TELEGRAM_BOT_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $secret.Dispose()
}
$env:RAGAM_TELEGRAM_BOT_USERNAME = 'klyvaron_bot' # Public identity; not a credential.
$env:RAGAM_TELEGRAM_ENABLED = 'true'
# Optional public handoff address; default is ramkpraja05.
$env:RAGAM_TELEGRAM_OWNER_USERNAME = 'ramkpraja05'
try {
  npm run telegram:check # Verifies identity/webhook only; sends no message.
  if ($LASTEXITCODE -ne 0) { throw 'Telegram identity preflight failed; bot not started.' }
  npm run telegram:bot
} finally {
  Remove-Item Env:TELEGRAM_BOT_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:RAGAM_TELEGRAM_ENABLED -ErrorAction SilentlyContinue
}
```

The token necessarily exists in the process environment/memory while running. Protect the owner OS account and do not expose process diagnostics or environment dumps. The sample clears the environment value after the process exits; it is not a secret vault or a guarantee against a compromised machine. Windows restricted directory ACLs must be configured/verified by the owner.

On Bash, use a private terminal and silent `read`, not a token literal:

```bash
read -r -s -p 'NEW rotated bot token: ' TELEGRAM_BOT_TOKEN; printf '\n'
export TELEGRAM_BOT_TOKEN
export RAGAM_TELEGRAM_BOT_USERNAME=klyvaron_bot
export RAGAM_TELEGRAM_ENABLED=true
npm run telegram:check && npm run telegram:bot
unset TELEGRAM_BOT_TOKEN RAGAM_TELEGRAM_ENABLED
```

Ctrl+C / SIGTERM stops polling, cancels requests/backoff and closes the state/lock. This implementation does not install a Windows service, configure auto-start, create a remote deployment or change Telegram webhooks/commands automatically.

## Configuration

| Variable | Requirement / default |
|---|---|
| `RAGAM_TELEGRAM_ENABLED` | Must be exactly `true`; otherwise no service starts. |
| `TELEGRAM_BOT_TOKEN` | Required private replacement token. Read at runtime only, never CLI arguments. |
| `RAGAM_TELEGRAM_BOT_USERNAME` | Optional public override without `@`; default `klyvaron_bot`, checked against `getMe`. |
| `RAGAM_TELEGRAM_OWNER_USERNAME` | Public handoff username without `@`; default `ramkpraja05`. |
| `RAGAM_TELEGRAM_DATA_DIR` | Optional absolute dedicated private directory **outside the repository** and separate from users' Ragam data. Default: `.ragam-telegram-bot` under the owner home directory. |
| `RAGAM_TELEGRAM_PROCESS_BACKLOG` | First-start only: exactly `true` opts into pending updates. Default skips preexisting pending updates; send the bot a new message after startup. Restarts always resume the saved checkpoint. |

No custom API origin or proxy URL is accepted by this service. The production transport uses only HTTPS `api.telegram.org`, POST requests and a closed allow-list of `getMe`, `getWebhookInfo`, `getUpdates`, `sendMessage`. Redirects are rejected, responses are capped at 1 MiB, polls have a 40-second request timeout and other calls 15 seconds. No attachments or arbitrary URLs from users are downloaded.

An existing webhook causes a safe startup refusal. It is **not deleted or changed**. Decide separately how to migrate an existing bot; do not run two consumers and hope updates will be shared. A 409 polling conflict stops this service so the operator can resolve duplicate consumers. A 401 stops it for credential attention. Transport failures back off, Telegram `retry_after` is bounded, and shutdown interrupts waits.

## User commands and reply behavior

- `/start`, `/help`: automation disclosure, reviewed topics and privacy/contact commands.
- `/topics`: all supported topics.
- `/topic <id>`: one reviewed answer, e.g. `/topic backup`, `/topic attachments`, `/topic processing`.
- `/privacy`: Telegram processing, service retention and private-workspace boundary.
- `/owner`: human contact link, with no automatic forwarding.
- `/clear`: explains that this bot stores no conversation history; **does not delete Telegram messages** or the update checkpoint.
- Normal text: deterministic FAQ matching and ambiguity/unknown fallback.

Only private one-to-one messages from human users receive replies. Groups, channel posts, edited-message updates, other bots and commands explicitly addressed to a different bot are ignored. Unsupported attachments receive a text-only explanation and are never downloaded. Message text is never echoed, quoted in reply parameters, rendered as Telegram HTML/Markdown, passed to a shell/model/tool, or sent to the human owner automatically. Link previews are disabled. The owner receives only what the user separately chooses to send to the public contact address.

Per-chat limits are **6 replies attempted per 60 seconds**, global **20 per second**, with at most **2,000 expiring in-memory chat-counter entries**. Over-limit updates are skipped without another reply that could amplify spam. Text enquiries use the shared 800-character input bound. Replies are bounded below Telegram's message limit. These controls are simple abuse limits, not production capacity/load certification.

## Retention, checkpointing and delivery limits

Telegram receives and may retain messages sent to its bot under Telegram's own terms. The owner-side process necessarily sees those enquiries while handling them; do not advertise end-to-end privacy from Telegram or from a compromised owner machine.

The service writes only `checkpoint.sqlite` containing **bot ID and next update ID**, plus a process lock. No enquiry text, token, usernames, chat/user IDs or conversation history is persisted by the service. Chat IDs/counters live only in RAM for rate limiting, expire after 60 seconds, and are pruned on requests and by a minute-interval idle cleanup. Shutdown clears them. Logs contain fixed status/error codes, not Telegram response descriptions, request URLs, message bodies, stack traces, chat identifiers or credentials.

The checkpoint is advanced durably **before** a send attempt. Replays/restarts therefore do not automatically repeat an already claimed send. This is **at-most-once send attempts, not exactly-once delivery**: a crash, blocked recipient, rate limit or ambiguous network failure can leave a question unanswered. The bot does not auto-resend that answer; users can ask again with a new message. It does not claim Telegram accepted or delivered a reply merely because it attempted it.

Back up this separate checkpoint if retaining deduplication state matters. Token rotation for the same bot can reuse its checkpoint. A different bot identity needs a separate directory. If the process crashes, a lock can remain: confirm no instance is running before manually removing only `.telegram-bot.lock` in this dedicated directory. Do not delete a user's workspace data. POSIX private-directory/file checks are enforced; Windows ACL qualification remains manual.

## Verification and remaining operator steps

`npm run test:telegram` runs isolated contract tests and a complete local HTTP polling/reply fixture. They cover pinned transport, secret-safe errors, auth/conflict/429 behavior, bounds, cancellation, 18-topic replies/commands/fallback, private-message gates, rate limits, checkpoint persistence/deduplication, webhook/identity refusal, first-start backlog rules and shutdown. They use synthetic credentials and never contact Telegram.

The Web/browser suites recheck the expanded shared FAQ and the independent private-workspace UI. `npm run features:verify` includes the Telegram suite as another stage; missing live credentials never become operational PASS in the feature map.

**Not yet qualified:** real bot ownership, operator token rotation, actual `getMe`/message/reply with Telegram, target Windows permissions, continuous uptime and production abuse/load behavior. After private setup, send a new `/start`, `/privacy`, `/topic backup`, an unknown-policy enquiry and a normal product question from an authorized test account. Verify replies and owner contact manually, then stop/restart once to test recovery. No live service was started, Telegram message sent, webhook changed, deployment made or merge performed during implementation.


### Local implementation qualification

The final whole-workspace run completed **13/13 stages PASS**: production build, Core (1,578 passed; 4 legacy-artifact skips), Web (377 passed), Fabric, Desktop (16 passed), Telegram contracts (19 passed), security regressions (30 passed), feature catalogue (7 passed), docs (50 passed), API/inventory, both HTTP profiles (24 passed each) and real-browser workflows (13 passed). The active traceability inventory now has 70 reviewed feature entries; implementation/owner qualification remains distinct from passing regression suites. An initial full run caught a stale release-parser assertion still expecting the old Web test inventory; it was updated to the measured 377-Web/2,800-three-component inventory, and the entire run was repeated successfully. No tests were disabled.

Private temporary evidence was written to `/tmp/ragam-telegram-final-verification`; regenerate it using the qualification guide rather than treating a local log as live Telegram or Windows certification. The bot service has not been started against Telegram.


### Follow-up identity and scanner qualification

The owner subsequently supplied **Ragam / @klyvaron_bot**. Runtime defaults and website bot links now use that public identity, separate from human contact. A previous full GitHub run passed CI/Desktop but failed the secret gate on one static CLI-help sentence (working-tree plus history), not an embedded bot credential. The current help text was rewritten; the exact historical help-text finding is reviewed as a documentation example in the existing fingerprint catalogue, without adding ignores or weakening scanner gates. The local pinned Gitleaks binary download was blocked by sandbox network/TLS restrictions, so live scanner execution for this follow-up must be established by GitHub CI, not inferred from contract tests.


### Read-only live check (operator-run)

After configuring the rotated credential privately, `npm run telegram:check` calls only `getMe` and `getWebhookInfo`, verifies the expected username `klyvaron_bot`, and refuses an existing webhook. It does not create/open bot state, poll/acknowledge pending updates, send messages, rename the bot or start the service. A successful preflight is not a message-delivery, uptime or Windows-permission test; run the separately documented real-message checks afterward. This command has been fixture-tested, not executed against Telegram in the sandbox.


### Fresh dependency gate follow-up

At `147af26`, GitHub full OSS scanning confirmed secret scanning, SAST, DAST and authorization gates PASS, but found CVE-2026-116591 in the optional edge binary (`github.com/klauspost/compress` 1.20.1; fixed 1.20.2). The released Caddy rebuild now explicitly pins/asserts 1.20.2, updates its source digest, and uses `ragam/edge:2.11.9-r2` consistently in production, LAN helper, DAST and smoke CI. No vulnerability or scanner ignore was added. Local Docker is unavailable; the rebuilt image, configuration/runtime smoke and new Trivy scan require the fresh GitHub run.
