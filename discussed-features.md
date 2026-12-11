# Discussed feature inventory

Recovered from the available conversation and the repository's phased delivery records. This is a product-feature checklist, not a claim that every legacy module in the repository was requested in this conversation.

**Status legend**
- **Implemented:** present in the current source; does not mean deployed or live-provider/native-OS qualified.
- **Conditional:** implementation exists but needs compatible providers, artifacts, or machine configuration.
- **Prepared:** scripts/guides exist; actual installation or connectivity is not established.
- **Partial / pending:** important requested scope or qualification remains unfinished.

PR #67 subsequently makes **Founder Edition (one owner on Windows)** the immediate release target; company features below remain optional retained infrastructure, not Founder Edition blockers. The later verification record is `docs/pr67-remediation.md`.

The executable [feature qualification map](docs/workspace-feature-qualification.md) tracks source/test coverage and keeps automated regression results separate from operational requirements and implementation gaps.

**Latest ownership clarification:** each user’s device is their independent private workspace. A shared-company host/enrollment/VPN is not required. Optional owner contact uses a public Telegram link; two-way in-app messaging is deferred. Earlier shared-company features below are retained advanced opt-in infrastructure, hidden by default—not current installation requirements. See [private workspace and contact](docs/private-device-contact.md).

The five product areas remain **Chat, Image, Video, Plugins and MCP**. Provider Settings is a dialog; Company workspace is inside Chat.

## A. Product and ownership

| # | Feature / decision | Status and boundary |
|---|---|---|
| 1 | Independent personal/local Ragam installation for each user | **Implemented.** Personal data and provider configuration stay with that user's installation. Local hosting does not make cloud inference offline. |
| 2 | Exactly five main product areas | **Implemented:** Chat, Image, Video, Plugins, MCP; no extra top-level company/settings product. |
| 3 | Optional company-owned workspace | **Advanced opt-in; hidden by default.** Separate company API, memberships, SQLite messages and administration remain available only if explicitly wanted; not required for private-device use or contacting the app owner. |
| 4 | Owner's own Windows computer as the company host | **Prepared.** This supersedes the earlier Linux/VPS preference; Windows generator and operating guide exist. Nothing has been installed on the owner's machine by this agent. |
| 5 | Employees keep their own localhost installation and connect from other locations | **Prepared.** Connector and VPN design exist; real two-device, different-network connectivity remains pending. |
| 6 | No required paid hosting/subscription for the company-chat design | **Prepared with limits.** Direct WireGuard needs reachable inbound UDP; CGNAT/ISP filtering can block it. Electricity/internet still have costs, and optional vendor inference is not made free. |

## B. Provider setup and personal Chat

| # | Feature | Status and boundary |
|---|---|---|
| 7 | Provider Connection Center and guided setup | **Implemented.** Saving a connection is separate from testing, discovery and inference. |
| 8 | Explicit provider and exact returned-model selection | **Implemented.** Revision checks reject stale selections; no silent provider/model fallback. Live account access is not established by a catalogue entry. |
| 9 | Per-request destination, transfer and possible-cost approval | **Implemented.** Relevant edits invalidate approval; checking approval alone sends nothing. |
| 10 | Streaming Chat responses | **Implemented.** Bounded SSE parsing, malformed/truncated-stream rejection and request status. |
| 11 | Stop/cancel Chat | **Implemented.** Cancels local reads; cannot undo provider transfer, processing or billing already incurred. |
| 12 | Duplicate-send prevention and composition-safe keyboard send | **Implemented.** Includes IME protection and guarded submission. |
| 13 | Failed-request recovery and restore draft | **Implemented.** Preserves partial output/draft; resubmission is manual and failed turns do not silently become future model context. |
| 14 | Saved conversation history | **Implemented.** Open, search, continue and delete local saved conversations. Continuing with another model requires attention to context-transfer disclosure. |
| 15 | Chat organization | **Implemented.** Project labels, filters, pinning and custom titles; organization metadata is browser-local, not cross-device sync. |
| 16 | Reply controls | **Implemented.** Copy, response styles and supported temperature/token options; provider compatibility still applies. |
| 17 | Local text/PDF and multimedia references | **Implemented with bounds.** Browser-side preview/extraction; selection alone is not upload approval. PDF extraction is selectable text, not scanned-PDF OCR. |
| 18 | Consent-gated image/audio/video transfer in Chat | **Conditional.** Requires an explicitly selected compatible provider wire/model; unsupported modalities fail without fallback. |
| 19 | Local documents, knowledge retrieval and optional memory | **Implemented.** Context inclusion is explicit; memory deletion has confirmation and duplicate-mutation protection. Uploading is not permission to transmit. |
| 20 | Provider-native internet search | **Conditional.** Supported adapter shapes and separate opt-in; queries/context can leave the machine and incur vendor costs. Not the same as local knowledge search. |
| 21 | Model tool-call proposals and manual MCP execution | **Implemented.** Proposals are untrusted; they never execute automatically. Running a tool and adding its result to a draft are distinct actions. |
| 22 | Local browser/OS read-aloud | **Conditional.** Explicit localService voice selection, Read and Stop; no autoplay or remote fallback. Actual OS playback was not qualified here. |
| 23 | Recording, local transcription and generated speech through trained voice artifacts | **Partial / implementation gap.** The active model-independent product retires trained-artifact worker routes. Retained recording/voice fixtures do not supply an operational transcription/generated-speech service; verified artifacts and an explicitly supported runtime path are missing. Distinct from OS read-aloud. |
| 24 | Model-independent Klyvaron text processing | **Implemented.** Inspect, extractive summarize, extract, outline, lexical compare, bounded arithmetic and source-based retrieval. Lite/Pro/Max are resource profiles, not general-reasoning models. |

## C. Image and Video

| # | Feature | Status and boundary |
|---|---|---|
| 25 | Separate Image and Video creative workspaces | **Implemented.** Large result stage, original download, stored-result selection and responsive input layout. |
| 26 | Native Image Lite/Pro/Max | **Implemented.** Procedural HSG rendering; profiles over shared algorithms, not three trained photorealistic models. |
| 27 | Native Video Lite/Pro/Max | **Implemented.** Bounded procedural motion/rendering; silent native output, not unrestricted cinematic generation. |
| 28 | External generation-provider browsing and exact selection | **Implemented / conditional on provider access.** Catalogue-driven browsing does not save credentials, test or generate. |
| 29 | Shared local reference tray | **Implemented.** Bounded text/PDF/image/audio/video ingest and local preview; not a persistent asset library. |
| 30 | Reference analysis into an editable production brief | **Conditional.** Separate active Chat analysis model, per-transfer approval and compatible modalities required. No automatic generation after analysis. |
| 31 | Explicit brief-to-generation handoff | **Implemented.** User applies reviewed text and separately approves generation. Reference media is not silently forwarded to the generation provider. |
| 32 | Image scene/layer tools and explicit edited-3D-scene rendering | **Implemented with bounds.** Distinguishes committed unit-box scene rendering from prompt compilation; arbitrary geometry is unsupported. |
| 33 | Video storyboard and editable timeline | **Implemented with bounds.** Explicit generation approval, duplicate-request protection and failure/cancellation disclosure. |
| 34 | Native video playback and frame scrubbing | **Implemented.** Local original-frame preview for supported native clips; external video relies on browser codec support. |
| 35 | Generation job status, failure, cancellation and deletion | **Implemented.** Validated succeeded artifacts are shown; status-read failure does not regenerate or imply cancelled vendor charges. |

## D. Plugins and MCP

| # | Feature | Status and boundary |
|---|---|---|
| 36 | Plugin manifests, development SDK and registry/marketplace workflow | **Implemented in source.** Validated declared capabilities and scopes; not arbitrary remote-code installation. |
| 37 | User-managed plugin endpoints | **Conditional.** Operator supplies a compatible reviewed server; Ragam does not download and run remote plugin code. |
| 38 | User-managed MCP server connections | **Conditional.** Supported transport/protocol and explicit operator configuration required. |
| 39 | Per-call tool permission/transfer review | **Implemented.** Gate binds exact tool/arguments, rejects stale approvals and blocks duplicate execution. |
| 40 | Tool-result provenance and explicit Add result | **Implemented.** Results retain executed server/tool identity; no automatic insertion or follow-up inference. |

## E. Company collaboration and messenger interface

| # | Feature | Status and boundary |
|---|---|---|
| 41 | Personal / Company mode inside Chat | **Implemented.** Separate component/context lifecycle; no copying of personal conversations or credentials. |
| 42 | Company-owned Discord-like text channels | **Implemented, bounded.** Not Discord feature parity; company owner retains administrative access. |
| 43 | Private channels and membership ACLs | **Implemented.** Every relevant read/post/AI path checks access; private does not mean hidden from company ownership. |
| 44 | Direct messages | **Implemented.** Bounded two-person conversations; not end-to-end encrypted or hidden from filesystem operators. |
| 45 | Root threads and replies | **Implemented.** Scoped to the same authorized conversation. |
| 46 | Member mentions and mention inbox | **Implemented.** Explicit member IDs and access-filtered results; no push/email delivery implied. |
| 47 | Company message search and older-history pagination | **Implemented.** Server-authorized bounded pages, not unlimited history download. |
| 48 | Live company-chat updates and reconnect | **Implemented.** Cancellable HTTP long polling and bounded read backoff; not WebSocket presence/read receipts. Sends and paid requests are not automatically retried. |
| 49 | Messenger-style chat interface | **Implemented.** Channel/member drawers, optional AI/people panels, mobile layout, keyboard send and viewer read-only composer. |
| 50 | Scroll preservation, new-message jump and retained loaded history | **Implemented.** Merge/deduplicate live windows, cap at 1,000 loaded messages and reset on access/history revision changes. |
| 51 | Invitation-based enrolment and reconnect | **Implemented.** Expiring one-use invitations and expiring sessions; no SSO/password/refresh-token system in company mode. |
| 52 | Owner, channel-admin, member and viewer controls | **Implemented.** Owner controls membership, AI permission, invitations and revocation; admins cannot bypass channel authorization. |
| 53 | Human chat without AI | **Implemented.** Sending messages does not invoke AI. Windows starter bundle deliberately disables AI. |
| 54 | AI in ordinary channels and dedicated shared-AI channels | **Implemented in source.** Both are explicit requests; no always-reading bot or automatic context gathering. |
| 55 | Company-owned provider/model selection | **Conditional.** Separate company AI Core, scoped API key and exact allowlisted route needed; employees' personal provider keys are not reused. |
| 56 | Review exact AI prompt/context before execution | **Implemented.** Bounded selected messages/documents and one-use approval. Review transfers selected text to company server; final approval transfers the reviewed request to the AI provider. |
| 57 | AI attempt limits and policy administration | **Implemented, partial against monetary-budget goals.** Permission/attempt/token controls exist; a guaranteed currency-denominated spend cap does not. |
| 58 | Governance audit and reviewed retention deletion | **Implemented.** Metadata pages plus preview/approve deletion; not immutable audit storage or automatic archival. |
| 59 | Secure local connector credentials and safe disconnect | **Implemented with limits.** Core-side encrypted session, no browser credential storage, local-first removal and pending-join invalidation. Unreachable remote revocation remains unconfirmed. |

## F. Deployment, recovery, pricing drafts and security

| # | Feature | Status and boundary |
|---|---|---|
| 60 | Windows company setup bundle | **Prepared.** Dedicated data directory, restricted startup environment, narrow firewall script and optional non-admin logon task; real Windows/NTFS/Task Scheduler execution remains pending. |
| 61 | Free direct WireGuard remote-access design | **Prepared.** Requires reviewed peer configuration, reachable UDP and firewall/router setup. No VPN keys, router changes or remote enrolment were performed. |
| 62 | Linux/VPS company deployment alternative | **Prepared alternative.** Retained guide/templates; no longer the selected owner-host target. |
| 63 | Company backup, restore and offline owner recovery | **Implemented tooling / operational verification pending.** Protected cold backups and stopped-service recovery; real target-machine restore still required. |
| 64 | Personal Windows Docker launch/stop/backup/restore | **Implemented scripts.** Includes archive/path validation and failure recovery; not an interactive Windows runtime certificate. |
| 65 | Cross-platform desktop packaging | **Implemented build workflow / qualification pending.** Windows/macOS/Linux configurations exist; packages are not established signed public releases. |
| 66 | INR selling-rate/credit drafts and provider-cost separation | **Partial by design.** Exact integer-paise validation, revision checks and owner writes. Drafts are non-payable; no enforced billing, collection or configured WhatsApp payment/contact workflow. |
| 67 | Privacy, request guards and approval boundaries | **Implemented targeted controls.** Includes Fabric loopback/Origin/JSON guards, no silent context transfer and explicit external-action review; not a penetration-test certificate. |
| 68 | Blocking security CI, regression checks and release-policy consistency | **Implemented source/workflow fixes.** High/critical desktop gate and blocking scanner execution; GitHub required-check configuration and complete external scanner qualification remain separate. The later PR #67 repair clears the desktop audit to zero by excluding the unused Squirrel peer chain; fresh target-platform CI remains required. |

## Explicitly unfinished or outside the current bounded product

- Actually installing and operating the owner Windows host and employee VPN connections.
- Proving reachability from another network, including ISP/CGNAT resolution.
- Configuring/qualifying the optional company AI Core and real provider access.
- Guaranteed monetary spending limits, payments and WhatsApp integration.
- Company voice/video calling, binary file sharing/PDF/OCR, reactions, per-message edits/deletes, presence/read receipts and push/email notifications.
- Company SSO, multi-workspace connections, federation, E2EE, HA scaling, immutable audit archives and full export UI.
- General OCR, arbitrary media conversion, unrestricted image-to-image/video-to-video generation and photorealistic native-model parity.
- Out-of-box qualified trained speech/general-purpose reasoning models.
- Signed public desktop releases and native target-OS qualification. The latest desktop dependency audit is clean, but future advisory publication still requires ongoing checks.
- Full external security qualification. Local tests/fixtures are not live-vendor or production evidence.

## Evidence and source map

- `docs/feature-phases.md`: phased setup, Chat, media, read-aloud, documents, tools, INR drafts and recovery work.
- `docs/29-assistant-platform-parity.md`: personal Chat, organization, search, attachments, tools and conditional artifact-backed voice.
- `docs/33-model-independent-klyvaron.md`: deterministic processing and native HSG limits.
- `docs/creative-studios.md`: Image/Video workspace, analysis, rendering, preview and browser evidence.
- `docs/37-plugin-development.md` and `docs/28-user-managed-servers.md`: plugin/MCP contracts and user-managed endpoints.
- `docs/company-workspace.md`: company features, permissions, AI and bounds.
- `docs/company-windows-deployment.md`: selected Windows/direct-WireGuard setup and prerequisites.
- `docs/company-linux-deployment.md`: alternative deployment preparation.
- `docs/03-status.md` and `repository-review.md`: latest local regression results and remediation limits.

Latest preceding remediation run: Core **1,577 passed + 4 existing skips / 1,581 total**, Web **365 passed**, Fabric **841 completed successfully**, Desktop **15 passed**. This inventory was assembled by reading the current records; it did not rerun those tests, configure connected services, commit/push, merge or deploy anything.


## F. Owner support and automatic enquiries

| # | Feature | Status and boundary |
|---|---|---|
| 69 | In-Ragam automatic enquiry assistant with owner-contact handoff | **Implemented, bounded.** Reviewed English product FAQs answer automatically in a help dialog across all five areas, without a model or private-workspace access. Unknown/policy-specific questions escalate to optional public Telegram contact; no automatic forwarding, general AI reasoning or live Telegram replies. The separately operated Telegram service is feature 70, not deployed. |
| 70 | Owner-operated Telegram automatic product-enquiry replies | **Implemented / conditional on operator setup.** Separate explicit-start long-poll service answers reviewed product topics, commands, policy/unknown fallback and public-owner handoff. Private-human messages only, no workspace access, no retained enquiry text, bounded rate/backoff and durable at-most-once send attempts. Requires a rotated private token, verified bot username, owner machine/service and real delivery qualification; not started or deployed by this agent. |
