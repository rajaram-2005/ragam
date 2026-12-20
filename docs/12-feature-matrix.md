# Feature matrix: what Aetheris Omni does, and what it does not

> **Model archive notice:** model-training, weight, evaluation and release statements below describe historical experiments or plans only. Matching payloads are absent from this checkout; these records do not establish any current model release. Active Klyvaron uses deterministic model-independent processing, with Lite/Pro/Max as resource/workflow profiles.

> **Active product: online-only (Phase 2).** [Current setup, features and limitations](19-online-only-phase-2.md) supersede the offline-first product instructions below. Legacy local/research code remains for reference and regression tests; it is not loaded by `npm run core`. Suite totals include retained legacy coverage.

A capability audit against the consumer-AI market, with four statuses and no fifth. The
purpose is to make the gap visible in one place, because the failure mode this document
exists to prevent is a product whose documentation is a list of intentions.

**Completed** means implemented in this repository and exercised by a test. **Partial**
means implemented with a named limitation. **Planned** means designed, no code.
**Unsupported** means no implementation and no accepted design.

Line counts and suite totals quoted here are checked by
`services/core/test/docs.test.mjs`, which fails the build when a documented number stops
being the real one. The counts move when the code moves; that is the point of guarding
them rather than restating them.

---

## 1. Conversation (the Chat area)

| Capability | Status | Note |
|---|---|---|
| Streaming responses | **Completed** | Server-sent events; the client renders partial tokens |
| Multi-turn context | **Completed** | Messages are passed whole; nothing is persisted (L1) |
| Stop / cancel a generation | **Completed** | Aborts the upstream request, not just the display |
| Copy, regenerate, edit-and-resend | **Completed** | Edit resends from that turn; earlier turns are kept |
| Conversation history + search | **Partial** | Sessions, turns and recall are in the Chat **Conversation history** panel, which also lists sessions and deletes them. Still partial for one reason: search is lexical (BM25 over your own turns), not semantic |
| Suggested prompts | **Completed** | Shown on an empty conversation |
| Plain-language model control | **Completed** | Provider and location, never quantisation, unless Advanced is open |
| Privacy mode control | **Completed** | Strict offline / hybrid / online-enabled, with the trade-off stated |
| Memory the user can inspect and delete | **Completed** | Level 2 is implemented and reachable: the Chat **Memory you approved** panel lists, adds, edits, deletes, searches, exports and decides pending proposals, and the composer's switch to use it is off by default. Superseding a memory from the UI is not offered (editing in place is), which is a missing affordance rather than a missing capability |
| Citations from the user's own documents | **Completed** | Every grounded claim carries the chunk it came from; no evidence is admitted when there is none |
| Assistants / projects / spaces | **Unsupported** | Would be a sixth area; deliberately not built |
| Knows what is current, with a date and a source | **Partial** | The mechanism is implemented and tested: `klyvaron/trends.mjs` refuses a claim without an `http(s)` source, an observation date, a ttl and a licence, expires observations, and abstains while naming the age of the newest one it holds. The limitation is the whole capability: no model consumes the ledger, no artifact backs `trend.awareness`, and the family plan keeps its gate open at every tier — see [`22`](./22-klyvaron-differentiation.md) |
| Understands what the user expressed, across the session | **Partial** | Also a mechanism without a model: `klyvaron/affect.mjs` reads only the user's own messages, refuses without an explicit user consent record, cites the message, phrase and model version behind every signal, abstains when nothing was expressed, never reports a diagnosis, and stores nothing. `affect.history` is `unavailable` on every tier and nothing in Chat calls it yet |
| Voice conversation | **Planned** | Needs a speech model; none is installed |

## 2. Image

| Capability | Status | Note |
|---|---|---|
| Text-to-image generation | **Partial** | The built-in native HSG engine is the default route and generates PNG images with no weights, GPU runtime or external API; resolution and photorealism are bounded. No image provider is configured beyond it, so an external Image connection is used only when explicitly selected |
| Local image generation | **Completed** | The native HSG engine runs locally on CPU with no weights or GPU; resolution and scene-object budgets are bounded by the Lite/Pro/Max profiles |
| Image understanding | **Partial** | Adapters declared; no vision model is installed |
| Upload validation before processing | **Completed** | Magic-byte sniffing; a mislabelled file is refused |
| Prompt and output validation | **Completed** | Output is checked for genuineness, not just for arrival |
| Image editing | **Planned** | No inpainting or instruction-edit path |
| Gallery, history, re-run | **Completed** | Jobs persist with their parameters |

## 3. Video

| Capability | Status | Note |
|---|---|---|
| Text-to-video generation | **Partial** | The built-in native HSG engine is the default route and encodes a deterministic Motion-JPEG-in-MP4 with no weights, GPU runtime or external API; duration and resolution are bounded. No video provider is configured beyond it, so an external Video connection is used only when explicitly selected |
| Local video generation | **Partial** | The native HSG engine renders video locally on CPU with no weights or GPU; frame count, duration and resolution are bounded by the Lite/Pro/Max profiles |
| Video input handling | **Partial** | Magic-byte genuineness check; no frame-level analysis |
| Honest quality reporting | **Completed** | No quality adjective is attached to a generated video; the parameters are shown |
| Long-form / multi-shot | **Planned** | Requires a real video model |

## 4. Plugins

| Capability | Status | Note |
|---|---|---|
| Discover, validate, install, enable, disable, uninstall | **Completed** | Lifecycle with provenance retained |
| Scope model and least privilege | **Completed** | Declared scopes are enforced at invocation; elevated and forbidden scopes are separate sets |
| Approval gates for destructive actions | **Completed** | A destructive call without approval returns 409, not a warning |
| Built-in plugins | **Completed** | Two, both real |
| Third-party plugin ecosystem | **Partial** | The registry works and manifests can be signed (Ed25519, trust store, verified at install **and** before every invocation); there is still **no review pipeline**, and no revocation |
| Community store UI | **Planned** | |

## 5. MCP

| Capability | Status | Note |
|---|---|---|
| Register servers and enumerate tools/resources/prompts | **Completed** | |
| Schema validation of tools *and* of arguments | **Completed** | Everything is validated before invocation, and output is validated too |
| Risk tiers and approval gates | **Completed** | |
| Untrusted-input neutralisation | **Completed** | Tool output is treated as data, never as instructions |
| Timeouts and output limits | **Completed** | Bounded per call |
| In-process server | **Completed** | One, with four tools |
| Remote server transports beyond stdio/HTTP | **Planned** | |
| Server allowlist | **Completed** | `id:` and `origin:` entries, matched exactly, enforced at registration and again at every call; a malformed allowlist refuses to start |
| Signature verification of MCP servers | **Planned** | Plugin manifests are signed; the MCP wire protocol carries no signature to check, so a server's provenance rests on the allowlist entry that admitted it |

## 6. Models and routing

| Capability | Status | Note |
|---|---|---|
| Capability-aware routing across local and online models | **Completed** | Privacy restrictions override quality and cost |
| Every adapter declares real capabilities, hardware and licence | **Completed** | An unknown licence is recorded as `unknown`, not guessed |
| First-party model family with honest status | **Completed** | Three tiers; one partial, two recorded unbuilt |
| A tier label that cannot be faked | **Completed** | `tierClaimForArtifact()` looks the id *and version* up in the backing records, and the core emits no `tier:` tag or row value for a declaration nothing backs — asserted by installing an artifact that declares `tier: 'pro'` |
| Embeddings and reranking | **Partial** | Declared in the router; no reranker model is installed |
| Multi-tier local models (Pro, Max) | **Unsupported** | No artifact and no way to obtain base weights on this host |
| Model download and integrity verification | **Completed** | Digest checked before load; a truncated artifact is caught |
| Managed storage accounting | **Completed** | Measured, not estimated; 5 GB mobile budget with a 500 MB reserve, and `/api/storage` reports the bytes plus the unmanaged files the category walk cannot see |
| A first-party model that loads and runs locally | **Partial** | Klyvaron Lite loads from a verified artifact and generates in the core service; the model is a base completion model, so chat refuses it unless pinned. A full-size artifact has been installed into the on-device library and served over HTTP (`docs/experiments/lm-verification-run-67cdd58.json`). Real, and far below assistant quality |
| Local model integrity verification | **Completed** | The manifest's digests are re-checked before a byte is used; a corrupted install is reported and never loaded, silently deleted or described as ready |

## 7. Privacy and security

| Capability | Status | Note |
|---|---|---|
| Three execution modes | **Completed** | Strict offline / hybrid / online-enabled |
| Offline enforcement at the execution layer | **Completed** | Network egress is blocked, not hidden in the UI; the test asserts real blocking |
| Secret detection and redaction | **Completed** | Sixteen patterns; classification runs before egress |
| Credentials kept server-side | **Completed** | Never in the frontend bundle, logs or source control |
| Append-only audit ledger | **Completed** | NDJSON export, subject purge |
| Prompt-injection defence | **Partial** | Untrusted input is neutralised; a determined injection through a legitimate tool remains possible |
| Sandboxing of plugin code | **Partial** | Scope enforcement and process isolation; not a hardened sandbox |
| Rollback of a bad release | **Completed** | Known-good baseline retained with a digest |
| God Mode: broad but bounded | **Completed** | Budgets, timeouts and an audit trail apply; it is not unbounded |

## 8. Learning

| Level | Status | Note |
|---|---|---|
| L1 contextual adaptation | **Completed** | Session only; nothing stored |
| L2 user-approved memory | **Implemented and tested** | Approval is a database `CHECK`; deletion is real; the store attempts no network call |
| L3 procedural skills | **Partial** | Stored on disk, evidence-gated promotion, rollback, deletion tombstones and relevance matching are reachable over 12 routes and from a review panel in Chat; nothing loads a procedure automatically during a task yet |
| L4 strategy across tasks | **Partial** | Failure recurrence is implemented, and the cross-task transfer test has been run over 8 seeds and 4 task families — `docs/07` §9. Its verdict was `no_lesson`: nothing beat the a-priori baseline on the selection family, so nothing was transferred and the held-out families are recorded as observations. The remaining gap is that no component selects a strategy at request time |
| L5 model adaptation | **Partial** | SFT, preference and distillation paths exist; three stages are blocked on this host and say so |
| L6 verified release improvement | **Completed** | One promotion, one recorded rejection |

## 9. Consumer experience

| Capability | Status | Note |
|---|---|---|
| Five areas, Chat as the entry point | **Completed** | No sixth top-level section exists |
| Everyday mode / Advanced disclosure | **Completed** | One disclosure, not a mode switcher |
| Keyboard navigation and focus management | **Completed** | |
| Responsive layout | **Completed** | |
| Streaming, uploads, error-and-retry | **Completed** | A failure explains itself and offers a retry |
| Export and deletion of user data | **Completed** | |
| Learned procedures visible and controllable | **Archived** | Review, confirm, pin, set aside, restore and delete, in Chat's advanced view |
| Reviewed procedures (installed, versioned, selected for one message) | **Implemented and tested** | Owner installs a document; a structural review promotes a candidate; a member selects a validated, text-only procedure; rollback and deletion are recorded |
| Measured procedure comparison | **Implemented and tested** | Two versions answer the same cases; deterministic checks, regression-first verdicts, honest no-difference results, and a record without prompt text |
| Response styles (user-set wording) | **Implemented and tested** | Seven fixed styles in Chat, stored per account; a reply is audited, soft findings are shown without rewriting, hard claims are refused; nothing infers a style |
| Accessibility audit against WCAG | **Partial** | Keyboard and semantics are covered; no formal conformance audit has been run |
| Onboarding for a first-time user | **Partial** | Suggested prompts and plain language; no guided tour |
| Mobile build | **Partial** | Storage accounting and a mobile tier exist; there is no mobile application |

## 10. Benchmarks

| Capability | Status | Note |
|---|---|---|
| Reproducible evaluation with recorded conditions | **Completed** | Hardware, settings and versions are recorded with every result |
| Comparison against computed baselines | **Completed** | Three baselines, not a hand-picked one |
| Comparison against named competitor models | **Unsupported** | No competitor weights are obtainable on this host. Reporting a comparison would require fabricating it, so none is reported |
| Benchmark contamination checks | **Completed** | Development and evaluation data are separated and the check is automated |
| Published limitation of every result | **Completed** | Every result carries what it does not show |
| Pro and Max as this family's own models | **Partial** | The architecture, the four presets, the parameter and memory arithmetic and the recipe are implemented and tested (`klyvaron/architecture.mjs`), and a second artifact exists at a size this host can train — `klyvaron-mini-lm@0.1.0`, 1,421,952 parameters from random initialisation, on a corpus assembled from seven licence-checked sources with the evaluation held out by source: held-out perplexity 4.7342 against a bigram baseline of 15.8644, released with one soft failure (the wall-clock target) recorded rather than waived, in `docs/experiments/klyvaron-mini-lm-run.json`. `klyvaron-pro-lm` and `klyvaron-max-lm` still have no weights, and the recipe steps that need an accelerated trainer backend and compute are open — the plan keeps `artifact`, `measurements`, `own_weights` and `accelerated_runtime` open ([24](./24-own-models.md)) |
| The two differentiators as parts of the model | **Partial** | `age_buckets` and the `verdict_head` for the present, `state_emb` and the `state_head` for the person: conditioning tables and heads trained in the same loss as next-token prediction, with finite-difference-checked gradients in the NumPy trainer, and a prototype measured on generated data (verdict 1.0000 against a 0.5137 majority baseline, state 0.6934 against 0.2891, "none" recall 0.8333 on marker-free text). No artifact has been trained with the parts on real data — the released `klyvaron-mini-lm@0.1.0` carries them switched off, because its corpus has no evidence-age or expressed-state labels — so both capabilities stay `unavailable` |
| Composed Pro / Max tiers with no training | **Unsupported** | The technique is implemented and tested — `klyvaron/composition.mjs` records eight steps, including the licence allowlist and the memory fit — and it was **refused for this family**: a composed tier delivers a third-party model under our tier label, and `own_weights` can never be met that way. Kept as a checked alternative rather than an improvised one ([23](./23-training-free-tiers.md)) |
| A recorded stance against competitive comparison | **Completed** | `FAMILY_STANCE` records that the family does not compete and lists the forbidden claims; `stanceViolations()` refuses a tier whose own description names a vendor, and `validateFamily()` reports it as invalid. Tested in `klyvaron-differentiation.test.mjs` |
| Pre-registered transfer experiment | **Completed** | Thresholds, baseline and verdict vocabulary were frozen in `fabric/transfer.py` before the run; the result was a recorded non-transfer, not a tuned one |

---

## 11. How to read this table

No cell in this table is filled in to make the product look complete, and no row claims
parity with a named competitor. Where a capability exists at a smaller scale than a
frontier system, the cell says **Partial** and the note says how small — which is why
"Image generation" is Partial rather than Completed even though it works, and why
"Comparison against named competitor models" is Unsupported rather than Partial.

Three further rules apply to every row:

- **A row marked Completed has a test behind it**, not merely a code path. Where the
  test exercises the limitation rather than the feature, the note says so.
- **A row that depends on an external service says so in the note**, so that a reader can
  tell a capability that works from one that would work if a credential existed.
- **The counts move when the code moves.** Line counts and suite totals quoted in this
  document are asserted against the filesystem by `services/core/test/docs.test.mjs`, so a
  stale figure fails the build rather than ageing quietly.

---

## 12. Summary by status

Counting the rows above, so that the shape of the product is visible without reading all
of it:

- **Completed** rows are the majority, and they cluster in the areas a user touches
  most: conversation controls, plugins, MCP, privacy enforcement and the five-area
  interface.
- **Partial** rows cluster around *quality* rather than *existence*: retrieval whose
  precision is unmeasured, a sandbox that is enforced by scopes rather than by kernel
  isolation.
- **Image and video generation are Partial, not Unsupported.** The built-in native
  HSG engine is the default Image/Video route and generates PNG/MP4 with no
  pretrained weights, GPU runtime or external generation API; what remains Partial
  is photorealism, unbounded resolution and media understanding, which the notes
  state. No external image or video provider is configured beyond it, so an
  external connection is used only when explicitly selected.
- **Planned** rows are mostly model-dependent. They fail together if a model cannot be
  obtained, which is why the from-scratch Lite artifact matters: it is the one path that
  does not depend on a download.
- **Memory moved from Planned to implemented**, and its interface with it: memory can be
  listed, added, edited, deleted, exported and searched from Chat, and proposals are
  approved or rejected by hand. What keeps it Partial is superseding, not existence.
- **Learned procedures moved from module to surface and from untested to measured.** The
  skills subsystem is stored, served, versioned, rollback-able and reviewable in Chat, and
  the cross-task transfer question has now been *run* rather than deferred — with a null
  result. L3 stays Partial because nothing loads a procedure automatically, and L4 stays
  Partial because nothing selects a strategy from experience; both notes say exactly that
  instead of claiming a level is finished because its test exists.
- **Unsupported** rows are deliberate. Competitor-model benchmarking and a multi-tier
  local assistant family are not blocked by effort; they are blocked by weights and
  honesty respectively. Local image and video generation are no longer Unsupported: the
  native HSG engine provides them on CPU with bounded resources, which the notes state.
