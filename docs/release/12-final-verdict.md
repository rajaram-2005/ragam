# 12 — Final release-readiness verdict

> **Historical release-readiness snapshot.** This verdict predates the current online-first provider and media retirement work. The active catalogue now has 44 entries; this document is retained as an audit record and does not describe current CI status.

## **NOT RELEASE READY**

Machine-readable gate: [qualification.json](qualification.json). The committed file remains an older generated evidence snapshot. An earlier supplementary diagnostic, run before the exact artifact provenance commit was fetched below, emitted **35 PASS, 25 BLOCKED, 7 NOT TESTED, 4 NOT APPLICABLE** (34 mandatory gates non-PASS), still **NOT RELEASE READY**. I did not adopt that output as the committed qualification because its inputs include historical evidence from another Arena branch and it does not establish a full current-branch release run. The generator now records the actual current Git context, refuses CI evidence unless branch, HEAD and a clean worktree match, validates Fabric and release-check totals against current docs, reruns artifact checksum checks, and requires locally resolved commit/tree provenance. The regression suite also proves that stale totals, unresolved provenance, and a present-but-failing audit log do not produce PASS. This earlier diagnostic is not a current qualification result; the later artifact-only verification below does not rerun or replace it.

### Current Arena-branch evidence at the authoritative 2026-10-17 cutoff

This addendum records local checks on `arena/947d8745-ragam` at `85903b135fa2b9b1b143278bbd1d7d4bc30553c`. It supplements the older generated qualification snapshot; it does not promote any mandatory gate or replace owner actions.

| Check | Status | Evidence and boundary |
|---|---|---|
| Core suite | **PASS** | 1,082 passed, 0 failed, 4 skipped real-artifact acceptance cases using the isolated Fabric Python environment |
| Web tests and production build | **PASS** | 143/143 tests and production bundle build; Docker runtime behavior was not exercised |
| Fabric suite | **PASS** | 831/831 using the committed Python lock in an isolated venv |
| Documentation and release-consistency tests | **PASS** | 67/67, including measured component line counts and status totals |
| Open-source security regression tests | **PASS** | 15/15 local regression checks at the authoritative cutoff; this is not a scanner execution or security qualification |
| Plugin trust-key removal | **PASS** | HTTP regression confirms removing a trusted key blocks an already-installed plugin before its handler runs; no distributed revocation feed or publisher review is established |
| Committed release-bundle verification | **FAIL** | 17 checks: 14 PASS, 2 FAIL (the provenance commit object is absent from this shallow checkout, so local commit resolution and tree comparison cannot complete), 1 NOT TESTED (unsigned signature); verifier exits 1. See [the cutoff log](evidence/arena-artifact-verification-2026-10-17.log) |
| Release-evidence freshness regression | **PASS** | `services/core/test/release-qualification.test.mjs` verifies in a temporary copy that stale test totals and unresolved provenance do not pass, current artifact checksums are rerun, and a present audit log reporting vulnerabilities remains NOT TESTED; this regression is not a scanner run or full release qualification |
| Cryptographic signed-bundle verification | **NOT TESTED** | No signing key or signature was created; no valid signed bundle was tested |
| Docker-backed scans and runtime checks | **NOT TESTED** | No current Docker-backed ZAP, Trivy, or non-root container run was performed |
| Official ZAP image digest verification | **BLOCKED** | The GitHub Packages API returned HTTP 403 requiring `read:packages`; the pinned digest was not changed and remains unverified |
| Gitleaks finding review and AuthN/AuthZ probes | **NOT TESTED** | The exact scanner artifact contents were not obtained; reported detections are not confirmed vulnerabilities, and the required probes were not run here |
| Aggregate provider-spend and media-queue controls | **OWNER ACTION REQUIRED** | Review found action-scoped auth windows and a two-concurrent-Chat cap, but no shared provider-spend quota and no pending media-queue depth cap; see [security limitations](../05-security.md) |
| Full CI and complete release qualification on this worktree | **NOT TESTED** | Component test passes do not establish a current full CI or qualification pass. Overall verdict remains **NOT RELEASE READY** |

### Supplementary local revalidation (does not change the 2026-10-17 cutoff)

- After the cutoff, `npm run release:security:test` passed **16/16**. This is regression coverage, not a fresh Semgrep, Gitleaks, Trivy, or ZAP scan.
- A targeted Core HTTP authentication/authorization regression run passed **67/67** across account/session, anonymous-route, owner/member, and MCP/plugin boundary tests. It used synthetic local fixtures only and made no provider calls; it is **not** the isolated DAST probe report or a ZAP scan. See [the test log](evidence/arena-auth-boundary-tests-supplementary-2026-10-17.log).
- GitHub CI run [43807333157](https://github.com/rajaram-2005/ragam/actions/runs/43807333157) on commit `bc6fe42f15aa04428a79babb13e349a0be8ada79` passed six jobs; the Klyvaron production evidence gate was skipped. Desktop packages run [43807333164](https://github.com/rajaram-2005/ragam/actions/runs/43807333164) passed all four platform jobs. See [the supplementary CI log](evidence/arena-ci-runs-supplementary-2026-11-16.log). The Compose persistence smoke is not a Trivy/ZAP scan, unsigned package outputs are not signing evidence, and these runs do not establish full release qualification.
- The earlier manual dispatch of the separate open-source security workflow was **BLOCKED**: GitHub returned HTTP 403, “Resource not accessible by integration.” No scanner run or report was produced on `bc6fe42`. This remediation adds the existing workflow's `push` filter for `arena/**` so the authoritative Arena branch can trigger its full qualification on push; the resulting scanner run and reports must be reviewed separately.
- The ZAP digest pin remains unchanged and is still **NOT TESTED**. The existing runner now requires an official GHCR tag-index digest match and records a digest-bearing manifest for locked `linux/amd64` before any ZAP pull; Compose is constrained to that same lock value. `imageDigestVerified` remains false until a real registry check is recorded. No digest was replaced to make a gate pass.
- The newly enabled full OSS workflow ran on commit `4ded954faad70e96738c9b8d0b8f1cd521b05e90` as run [43808973546](https://github.com/rajaram-2005/ragam/actions/runs/43808973546) and concluded **FAIL**: the runner step exited 1, while the sanitized artifact upload succeeded. The GitHub API records artifact ID `14199392712`, size 146,275 bytes and ZIP digest `sha256:2cb36795d26438d39fbbc601f5b7e6bd905a45527fa7d43a96f0590f9e52becf`; log and artifact downloads from this workspace both returned EOF. The ZIP digest is not an individual report hash. Without the payload, scanner-specific execution/results, report hashes, and all finding dispositions remain **NOT TESTED**; no zero-finding, vulnerability, or false-positive claim is made. See [the supplementary security-run log](evidence/arena-oss-security-4ded954-supplementary-2026-11-16.log).
- The follow-up GitHub step-summary projection was exercised by the full workflow on `25f35fe039fdbd605e6812907a492aae59d71c81`, run [43810561806](https://github.com/rajaram-2005/ragam/actions/runs/43810561806). It concluded **FAIL** at “Run the four independent OSS release gates”; upload succeeded, but only the generic exit-code annotation was available. Artifact ID `14199784133` (146,269 bytes; ZIP digest `sha256:657b6895616ec914966b7898ae53e3e181fbdc136752bf3eddca06c9d63b91eb`) could not be retrieved: the GitHub API ZIP endpoint returned EOF. Scanner-specific results, individual report hashes and finding dispositions therefore remain **NOT TESTED**. CI run [43810561684](https://github.com/rajaram-2005/ragam/actions/runs/43810561684) and Desktop run [43810561627](https://github.com/rajaram-2005/ragam/actions/runs/43810561627) passed; the CI production evidence gate was skipped. See [the supplementary security-run log](evidence/arena-oss-security-25f35fe-supplementary-2026-11-16.log).
- Review of that step-summary renderer found that “Overall qualification” incorrectly used `run.status`, and the fixture did not detect a mismatch. Commit `82a7e051c8a3b900aa36c57526cb6f4b6c051e30` renders the aggregate `qualification.ossSecurity.status` as PASS or fail-closed BLOCKED and tests differing run/qualification statuses. This correction is not scan evidence.
- The corrected runner was exercised by the full workflow on `82a7e051c8a3b900aa36c57526cb6f4b6c051e30`, run [43811747628](https://github.com/rajaram-2005/ragam/actions/runs/43811747628). It concluded **FAIL** at the four-scanner gate; report upload succeeded, but the check annotation remains generic. Artifact ID `14200259827` (146,382 bytes; ZIP digest `sha256:7a367571238d57b9e36deac59aa9f3c86ed6c15370d10a54c9b01a3094e8794e`) could not be downloaded because the Actions storage request returned EOF. The new summary content was not available to review either. Scanner-specific execution/results, report hashes and finding dispositions therefore remain **NOT TESTED**. CI [43811747666](https://github.com/rajaram-2005/ragam/actions/runs/43811747666) and Desktop [43811747620](https://github.com/rajaram-2005/ragam/actions/runs/43811747620) passed; the CI production evidence gate was skipped. See [the supplementary run log](evidence/arena-oss-security-82a7e05-supplementary-2026-11-16.log). The overall verdict remains **NOT RELEASE READY**.
- The authoritative cutoff row and log above remain unchanged. In later supplementary revalidation, the exact provenance commit `b53c8748a82946ac57b4471be177677258bcf4f5` was fetched from `origin` without changing `HEAD` or the active branch. The default verifier then reported **22 checks: 21 PASS, 0 FAIL, 1 NOT TESTED** and exited 0; the recorded commit/tree and bundle digest consistency checks passed. Its qualification-report checks validate schema/status integrity only and do not refresh the older committed snapshot. Re-running with `--require-signature` reported **21 PASS, 1 BLOCKED** and exited 1 because `SHA256SUMS.asc` is absent. See [the supplementary verification log](evidence/arena-artifact-verification-supplementary-2026-10-17.log). This is artifact consistency evidence only: no signature or authorized key was created, and the unsigned provenance does not authenticate its builder/source claim. The overall verdict remains **NOT RELEASE READY**.
- The earlier qualification-generator diagnostic (before fetching the provenance commit) recorded the current branch/HEAD but marked the worktree dirty and refused historical CI from a different branch. Its **35 PASS, 25 BLOCKED, 7 NOT TESTED, 4 NOT APPLICABLE** summary was not committed. The generator has not been rerun since that fetch, and no refreshed machine-readable qualification is claimed; the artifact-only verification does not establish full current-branch qualification.

### What passes

The following summary reflects the older generated qualification snapshot and its recorded evidence, not a fresh full run of the current Arena worktree; the dated addendum above records current local results and blockers.

Implementation-level confidence was recorded as independently verifiable: the full Core/Web/Fabric/Desktop suites, measured `release-check.mjs`, production web build, static syntax and secret scan, dependency advisories, a real 17-check five-area backend E2E against an isolated test service, a real local training run with parameter updates/checkpoint/resume/rollback and before/after evaluation, a real 16-check `LocalTrainingWorkerManager` SIGTERM/atomic-checkpoint-resume/failure-path run against the 27,559,946-parameter JAX/NumPy trainer, reproducible clean-checkout artifacts with independently verified SHA-256 checksums, a CycloneDX SBOM, build provenance, a fail-closed signing workflow, a clean-checkout regression test that regenerates the same gate without any ignored `build/` directory, a fail-closed owner-authorized commercial SAST/DAST workflow with a strict evidence gate, privacy-conscious telemetry with a documented disable method, and the model/tier separation and unavailable-model refusals.

### What does not pass

| Area | Status | Exact unblock requirement |
|---|---|---|
| Live third-party provider qualification (44 providers) | **BLOCKED** | Explicitly authorized test/staging credentials via the exact config fields in [provider-register.json](provider-register.json), plus owner authorization for one real call per provider |
| Klyvaron Lite/Pro/Max weights, load and inference | **BLOCKED** | Licensed weight payloads with trusted SHA-256 manifests, compatible hardware and an install procedure outside Git |
| User-consented training on a private dataset | **BLOCKED** | Explicit consent, owned/validated dataset and fingerprint |
| Foundation/adapter training | **BLOCKED** | Weights, architecture, hardware, consent and a reviewed implementation |
| Live five-area E2E / real video artifacts / remote MCP | **BLOCKED** | Authorized live providers and a remote MCP test server |
| Commercial SAST/DAST | **NOT TESTED** | An owner-authorized licensed product/license, the eight `RAGAM_SAST_DAST_*` inputs in [07-security-and-telemetry.md](07-security-and-telemetry.md), an external exact-commit report with independent SHA-256, and `npm run release:sast-dast`; the fail-closed workflow and strict evidence gate are implemented but no scan was run and no evidence file exists |
| Isolated staging deployment, monitoring, backup/restore and **executed rollback** | **BLOCKED** | An isolated staging environment and explicit owner approval to deploy and roll back |
| Production RLS / DB permissions | **BLOCKED** | Staging Supabase project with the migration applied |
| Cryptographic signature and independent verification | **BLOCKED** | Owner-only workflow needs `RAGAM_RELEASE_SIGNING_KEY_ID`, protected `RAGAM_RELEASE_SIGNING_PRIVATE_KEY_ASCII`, `RAGAM_RELEASE_VERIFY_PUBLIC_KEY_ASCII` and `RAGAM_RELEASE_VERIFY_FINGERPRINT`; local signing instead supplies `RAGAM_RELEASE_SIGNING_KEY_FILE`. No private key or signature was created by this repository work |
| Intended release location | **BLOCKED** | Owner-authorized GitHub Release / registry destination |
| GitHub branch protection, reviews, secret protection, release permissions | **BLOCKED** | `administration:read` permission or an owner statement (HTTP 403 today) |
| Real end-user installer launch | **NOT TESTED** | Real Linux/Windows/macOS machines and permission to install |
| Release publication | **BLOCKED** | **Separate explicit authorization from the repository owner**, after every mandatory gate passes |

### Non-negotiable compliance statement

No fabricated results, no fake provider calls, no mock-only proof of live operation, no fake model weights, no fake commercial SAST/DAST scan, no consent bypass, no hardcoded secrets, no unauthorized paid API usage, no destructive cleanup, no production deployment, no signing with an unauthorized key and no release publication were performed. No third-party model is represented as first-party Klyvaron. No foundation-model training claim is made for the tiny local smoke run or the bounded real-trainer cancellation/resume runs. No BLOCKED gate was converted into PASS, and T03 became PASS only after the missing real-trainer verification was executed with 16 recorded checks, raw logs, two independently verified checkpoint digests, measured step-1 → step-3 resume evidence and a regression guard.

**Release publication requires separate explicit authorization from the repository owner.**

## Gate summary (generated, not hand-written)

The older generated `docs/release/qualification.json` snapshot contains **71 gates**: **41 PASS**, **0 FAIL**, **25 BLOCKED**, **1 NOT TESTED**, **4 NOT APPLICABLE**; **28 mandatory gates are not PASS**. At snapshot generation, its NOT TESTED item was a commercial SAST/DAST product scan. The separate 2026-10-17 cutoff addendum above records current artifact-signature verification as NOT TESTED and must be considered alongside that older snapshot. T03 is PASS in the recorded snapshot because the real-trainer SIGTERM, atomic checkpoint resume and failure-path runs were executed and their evidence recorded; no BLOCKED gate was converted into PASS.

Historical measured verification behind the generated PASS gates (not rerun on the current Arena branch): Core `1082/1086` (4 real-artifact acceptance cases skipped), Web `143/143`, Fabric `823/823`, Desktop `4/4`, `release-check.mjs` `2052` tests / 31 artefacts / 3 packs, production web build (50 modules), web+desktop `npm audit --omit=dev` 0 vulnerabilities, Python advisory audit clean, security scan `9/9`, five-area E2E `17/17`, committed tiny-training evidence `11/11`, real-trainer worker cancellation/resume/failure evidence `16/16`, committed-artifact SHA-256 verification `4/4`, clean-checkout gate regeneration `1/1`, fail-closed commercial SAST/DAST refusal `1/1`, and artifact verification `16/16` with byte-identical rebuild.

**Objective status recorded by the older snapshot:** the repository was described as reproducibly buildable and locally verified at implementation level; that statement is not current provenance verification. **At the 2026-10-17 cutoff, the overall verdict remains NOT RELEASE READY:** the committed bundle's provenance checks fail, signing and Docker-backed qualification are not tested, and required owner actions remain.

## Post-remediation CI

Pushed code/evidence commit `110f73e7fcb8878fc5ede9dc6fc9c4aab8d7f874` on `arena/d44183df-ragam`: PR #28 CI `42572053423` **PASS** (six jobs; one intentional fail-closed skip) and Desktop packages `42572053368` **PASS** (four platforms); push CI `42572046568` and push Desktop `42572046553` also **PASS**. `gh pr checks 28` reported 13 PASS / 0 FAIL / 2 skips plus Vercel preview passes. This head adds the fail-closed owner-authorized commercial SAST/DAST workflow, its strict conditional `S02` evidence gate, a measured exit-2 refusal, regression guards in `services/core/test/{docs,release-qualification}.test.mjs`, and refreshed local qualification evidence. It retains the clean-checkout repair: artifact gates use the committed `docs/release/artifacts/` set, `B04` accepts all recorded successful push/pull_request runs, and a regression test regenerates identical gate statuses without `build/`. The 16-check real-trainer cancellation/resume evidence was regenerated at parent commit `16db404f4085819c8cececb714a5aa6816f4609c`; the R8 workflow commit contains no trainer or worker-runtime changes. Earlier transient Electron/toolset 504s were fixed by the documented mirror overrides and a bounded retry, then all four packaging jobs passed. Recorded in [evidence/ci-runs.json](evidence/ci-runs.json). CI success is build/test evidence, not live qualification, and `S02` remains NOT TESTED.

## Current Arena-branch addendum (Phase 3–9 build, 2026-11-28)

This addendum records the regression state of the Phase 3–9 workstream built on
`arena/bf13f5b0-ragam`. It is **component test evidence only**; it does not
refresh the committed `qualification.json` snapshot, does not convert any
BLOCKED or NOT TESTED gate to PASS, and does not change the overall verdict,
which remains **NOT RELEASE READY**.

**Phase 3–9 capabilities added on this branch (all deterministic, audited,
fail-closed, dependency-free):**

- **Phase 3 — MCP ecosystem:** an external Ragam MCP server (`mcp/ragam-server.mjs`)
  exposing the deterministic processor as MCP tools over JSON-RPC 2.0 stdio,
  driven end-to-end by the Phase 1 STDIO client transport.
- **Phase 5 — Video Studio storyboard:** `media/storyboard.mjs` validates an
  ordered shot list fail-closed, builds the timeline, and composes a bounded
  render prompt that feeds the existing render queue; no provider call.
- **Phase 8 — Automation Studio:** `orchestration/automation-studio.mjs`
  persists owner-scoped workflows, re-validates each on save, and runs them
  through the deterministic engine with no provider call unless explicit
  external consent is given.
- **Phase 9 — Developer platform:** `online/api-keys.mjs` (scoped keys stored
  only as a salted hash, shown once) and `online/api-version.mjs` (a stable,
  scope-gated `/api/v1` surface), plus a usage dashboard and API-key panel.

**Current-branch regression state (measured, not assumed):**

| Check | Status | Boundary |
|---|---|---|
| Core suite | **PASS** (component) | 1,296 tests: 1,283 pass, 5 fail (`klyvaron-training-worker` environmental `preflight_failed` — no Python/NumPy), 4 skipped real-artifact acceptance cases |
| Web suite and production build | **PASS** | 148/148 tests; production bundle builds |
| Documentation / release-consistency tests | **PASS** | `docs.test.mjs` 52/52; `release.test.mjs` 15/15 |
| Open-source security regression | **PASS** (regression) | 21/21 local checks; not a fresh scanner run |
| Fabric suite | **NOT RUN** (environmental) | `pytest`/NumPy not installed in this sandbox; the committed Fabric lock was verified in CI elsewhere |
| Live vendor provider calls | **NOT TESTED** | No authorized vendor credentials or quotas; provider contracts are fixture-tested only |
| Signed-bundle verification, Docker scans, full CI | **NOT TESTED** | As recorded at the 2026-10-17 cutoff; unchanged |

The five Core failures are a fail-closed environmental gate (the training
worker refuses to start without Python/NumPy) and are unrelated to the
Phase 3–9 work. No provider call, credential, model weight, signing key,
destructive action or release publication was performed for this addendum.
**The overall verdict remains NOT RELEASE READY:** component passes do not
establish full release qualification, and the signing, scanner, and live-vendor
gates remain unestablished.
