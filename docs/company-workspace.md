# Optional company-owned team workspace — collaboration, reviewed AI and company controls

**Current default:** every user runs a private device workspace. This older shared-team system is hidden by default and is not needed for owner contact; see [private device workspace and Telegram contact](private-device-contact.md).

Ragam stays an independent personal self-host. **Chat → Workspace preferences → Show optional shared-company connector (advanced) → Save → Shared-company connector** optionally connects that person's private Core to a separate company-operated team API. No central Ragam account, database, hosted service or identity provider is required. Personal chat history, knowledge, memories, files, extensions and provider credentials are not copied to the company workspace.

This is a bounded first version of Discord-like text collaboration, **not Discord feature parity or production security certification**.

## Ownership and boundaries

- The company operates its own server, domain, storage, backups, memberships and provider account. The company team service never mounts the personal Core's implicit-owner/provider administration routes.
- Every active member sees workspace-visible channels. Private channels and their history are visible only to explicitly selected active members and the company owner. The owner always has administrative data access; private does not mean hidden from the company. Channels are labelled **team conversations** or **shared AI conversations**. Both support people posting text and explicitly invoking AI; neither automatically reads history or runs bots.
- The owner enrols members, assigns member/channel-admin/viewer roles, controls AI and revokes memberships/sessions. Channel admins can create channels and manage private channels they can already access; they cannot bypass ACLs, read all DMs, change roles or use owner governance endpoints. New members have AI disabled. Changing member permission revokes all that member's sessions and pending reviews; give them a fresh invitation afterward. Owner membership is protected from API revocation.
- One-use invitations expire in 24 hours; sessions expire in eight hours. This first version has no passwords, SSO, refresh tokens or background session renewal. Members request fresh invitations to reconnect. The owner can create a new invitation for themself before expiry, or use offline recovery below.
- Company administrators have filesystem access to all messages, audit records and approved AI prompts. **No end-to-end encryption**. Use HTTPS for transport and company-managed disk/backup encryption for storage. Windows file modes are not an ACL guarantee; configure restrictive OS ACLs yourself.
- Member installation credentials are encrypted with AES-256-GCM in `<personal-Core-data>/company-connector/session.json`; the adjacent private `session.key` is needed to decrypt them. This protects against casual plaintext inspection, not compromise of the local account or a backup containing both files. Browser storage never retains team credentials or history. Disconnect deletes the local session and attempts server logout; an unreachable logout is reported as unconfirmed. Company history is not deleted by disconnecting.

## Start the company team server

Requires Node >=22.5 (SQLite is built in). The team service adds no npm dependencies. Use an absolute dedicated directory **outside the source checkout**, separate from every personal Core and from the company AI Core's directory.

```sh
export RAGAM_COMPANY_DATA_DIR=/srv/ragam-team
export RAGAM_COMPANY_NAME='Example Company'
# Default host is 127.0.0.1, default port 8795.
npm run company:start
```

First startup writes a private `owner.invitation` file inside the company data directory; the token is not printed to stdout. Securely deliver its contents to the owner, connect once, then remove the consumed file. Do not send tokens in URLs or put them in screenshots, issue comments, source control or public logs. Restarting does not create a new owner or invitation.

The default listener is plain HTTP on loopback for a reverse proxy, **not a public deployment by itself**. For a company-controlled HTTPS domain, a separate Caddy site could contain:

```caddyfile
chat.example.com {
    reverse_proxy 127.0.0.1:8795
}
```

You supply DNS, certificates, firewall policy, proxy configuration, disk capacity monitoring and backups. Do not replace the existing personal Ragam proxy configuration with this example. Preserve the authorization header; do not log it or JSON request bodies. This API intentionally rejects browser Origin headers and does not offer CORS: members connect through their personal Ragam Core, not a webpage hosted on this server. A reverse proxy must preserve this behavior, not strip browser security headers to bypass it.

The API has per-session limits (120 requests/minute) and per-source invitation limits (20 joins/minute); it ignores untrusted forwarded-IP headers. Add ingress/body/connection limits at the reverse proxy, especially for a large company behind one proxy where all joins share an address. Maximum JSON request is 64 KiB. Limit concurrent connections at ingress; this initial in-process limiter is not a distributed abuse-protection service.

Use `RAGAM_COMPANY_HOST=0.0.0.0` only when required by a protected container/VPN topology; restrict access at the network edge and provide HTTPS. For isolated local development only, the member UI has a separately approved unencrypted-HTTP checkbox. Public HTTP exposes invitations, session credentials and messages and is not safe.

### Owner recovery and restarting

The launcher locks the data directory. Stop its existing process before restarting or recovering the owner. If a process crashed, remove `.ragam-company.lock` **only after confirming it is no longer running**.

```sh
# Same environment/directory as normal startup; stop the existing server first.
npm run company:start -- --recover-owner
```

This invalidates existing owner sessions and invitations and writes a fresh private `owner.invitation`. It is filesystem-operator recovery, never an unauthenticated HTTP route. It does not erase team data. Back up the company directory with the service stopped, protect backups, and verify a restore before relying on it. There is no automatic archival, retention/deletion policy, HA/multi-process writer support or turnkey cloud deployment in this version.

## Connect members

1. Each person starts their own usual desktop or personal self-host Ragam installation.
2. Open **Chat → Company workspace**, enter the company HTTPS origin and one-use invitation, approve that exact destination, then connect. Only that invitation is sent during enrolment. The server's session credential stays in the person's private Core.
3. The owner expands **Workspace owner · members, invitations & channels** to create members, securely distribute invitations and create channels. Enable AI only for approved members, then issue a new invitation because permission changes revoke their sessions.
4. Post with **Send to team — no AI**. Authenticated long-poll invalidations deliver live updates through your private Core: a pending request wakes immediately on an accessible change, with a 25-second idle heartbeat and two-second burst coalescing. There is no four-second message polling loop. This is HTTP long polling, not WebSocket presence or delivery/read receipts. Lost sync reconnects with bounded backoff for reads only, never by retrying a message send or paid AI request.

Personal and company modes are inside the existing Chat area. The five top-level product areas are unchanged. Switching modes unmounts the other UI rather than importing personal conversation context into team requests. Team mode makes no personal provider calls.

## Optional company-controlled AI

Human chat works without any AI configuration. For AI, the operator runs a **separate company-owned Ragam Core** using a separate private data directory. Keep its implicit-owner listener on loopback; never expose that personal-style Core directly as the shared company API. Configure and test its provider connection and explicitly select the saved Chat model through its locally accessed UI. Do not point the team service at a member's personal provider store.

Create a scoped developer API key on that company Core with only **`model.read` and `chat.write`**, and store it in the operator's protected environment/secret manager. It must not be a provider credential or a universal/admin key. The bridge reads `GET /api/providers` and submits `POST /api/v1/chat`; tests exercise these against the actual Core HTTP routes, not an assumed contract.

Then restart the team service with these additional settings (values below are placeholders, not working credentials):

```sh
export RAGAM_COMPANY_AI_CORE=http://127.0.0.1:8790
# Only because this example uses a loopback Core; prefer HTTPS between machines.
export RAGAM_COMPANY_AI_ALLOW_HTTP=true
# Set RAGAM_COMPANY_AI_KEY securely to the scoped developer key. Do not paste it into Git.
export RAGAM_COMPANY_AI_ROUTES='[{"provider":"openai","model":"YOUR_EXACT_SAVED_CHAT_MODEL_ID"}]'
export RAGAM_COMPANY_AI_DAILY_LIMIT=10
export RAGAM_COMPANY_AI_MAX_TOKENS=512
npm run company:start
```

`provider` must be the exact saved connection ID (including an account suffix when applicable), not its display label. The allowlist admits up to 50 explicit provider/model pairs; there is no route fallback. The company Core must explicitly activate the selected provider. A request may choose a listed, operator-allowlisted model on that active provider without changing its saved default model; inactive-provider choices fail closed, with no implicit provider switch. Company Core revision changes invalidate pending approvals. Private-channel membership changes also invalidate all pending reviews for that channel, and the ACL revision is checked again before transfer and before publishing an in-flight reply. Losing channel access during inference prevents publication but cannot undo an upstream transfer or charge. Configure the company Core's own provider limits and provider-side billing limits too.

### Every AI request needs approval

1. An AI-enabled member writes a prompt in either channel kind and optionally checks up to 20 messages **in that channel** as context. Optional local text/Markdown/CSV/JSON documents are capped at three files, 12 KB and 6,000 characters each; the complete assembled prompt/context still cannot exceed 12,000 characters. File bytes are read locally, and clicking Review sends the selected text to the company server to prepare a pending review; only final approval sends it to the configured AI provider and publishes the AI result. There is no PDF/OCR/binary attachment pipeline. No history is selected by default.
2. **Review exact AI request** shows the complete assembled prompt, selected quoted text, company provider/model and two-minute expiry. Review reads route metadata but does not invoke inference.
3. **Approve once & send to AI — charges may apply** submits that exact approved prompt to the company Core with explicit provider-revision consent. The company Core still applies its own classification, redaction and consent safeguards; sensitive data can be refused. This first version does not provide an allow-sensitive override, tools, automatic memory/knowledge retrieval, provider-native search or background agents.
4. The shared AI reply stores provenance, requested-by member, provider/model, selected message IDs, prompt digest and **the approved prompt**. Everyone with access to that channel, including the company owner, can inspect it. A failed inference can consume an attempt and may already have incurred a provider charge. Errors do not expose raw vendor/database responses, and there are no automatic inference retries.

One inference runs at a time per company workspace. The owner can persistently disable AI, set a 1–100 per-member UTC-day attempt cap and a 1–10,000 company-wide cap. The per-member cap and company cap count **attempts**, not a monetary budget, credit limit or hard currency spending guarantee; output is limited to 32–2048 configured tokens. Revocation during inference prevents publishing output but cannot undo transferred data or paid upstream work. A timeout does not prove a provider did not charge: do not blindly retry. Already-read company messages cannot be recalled from members' devices.

## API and initial limits

Company-only server: `GET /health` is public and returns no membership data. `POST /v1/join` redeems an invitation. All remaining routes require a valid `Authorization: Bearer <company-session>`:

| Method | Company path | Purpose |
|---|---|---|
| POST | `/v1/sync` | Await a per-member opaque cursor change; no message contents or private-channel event payloads are included |
| GET, PATCH | `/v1/channels/{id}/members` | Company owner reads/replaces one private membership list with `expectedRevision` |
| POST | `/v1/logout` | Revoke current session |
| GET | `/v1/workspace` | Workspace, active members and channels |
| POST | `/v1/invitations` | Owner creates an enrolment/reconnect invitation |
| PATCH | `/v1/members/{id}` | Owner sets boolean `ai`/`active`, revoking sessions |
| POST | `/v1/channels` | Owner or channel admin creates `human`/`ai` channel |
| POST | `/v1/direct` | Active non-viewer explicitly opens/reopens a two-person DM |
| POST | `/v1/search` | ACL-authorized text search / mention inbox, with ID pagination |
| POST | `/v1/channels/{id}/history` | Authorized history or root thread, with ID pagination |
| GET, PUT | `/v1/admin/policy` | Owner reads/revises persisted AI attempt policy |
| POST | `/v1/admin/audit` | Owner reads an audit metadata page |
| POST | `/v1/admin/retention/preview` | Owner previews exact eligible deletion set |
| POST | `/v1/admin/retention/execute` | Owner approves one unexpired, unchanged deletion preview |
| GET, POST | `/v1/channels/{id}/messages` | Read latest bounded history / post human text |
| POST | `/v1/channels/{id}/ai/review` | Prepare exact prompt/context approval |
| POST | `/v1/channels/{id}/ai/execute` | Consume approval once and request AI |

Mutations require JSON and `x-aetheris-request: 1`. The personal Core exposes only owner-interactive `/api/team/*` connector routes (listed in the generated capability/scope inventory); even universal bearer keys cannot connect, read or administer a company workspace. Personal browser requests remain relative/same-origin and never contact the company directly.

Bounds: 500 member records, 200 total channels/DMs, 1,000 unexpired invitations, eight sessions/member, 100,000 stored messages, human text up to 4,000 characters, AI output up to 16,000 characters. History returns the latest **up to 100 messages within 180 KiB**, while history/search endpoints return up to 50 rows within 180 KiB per page. This is not an unbounded history download. AI prompts with selected context are capped at 12,000 characters; pending reviews cap at 100. Stop and archive/maintain the data under an operator-reviewed procedure when capacity is reached; there is no automatic purge. Owner-reviewed retention is available; take protected backups before deleting valuable history.

**Not implemented:** voice/video, binary file sharing/PDF/OCR, emoji reactions, per-message edits/deletes, push/email notifications, presence/read receipts, SSO, multiple workspaces per installation, federation, E2EE, immutable audit archives, full export UI, high-availability scaling or metered monetary budget enforcement.

## Evidence

`npm run test:team` runs local, unpaid fixtures for membership/token lifecycle, persistence, ownership boundaries, no implicit AI, exact reviews, expiry/replay, route drift/allowlists, attempt caps, inference serialization, revocation races, history/body bounds, HTTP guards, scoped Core bridging, encrypted local sessions, offline recovery, private-channel ACL/migration and approval-revocation races, audience-scoped live invalidation/cancellation, and **two independent personal installs exchanging messages and live sync through the real company HTTP service**. `apps/web/test/company-team.test.mjs` exercises enrolment consent, human send vs AI review/approval, permissions and approval invalidation. The team suite includes 37 company-service/integration/deployment tests and 17 UI workflow tests, including DM/thread/mention/search ACLs, roles, reviewed document/model AI, policy races, retention and offline backup/restore. See the current execution results in [implementation status](03-status.md). No live vendor call, public deployment, production load qualification, target-VPS restore exercise or external penetration test is claimed.

## Private-channel management and upgrade safety

The owner chooses **Workspace — all members** or **Private — selected members + owner** when creating a channel. An empty private list means owner-only. In a private channel, expand **Owner · manage private channel access** (also available to admitted channel admins) to review/save its selected members. Adding someone explicitly grants access to all retained history, including AI requests/replies. Saving uses an expected ACL revision; stale editors must reload instead of silently overwriting another change. Workspace-to-private conversion is deliberately not offered: create a new private channel rather than implying old public history can be recalled.

Upgrading performs an additive SQLite migration. Existing channels stay workspace-visible, and existing messages are preserved. Stop the company service and take a protected backup before upgrading. Private-channel reads, posts, AI review/context selection and AI publishing are checked on the server; hiding a sidebar item is not the security boundary. Nonmembers receive the same missing-channel response as unknown IDs. Revoking company membership removes private ACL entries and invalidates affected channel reviews.

Live cursors are per member and scoped to channels that member can read. Creating or posting to an inaccessible private channel does not advance an outsider's cursor. ACL loss wakes the affected member so their client removes that channel, clears displayed messages/selected context/reviews, and revalidates access. Every long-poll response rechecks the company session; logout, revocation, expiry, cancellation and shutdown cannot release unauthenticated content. At most four pending waits per company member are allowed. Server restart changes the opaque cursor instance and causes a full authorized refresh; it is not a persistent event replay log.

Reverse proxies must allow at least 35 seconds for an idle sync response. Sync carries no content and does not invoke inference. Network retries are limited to sync/metadata reads. There is no guarantee against traffic analysis or malicious authorized members copying messages, and revocation cannot erase history someone already read.

## Phased power-up roadmap

1. **Collaboration foundation — implemented here:** live long-poll updates, private human/shared-AI channels, owner-controlled member lists, permission conflict detection, migration and revocation-safe AI boundaries.
2. **Collaboration depth — implemented (bounded):** DMs, threads/replies, mentions and authorized history/search.
3. **Shared AI — implemented (bounded):** explicit model selection and reviewed document context without automatic channel ingestion or tools.
4. **Company administration — implemented (bounded):** owner/channel-admin/member/viewer permissions, audit/retention UI and persistent AI enable/per-member/company-wide attempt policies. Attempt caps are still not currency budgets.

5. **Linux deployment — prepared, not live:** [systemd/Caddy configuration generator, target-server checklist and tested offline snapshot/restore tooling](company-linux-deployment.md). No server/domain/access has been provided, so public deployment remains blocked.

## Collaboration details and privacy

DMs are company-owned private conversations between a fixed pair, visible to the company owner as data administrator. Other channel admins have no implicit access. Reopening a DM for the original active pair restores their retained DM history; DM participant lists cannot be edited into group conversations. Reactivating a revoked member does not silently restore other private-channel memberships.

Threads reference a root in the same accessible conversation; arbitrary cross-channel/nested roots are rejected. Replying or invoking AI in a thread does not automatically include its history. Mentions use explicitly selected company member IDs, not ambiguous parsed display names, and targets must already have conversation access. The mention inbox is an in-app search filter, not a push/email notification or unread/read-receipt system.

Search and history authorize inside the SQL query before ordering/limiting. Search treats percent/underscore characters literally, returns only accessible messages and is basic SQLite text matching (not semantic/FTS ranking or a non-ASCII case-folding guarantee). Cursors are descending message IDs. Cached search results are cleared on live invalidation; already read/copied messages cannot be recalled. A total 200-conversation cap makes this a bounded small-team implementation, not large-enterprise capacity qualification.

Owner retention previews messages older than 1–3650 days, keeps an entire thread if any reply is newer, and requires explicit approval of the exact digest within two minutes. New messages invalidate the preview. Execution is refused while inference is active, deletes only reviewed message records, clears pending AI context reviews and logs a metadata-only audit event. Newer messages/AI requests may quote old content; retention does not erase those quotes, backups or copied text. There is no automatic scheduler or compliance-erasure guarantee.

Audit events are owner-only administrative metadata, paged 100 at a time. The company database administrator can modify them; no tamper-proof or external compliance archive is claimed. AI settings initialize once from the launcher's per-member limit and then persist in SQLite; change them through the owner UI. Provider/model allowlists and maximum output tokens remain operator environment configuration. Both attempts and provider-side caps are needed; a hard monetary budget is not implemented.

## Owner hosts on Windows; employees use their own local Ragam

Follow the [Windows + WireGuard setup guide](company-windows-deployment.md), rather than the systemd bundle, for this topology. `company:windows:prepare` generates a reviewed-script bundle with no keys or installations. It binds only to the owner VPN IPv4, explicitly restricts its new firewall rule to listed peer devices, keeps company data separate, and leaves AI off. Employees connect from their own personal Core with explicit protected-network HTTP consent; no personal browser or implicit-owner Core is shared. Public inbound UDP reachability is a prerequisite, not a promise: CGNAT may block the no-relay plan. The guide explains manual Windows/network acceptance and backup/recovery. Nothing has been deployed to a Windows PC here.

## Messenger interface

Channel/DM groups and an expandable mobile conversation browser keep the conversation in focus. Use **People** to inspect active workspace membership (not live presence or a grant of private-channel access), **Mentions for me** for authorized mention search, and **Workspace settings** for administrative controls. Empty searches are explicit and stale results are discarded after query edits/access invalidations.

Human messages use Enter to send, Shift+Enter for a newline; composing with an IME does not send prematurely. Mention selection is optional and server-authorized. A character count shows the 4,000-character bound. The timeline uses initials, date separators and timestamp details; it follows new messages when near the bottom, with an explicit jump affordance when reading above. No push notification/unread-count guarantee is implied.

**Ask AI** opens a separate panel; human send and panel toggles never run inference. Context checkboxes appear only while the AI panel is open. Exact review plus one-use approval is still mandatory. Administrative and AI surfaces are not permission boundaries: the company service checks authorization on every request.

Review is a company-server transfer: selecting a file only reads it locally, but clicking **Review exact AI request** transmits selected text/prompt to the company server. Final approval is a separate AI-provider transfer. Normal live updates merge authorized loaded history by ID (maximum 1,000 rows in the browser); history deletion, permission changes or server restart invalidate cached windows. Older servers without a history revision fail closed to a fresh window.
