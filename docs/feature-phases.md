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

## Phase 2 — Not started

Choose the next capability after Phase 1 review. Image editing and voice are possible
separate phases, not implemented or advertised by this plan. Vendor credentials,
paid-call permission and real hardware evidence must be obtained separately when needed.
