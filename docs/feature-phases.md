# Incremental feature delivery

Each phase implements one bounded capability, adds regression tests, records evidence
and limitations, and is reviewed before the next phase starts. There are no placeholder
controls, automatic cloud calls, downloads, provider fallback or unapproved paid checks.
The scope remains personal self-hosting, not a central hosted-account product.

## Phase 1 — Chat and connector setup

- Local evidence-driven three-step setup checklist in Provider Connection Center.
- Saving credentials is separate from all connection tests and inference requests.
- Explicit discovery/authentication test with endpoint/cost disclosure; curated model
  metadata is never described as live account access.
- Choose the active Chat connector and an exact listed model in the same settings
  surface. Selection does not send a prompt. The new form submits the reviewed
  provider ID and revision; the server refuses stale or partial guards, even if a
  different provider lists the same model ID. Existing unguarded API clients remain
  compatible; they do not gain automatic inference approval.
- Recovery guidance uses bounded categories, not arbitrary vendor error strings.
- Inference evidence belongs to the exact selected model; expiration/failure cancels
  the optimistic display. Optional verification retains separate paid-call consent.

Tests cover setup progression, stale/unknown model selection, exact-model evidence,
failed/expired checks, save-only behavior, API guard payloads, HTTP revision rejection,
read-only controls and rendered guidance. Fixtures are not authorized live inference.

### Validation — 2026-12-04

Local Phase 1 validation (not live-provider qualification):

- Full Core: **1,454 passed, 0 failed, 4 existing missing-trained-artifact skips**
  (1,458 total). Locked Python prerequisites installed in an isolated environment.
- Full Web: **310 passed, 0 failed**; production build passed.
- Focused Core documentation/release/provider/API tests: **123 passed**.
- API/OpenAPI/SDK generation and inventory checks passed; repository security/syntax
  scan: **10 passed, 0 failed**. No added dependencies or tracked secrets/weights.
- The separate shared-network backup fix `cc7f0c0` passed GitHub Docker job
  [145754363011](https://github.com/rajaram-2005/ragam/actions/runs/47545556145/job/145754363011),
  including stack startup, API health and cold-backup/restore persistence. That run
  predates the Phase 1 commit; current-head CI must be checked independently.

No live vendor inference, paid request, model download, payment, message, deployment,
or manual browser interaction was performed. SSR and API fixtures do not establish
live model access or a trained-model production release. Windows launchers have
static/parse checks, not an interactive Windows restore qualification.

## Phase 2 — Chat workflow

User-selected scope: requests, streaming, stopping, recovery and clear transfer/cost
approvals. No new cloud capability or provider fallback is introduced.

- Review the displayed recipient, endpoint and exact model; approve one request
  explicitly before Send. Draft edits, provider/revision/model changes, attachments,
  history/context and request-option changes invalidate that approval. Checking the
  box does not send anything. Built-in deterministic processing needs no provider
  approval; binary, search, tools and sensitive-context approvals remain separate.
- Chat's model dropdown now submits the same reviewed provider/revision selection
  guard as Connection Center. No implicit substitution or automatic retries.
- A synchronous in-flight guard prevents duplicate submissions before React's next
  render. IME composition Enter is not mistaken for Send. Stop is a non-submit
  control and cancels pending reads even if fetch does not wire its signal to the
  response body. Provider processing/billing may already have happened; stopping
  does not promise otherwise.
- SSE handles LF/CRLF/CR, split UTF-8, multiline data and comments. Unknown extension
  events are ignored. Malformed JSON, invalid terminal payloads, oversized unfinished
  events (4 MiB character bound), wrong content types and truncated streams cannot
  become successful assistant replies. Cancellation releases the body reader.
- Failures retain the draft, selected attachments and partial transcript. **Restore
  draft** restores text only, retaining earlier output; reattach any files and review
  again. It never sends a request. Failed/partial turns are excluded from future
  provider context. Recovery advice is bounded rather than raw upstream error text.
- Request status and per-message redaction disclosure are visible. Pending/failed
  replies keep their requested provider/model label instead of acquiring a new label
  when settings change.

### Validation — 2026-12-04

- Full Web: **322 passed, 0 failed**, including real mounted React interaction tests
  for approval invalidation, duplicate-send prevention, composition Enter, stop,
  partial-output/draft retention and manual resubmission without failed history.
- Focused Core documentation/release/provider/API suite: **123 passed, 0 failed**.
- Production build and API/SDK inventory consistency checks passed; repository
  security/syntax scan **10 passed, 0 failed**. Full npm audit: **0 vulnerabilities**.
- Added pinned **development-only** react-test-renderer 18.3.1 (four new MIT lockfile
  entries including transitive packages); no new production/Core dependency. Notices
  and dependency inventories updated.
- Phase 1 head `3fc0b6a` passed Core, Web, Fabric, release, API, Docker restore,
  desktop-platform and OSS-security CI. Phase 2's fresh CI is independent; those
  earlier results are not represented as current-head qualification.

No live vendor request, paid inference, model download, payment, message, deployment
or manual browser/Windows interaction was performed. Mounted React and deterministic
SSE/API tests are not real vendor access or signed/production qualification. Full
Core/Fabric reruns are deferred to fresh CI for this frontend-only implementation.

## Phases 3–10 — Bounded delivery with voice

The user chose to include voice. Phase 5 is explicitly local browser/OS read-aloud,
not restored trained-model speech, recording, transcription or audio-file generation.

| Phase | Scope | Implementation state |
|---|---|---|
| 3 | Image routing and one-request approvals | Implemented; fixture-tested |
| 4 | Video/storyboard approvals and recovery disclosure | Implemented; fixture-tested |
| 5 | Explicit local OS voice playback | Implemented; OS playback not live-qualified |
| 6 | Browser documents and memory deletion safety | Implemented; regression-tested |
| 7 | MCP reviewed gate state and manual calls | Implemented; fixture-tested |
| 8 | Exact INR draft inputs and revision visibility | Implemented; regression-tested |
| 9 | Cold recovery lifecycle and archive validation | Implemented; PowerShell/Docker CI required |
| 10 | Integrated regression/evidence pass | Local checks passed; fresh CI pending |

These bounded improvements are not claims that every future capability, vendor,
OS voice, trained model or Windows deployment is production-qualified.

### Phase 3 implementation — Image workflow

Exact model selection is now explicit; a missing selected connection no longer falls
back to native HSG. One-request external approval is invalidated by prompt, model,
size, referenced-document or connection/revision changes and consumed on each attempt.
Duplicate submits are blocked synchronously. Failed route activation leaves the
previous selection intact; polling failure is disclosed without regenerating. Remote
requests optionally bind to the reviewed Core revision (legacy clients stay compatible).
Mounted Image interaction test passed; native HSG HTTP regression suite: 8 passed.
No live vendor call. More extensive visual-editor/browser qualification is deferred.

### Phase 4 implementation — Video workflow

Video and storyboard now require an exact listed model and consume per-attempt
external approval bound to shots, editable timeline, prompt, context, route and
revision. Missing routes never fall back to native HSG. Duplicate submits are blocked;
failed route activation does not change the selected route. Status-read failure is
visible and cancellation no longer promises that vendor billing was stopped.
Mounted Image/Video tests: 2 passed; native media HTTP suite: 8 passed, including
stale reviewed Image/Video revision rejection before provider access. No vendor call.

### Phase 5 implementation — Local read-aloud

Added explicit completed-reply playback using only browser-reported `localService`
OS voices. Select an exact local voice and press Read; no default/remote fallback,
mic, downloads, provider keys, paid service or audio-file export. Missing/ambiguous
voices and replies over 12,000 characters are refused. Duplicate playback is blocked;
Stop, text changes and unmount cancel owned playback. No autoplay. Retained Fabric
Voice training code still needs its separately qualified artifacts and is not
advertised as a production speech service. Four mounted/pure phase tests passed.
Actual OS voice installation, acoustics and browser interoperability remain NOT
TESTED here; browser `localService` metadata is the trust boundary, not an OS audit.

### Phase 6 implementation — Documents and Memory

Fixed browser document ingestion's dependency on the nonexistent Node `Buffer`
global: detection/text parsing/header dimensions now use Uint8Array, TextDecoder
and DataView, with existing format regressions retained. Uploads have 20-file,
10-MiB/file and 50-MiB total limits, unique per-upload IDs, serialized reads,
parser/read error recovery and unmount cancellation; no context transfer on upload.
Memory bulk deletion requires fresh confirmation, offers existing export separately,
and blocks duplicate mutations. Existing account isolation/consent semantics remain.
Document suite: 29 passed; accumulated phase interaction/unit tests: 6 passed.
No OCR or unsupported-format understanding was added or claimed.

### Phase 7 implementation — MCP/tools

Manual tool execution now has synchronous duplicate-execution protection. Gate
previews are bound to the exact selected tool, JSON arguments and external approval;
stale gate responses cannot approve edited arguments. Refresh discards approvals,
results and gates. Results carry the executed server/tool provenance rather than the
current dropdown label and enter Chat only through Add result. Server-side permission
checks remain authoritative; nothing executes from a model proposal. Accumulated
phase tests: 7 passed, including a mounted changed-arguments/double-click test.
Only deterministic tool fixtures were used; no external tool/service was invoked.

### Phase 8 implementation — free self-hosted operation

Ragam is free and self-hosted: there is no billing, paid plan, account tier or
payment processor, and you connect your own cloud or local-model provider accounts
(those vendors bill you directly under your own account). The input validation that
previously bounded selling-rate/credit paise and enforced non-payable INR drafts,
separate provider-cost visibility, WhatsApp contact configuration, retired payment
URLs and member billing isolation has been removed along with the billing and
contact modules. The cross-feature runner still verifies authentication, Chat model
routing, SSE, cancellation, history after restart, safe provider errors, native HSG
artifacts, external media consent, provider refusal and MCP invocation/recovery,
and never sends messages, collects payments or performs deployment.
Accumulated phase tests: 9 passed. No invoice, payment, phone configuration or
vendor cost/FX lookup was performed.

### Phase 9 implementation — Personal-install recovery

Backup/restore now arm restart recovery before requesting stack shutdown, covering
partial Compose failures. Rollback stops all shared-network containers even if Core
is already down. Restore validates archive paths and entry types before extraction,
refusing traversal, absolute paths, links and devices; missing checksums require a
separate default-No warning. Every restore, including safety rollback, rechecks the
archive. Data volume shutdown never uses `--volumes`. Added pure PowerShell policy
regressions to Docker CI plus a local lifecycle/source regression. Desktop/launcher
suite: 13 passed. PowerShell execution, Docker extraction and interactive Windows
recovery were NOT run locally; fresh CI must independently execute the policy and
container smoke. Checksums are not authenticity/signing evidence.


### Phase 10 — Integrated checks and release boundary

Local integrated run, 2026-12-04 (Node 22.22.3, isolated locked Python environment):

| Check | Result |
|---|---|
| Full Core | 1,454 passed, 0 failed, 4 existing missing-trained-artifact skips (1,458 total) |
| Full Web | 333 passed, 0 failed, including 11 accumulated phase unit/mounted tests |
| Full Fabric | 837 passed, 0 failed |
| Desktop/launcher | 13 passed, 0 failed |
| Cross-feature real loopback HTTP | 23 passed, 0 failed; isolated provider test service only |
| Focused Core media/MCP/billing/API/docs | 158 passed, 0 failed; final docs/release rerun 65 passed |
| Security-runner fixtures | 30 passed, 0 failed |
| Repository security/syntax scan | 10 passed, 0 failed; all new files tracked |
| Production build, API/SDK/inventory checks | Passed |
| Full Web npm audit | 0 vulnerabilities |

Final refinements retain an unavailable media selection even when server readiness
reverts its preferred route to native; the always-visible chooser requires an
explicit replacement selection and never labels external model metadata as native.
They also add explicit Image job cancellation (single in-flight action,
no partial artifacts and no promise of vendor refunds) and mounted upload-bound,
filename-identity and no-transfer tests. Docker CI now validates the actual synthetic
cold-backup archive using the PowerShell policy, in addition to pure unsafe-entry
regressions and the normal startup/persistence/restore smoke.

Phase 2 head `a25615e` passed its CI suites (Core/Web/Fabric/API/release, Docker,
OSS-security and four desktop platform jobs). Its trained-model production gate was
skipped, not qualified. Those results do not establish the new head's CI status.

**Not established:** live vendor access/inference, microphone/transcription or trained
voice generation, actual OS speech quality/installation, manual browser/Windows restore
interaction, signed installers, licensed trained-artifact production qualification,
mobile hosting, deployment and paid-model/cost qualification. No real vendor request,
paid call, model download, payment, message or deployment was made. Local Docker and
PowerShell were unavailable, so their new tests must pass fresh CI before claiming
container/policy execution. No merge is performed; remaining gates stay fail-closed.


## Post-phase extension — Creative Studios

The Image/Video workspace rebuild and new reference-analysis-review workflow are
recorded in [creative studios](creative-studios.md), including all-six-native-ID
artifact checks, independent JPEG/MP4 codec corrections, real browser playback,
current 2,729-case inventory, and explicit live-provider/release limitations.
This extension does not retroactively alter the phase 10 evidence above.
