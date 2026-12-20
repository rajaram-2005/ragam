# Unified Non-ML Cognitive Architecture (Lite / Pro / Max)

Status: **scaffold + plan**. Interfaces and deterministic stubs are in place under
`services/core/src/cognition/`. Deep execution (HSG engines, adaptive loops) is delegated
to the existing first-party modules and is not reimplemented here.

This document is the design contract for the aim: *fully develop the Lite, Pro and Max
models with adaptive, predictive and emotional intelligence — without any machine learning.*

## 1. Scope and the one hard rule

The three Klyvaron tiers (`lite`, `pro`, `max`) become **one cognitive budget** that applies
to *both* reasoning and media generation. A "max" request means the same thing whether it
reasons or renders.

**Hard rule — no ML.** No trained weights, no learned parameters, no optimisation over data,
no gradients. Every behaviour is deterministic given its inputs and derives from frozen
constants or from episode-derived rules. This is enforced by a test
(`cognition.test.mjs`) that scans the module graph for ML imports.

This matches the repo's existing stance: HSG image/video generation is already a first-party
procedural engine, not a vendor model; and `klyvaron/affect.mjs` is already a rule-based,
consent-gated reader. This architecture makes that consistency explicit across all three
intelligences and all three tiers.

## 2. The three intelligences

### 2.1 Adaptive — case-based, not weight-based
*Module:* `cognition/adaptive.mjs` (wraps `adaptive/loop.mjs`).
Records episodes, promotes **verified-success** strategies into a reusable skill table, and
selects by a deterministic shape→strategy match. Reuses the existing "capture only verified
success" machinery; never bypasses its honesty checks. Budgets (`episodeWindow`,
`promoteAfter`) scale with tier.

### 2.2 Predictive — resource / hardware only
*Module:* `cognition/predictive.mjs`.
Given a plan it returns deterministic estimates of **compute units, peak memory, expected
time**, and a **qualification outcome** (reusing `deriveRuntimeCapabilityReadiness` from
`klyvaron/tiers.mjs` so a prediction can never claim more than the runtime can show). Tables
are hand-authored constants indexed by hardware class; there is no regression model. The
orchestrator calls `evaluateBudget()` *before* execution to refuse or downgrade over-budget
requests. This is the agreed first target for "predictive".

### 2.3 Emotional — consent-gated, never diagnostic
*Module:* `cognition/emotional.mjs` (wraps `klyvaron/affect.mjs`).
Reads **only the user's own words**, cites the message each signal came from, **abstains** on
unmatched messages, and **refuses to diagnose** or to claim its own feelings. Response-side
tone adaptation is bounded by the banned-claim guards in `adaptive/wording.mjs`. Consent is
required on **every** tier (`emotional.consentRequired === true`).

## 3. Unified tier profiles

Defined in `cognition/tiers.mjs`. A tier is one budget across four axes:

| Tier | Reasoning (`maxSteps`/`workingMemory`) | Media (`computeUnits`/`memoryMiB`/`timeBudgetSec`) | Adaptive (`episodeWindow`) | Emotional |
|------|----------------------------------------|------------------------------------------------------|----------------------------|-----------|
| lite | 4 / 8 | 4 / 512 / 30s (image only) | 16 | consent-gated |
| pro  | 12 / 24 | 16 / 2048 / 120s (image+video, ≤240f) | 64 | consent-gated |
| max  | 32 / 64 | 48 / 8192 / 600s (image+video, ≤1200f) | 256 | consent-gated |

## 4. Interaction flow

```
request ──classifyIntent──▶ kind (reasoning|image|video)
   │
   ├─ tierProfile(tier) ──▶ budget bounds
   ├─ predict.evaluateBudget(plan) ──▶ estimate + over-budget gate (refuse/downgrade)
   ├─ adapt.selectStrategy(shape) ──▶ frozen table, promoted skills win
   ├─ feel.readEmotionalState(messages, consent) ──▶ cited signals or consent:false
   ▼
execution brief ──▶ (HSG engine / adaptive loop) ──▶ feel.present(draft, state) tone
```

`reasoning.mjs` is the scaffold that wires these together; `execute` is intentionally `null`
until the engine calls are filled in during implementation.

### 4.1 Live wiring into `app.mjs` (request pipeline)

The three intelligences are connected to the real request/plan + HSG media pipeline through a
thin seam, `cognition/integration.mjs`, called from three `AetherisOmniApp` entry points:

- `generateImage({ ..., consent })` — native Klyvaron image tiers.
- `generateVideo({ ..., consent })` — native Klyvaron video tiers.
- `chat({ ..., consent })` — the reasoning/text path.

For each request the seam builds a **cognitive brief** via `buildBrief({ tier, kind, text,
params, messages, consent, hardwareClass })`:

- `deriveHardwareClass(this.hardware)` maps the detected RAM/GPU snapshot to a throughput class.
- `tierFromModelTags(chosen.tags)` picks the cognitive tier for the reasoning path from the
  routed model's `tier:<id>` tag (falls back to `pro`).
- `planRequest` then classifies (or accepts the media path's known `kind`), gates on the
  predictive budget, selects an adaptive strategy, and reads the consent-gated emotional state.

The brief is attached to the request, **not** used to rewrite it:

- Media jobs carry it in `job.meta.cognition` (the media queue surfaces `meta` in its public
  view and persists it), so it is present on both the queued job and the completed result.
- `chat` returns it as `response.cognition` alongside the model answer.

The media path has a dedicated seam, `media/hsg.mjs`, that turns the brief into an artifact:
`runHsgImage` / `runHsgVideo` take the resolved native tier plus the brief, call the
deterministic Klyvaron HSG engine, and return the media bytes **together with the brief as
`cognition`**. `#finalize` in `media/jobs.mjs` copies that `cognition` onto the job result, so a
caller that polls the job sees the strategy, predictive estimate, consent state and readiness that
governed the generation — never just the bytes. The driver renders at the tier the app already
selected (`#hsgImageTier` / `#hsgVideoTier`); it does not re-gate on `brief.error`, because the
engine supports every native tier and the core's modality table is known to disagree with it for
lite video.

Honesty properties that hold at the wiring layer:

- **Annotation, not silent change.** The brief reports `overBudget` and a `recommended` tier, but
  the HSG engine still renders at the tier the caller requested and `chat` still routes to the
  chosen model. The core never auto-upgrades, and it does not silently downgrade an artifact the
  user asked for — the gate signal is reported for the caller/UI to act on.
- **Consent by default off.** `consent` is an optional, explicit parameter. When absent (the
  default), `emotionalConsent` is `false` and the brief carries no inferred signal — the
  emotional intelligence abstains, exactly as `klyvaron/affect.mjs` requires.
- **Fail-safe.** `buildBrief` catches any core refusal (e.g. an unsupported modality) and returns
  an error-shaped object instead of throwing, so the live path keeps working and carries the
  honest reason.

## 5. Honesty invariants (testable)

1. **No ML** anywhere in `cognition/` (import scan test).
2. **Consent first**: emotional reads return `consent: false` and empty signals without an
   explicit user approval record; no tier may infer without it.
3. **No diagnosis / no fabricated feelings**: the reader only cites the user's own words; the
   wording guard blocks claimed or remembered emotional states.
4. **Honest readiness**: predictive qualification reuses the verified runtime derivation, never
   a label.
5. **Three separated status systems** preserved from `klyvaron/tiers.mjs`: product tier,
   model identity, and runtime readiness remain distinct; a tier definition never implies
   weights are installed or qualified.

## 6. What is scaffolded vs. implemented

Implemented now (deterministic, no ML):
- Tier profiles and the unified `describePlan` shape.
- Predictive estimates + budget gate.
- Emotional read/adapt wrapping the existing affect reader.
- Adaptive strategy selection over a frozen table + episode-store hook.

Left for implementation phases (stubbed, not built here):
- `reasoning.planRequest().execute` → delegate to HSG engines / adaptive loops per tier budget.
- Skill promotion wiring through `adaptive.learnAndReuse` end-to-end.
- Multi-step reasoning loop bounded by `reasoning` budget (reflection, working memory).

## 7. Relationship to existing docs
- `docs/11-klyvaron-family.md`, `docs/23-training-free-tiers.md`, `docs/33-model-independent-klyvaron.md`
  — the first-party, training-free engine lineage this builds on.
- `docs/25-adaptive-intelligence.md` — the adaptive loop this reuses.
- `docs/22-klyvaron-differentiation.md` — the honest-capability differentiation this extends to
  reasoning.
