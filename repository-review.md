# Ragam repository review

**Reviewed revision:** `7d798df` on `arena/132a266b-ragam` (PR #65).

## Subsequent PR #67 integration

The later [PR #67 repair record](docs/pr67-remediation.md) supersedes the dependency
status and delivery state below: the unused Squirrel packaging chain has now been
removed from the explicit desktop dependency graph, a clean install reports **zero
npm advisories**, and the desktop audit gate blocks all severities. Prior baseline
and remediation results below are retained as historical evidence, not current
unresolved-finding counts. The latest combined Core inventory is 1,582 cases.

## Remediation update — 2026-12-04

The findings below describe the **original reviewed revision**, not the updated working tree. The user subsequently authorized fixes. Seven findings have targeted fixes; R1 is mitigated but retains moderate dependency advisories. Changes have not been committed, pushed, merged or deployed by this remediation turn.

| Finding | Current disposition and verification |
|---|---|
| R1 — desktop dependencies | **Partially resolved.** Pinned minimatch 11.0.11, cross-spawn 7.1.1, tar 8.1.5 and ASAR 4.3.4 with glob 14.0.6. Legacy glob 7 retains compatible minimatch 3.1.5 rather than an incompatible major. Audit moved from 1 critical / 2 high / 10 moderate to **0 critical / 0 high / 8 moderate**. Clean install and ASAR/tar/builder-reader/spawn regression tests pass. Desktop CI now blocks high/critical advisories. |
| R2 — Fabric local request boundary | **Fixed in code.** Validate loopback Host; reject browser Origin/cross-site metadata; require mutation header and JSON; bound socket reads; reject ambiguous, truncated and oversized body framing without unbounded draining. Focused server suite: **35 passed**. CLI example and Fabric documentation updated. |
| R3 — connection/disconnect race | **Fixed in code.** Serialize joins, invalidate pending joins on disconnect, clear credentials before network logout, and best-effort revoke known late credentials. Report remote revocation separately from local disconnection. Focused team suite: **37 passed**, including two deferred-response race tests. |
| R4 — document transfer consent | **Fixed in UI/documentation.** Review explicitly sends selected text to the company server; final approval sends the reviewed request to the configured AI provider. Regression confirms selecting files causes no AI request and review does not execute inference. |
| R5 — history loss on live refresh | **Fixed in code.** Merge/deduplicate/sort loaded windows; bound cache to 1,000 messages. A server-instance/context revision plus existing ACL/AI changes resets cached history on security-sensitive changes. Rendered test covers older-history preservation, overlap and retention reset. |
| R6 — advisory security workflow | **Fixed in workflow.** Removed scanner `continue-on-error` for PR/Arena refs; report upload remains unconditional. Added desktop high/critical audit gate. Security-runner policy regression: **30 passed**. GitHub branch-protection settings are separate and were not changed. |
| R7 — tracked accessibility output | **Fixed in source control/test harness.** Removed two generated files from tracking; use unique ignored cache directories with cleanup. Full Web tests and a subsequent lightweight scanner run complete without the prior missing-file race. |
| R8 — supported release policy | **Fixed in policy.** SECURITY.md now supports 0.2.x and identifies current 0.2.0. Existing lifecycle regression checks VERSION, package version and policy consistency. Documentation/release suite: **65 passed**. |

### Verification of the remediated working tree

- Core: **1,577 passed, 4 pre-existing missing-artifact skips, 0 failed / 1,581 total** (NumPy interpreter configured).
- Web: **365 passed**; production Web bundle built successfully.
- Fabric: **841 collected cases completed successfully**, process exit 0, using the isolated Python environment.
- Desktop: **15 passed**, including after `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --prefix apps/desktop --ignore-scripts`. This is a clean dependency installation, not an Electron launch or installer build.
- Universal API fixtures: **85 passed** (overlaps Core).
- Documentation/release: **65 passed**; OSS security-runner regression: **30 passed**.
- Generated API/filesystem inventory and whitespace checks passed.
- Lightweight security scanner: **10 passed, 0 failed**, run after Web completed; no full commercial/OSS SAST/DAST qualification is claimed.

### Remaining limitations

The eight moderate desktop audit entries trace to legacy **glob → rimraf → temp → electron-winstaller / Squirrel** dependencies and their builder dependents. The underlying advisory is GHSA-c6wh-w8c3-cv3g (absolute ignore-pattern bypass when cwd/root contains braces). Modern glob is not a drop-in replacement for this legacy callback-based cleanup chain; a forced major override is not a safe fix. Upstream migration/removal of that packaging chain and target-OS packaging qualification remain follow-up work. Do not interpret the high-severity CI threshold as a zero-advisory claim.

Native Windows/macOS installers, Electron launch, real company/VPN deployment, live providers, remote session revocation under every network failure, GitHub required-check configuration and full external scanner qualification were **not established**. Disconnect guarantees local credential removal and prevents late local resurrection; remote revocation remains best-effort if the server cannot be reached or the join response/token is lost. No credentials or real company data were used.

## Original review — Executive assessment

The repository has substantial automated coverage and several strong security boundaries. The optional company service is correctly separated from the personal implicit-owner Core in the reviewed routes. Nevertheless, **I would address the desktop build-tool advisories and the request/connection/privacy-consent issues below before treating this as production-qualified company infrastructure.** Passing tests are not proof that those untested cases are safe.

This is a broad engineering review, not a penetration-test certificate or a claim that every line is correct. The scan inventoried **958 tracked files**, examined architecture/configuration across the main components, syntax-checked **422 JavaScript modules**, pattern-scanned **834 tracked text files**, performed targeted manual code-path review, reran the suites listed below and constructed isolated reproductions for four behaviors. Not every line of all 958 files received manual review. No real company data, credentials, paid provider calls or public attack targets were used. Runtime data and installed/generated dependency trees were not treated as tracked source.

## Verified execution

| Check | Result from this review |
|---|---|
| Core | **1,575 passed; 4 existing missing-artifact skips; 0 failed / 1,579 total** |
| Web | **364 passed** |
| Fabric | **837 executed; successful exit** |
| Desktop unit tests | **13 passed** |
| Universal API fixture suite | **85 passed**; overlaps Core, not 85 additional unique tests |
| Production Web build | Passed |
| Generated API/filesystem inventory | Passed |
| Repository lightweight security scan | **10 passed**; limitations below |
| Web npm dependency audit | **0 reported vulnerabilities**, including dev dependencies |
| Desktop lockfile npm audit | **13 affected packages: 1 critical, 2 high, 10 moderate** |
| Desktop audit with dev dependencies omitted | **0 reported vulnerabilities** |

The existing PR checks were green when inspected. The OSS scanner step itself reported success in its recorded run; I did not independently download and review its entire artifact or rerun all external scanners. Its result does not invalidate newer or differing advisory-database findings from this review.

The lightweight scan initially failed because a Web test temporarily removed a tracked generated bundle while the scanner was reading tracked files. After the Web run and restoring that generated file, the scan passed. See finding R7.

The local Core run needs `AETHERIS_PYTHON` pointing to an interpreter with NumPy. Four missing real-artifact acceptance cases remain skipped locally; do not describe this as all real-model acceptance having passed.

## Findings, ordered by priority

### R1 — HIGH: Desktop packaging dependencies have critical/high advisory matches

**Evidence:** A fresh `npm audit --prefix apps/desktop --package-lock-only --json` reports 13 affected packages. Key locked versions:

- `cross-spawn@7.0.6`: registry-rated **critical** Windows command/argument injection advisory matches. References include `GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f`.
- `minimatch@11.0.4`: **high** aggregate severity, including expensive pattern/cache behavior and escaping correctness matches.
- `tar@7.5.22`: **high** aggregate severity, including extraction/link containment and resource-exhaustion matches.

**Files:** `apps/desktop/package-lock.json:1111–1115`, `:2291–2295`, `:3099–3103`; the minimatch override is in `apps/desktop/package.json:23–25`.

**Impact / qualification:** These are development/build-tool dependencies, not a demonstrated remote compromise of the running Ragam chat app. The production-only audit reports zero. They still execute in developer/CI packaging environments, particularly relevant for Windows installers. Advisory reachability depends on inputs reaching vulnerable subprocess/archive/pattern paths; this review did not exploit those dependencies. The report's HIGH priority is build-chain triage; the underlying npm critical rating is preserved rather than presented as proven product RCE.

**Recommendation:** Upgrade the packaging dependency tree with compatibility review; reassess the pinned minimatch override, regenerate the lock, audit again and rebuild/smoke all supported packages. Do not blindly apply npm's suggested major-version downgrade. Add an explicit desktop lockfile audit gate, not only Web npm audit.

### R2 — MEDIUM: Fabric's loopback HTTP API lacks browser-origin/Host/content-type mutation guards

**Files:** `services/fabric/fabric/server.py:197–219`, `:261–285`.

**Confirmed behavior:** The real HTTP handler accepted a `POST /pipeline/run` carrying an unrelated `Origin`, an unrelated `Host`, and `Content-Type: text/plain`. It invoked an injected harmless pipeline stub and returned HTTP 200. No actual training ran in this reproduction.

**Impact / qualification:** Binding to loopback prevents ordinary direct remote connections, but is not by itself a browser request-authentication boundary. Depending on browser private-network protections, a local web page, DNS rebinding or another local process may be able to trigger state-changing/resource-consuming operations. A complete browser exploit was **not** demonstrated; modern browser network protections may block particular paths. There is no claim that Fabric is publicly exposed by default.

**Recommendation:** Enforce an appropriate loopback Host policy, reject untrusted browser Origin/Sec-Fetch metadata, require JSON plus an explicit non-simple mutation header (or an explicit local token), and add HTTP integration tests. Also consider socket/body-read deadlines: oversized declared bodies are drained before rejection at `:185–207`, without an explicit per-connection application timeout, creating a separate slow-client resource risk.

### R3 — MEDIUM: An in-flight company connection can resurrect after disconnect

**File:** `services/core/src/team/connector.mjs:38–60`.

**Confirmed reproduction:** Begin a delayed join request; disconnect before the join responds; observe `{ disconnected: true, remoteRevocation: 'not_connected' }`; release the join response. `connect()` then saves the session and reports connected again.

**Cause:** The current session is checked before an asynchronous network wait, but there is no operation generation/mutex or post-await cancellation against a later disconnect. Multi-tab requests can reach this despite one component's busy state.

**Impact:** Disconnect is not a stable local privacy/connection boundary under overlap. Related concurrent joins can also race for the saved connection; the exact second scenario was not separately reproduced.

**Recommendation:** Serialize connection transitions or use a connector epoch; disconnect must invalidate pending joins. If an invalidated join returns a session, best-effort revoke it without persisting it. Add deterministic multi-request regression tests.

### R4 — MEDIUM: Document-context consent copy does not accurately distinguish the company server from the AI provider

**File:** `apps/web/src/components/TeamChat.jsx:220–225`; server-side review construction in `services/core/src/team/workspace.mjs:345–368`.

**Confirmed behavior:** Selecting a local synthetic text document caused no request. Clicking **Review exact AI request** then sent its full text in `/api/team/.../ai/review`, before clicking the separate execute/approval button. The personal connector forwards that review to the company service. The UI says: “Only text displayed in the exact AI review is sent after approval.”

**Impact / qualification:** There is no demonstrated automatic AI inference or pre-approval provider transfer. The company service necessarily receives the review input under the current design; it retains a pending approval in server memory. But the wording can reasonably imply that the document stays on the employee's machine until final approval. That is a material distinction for personal/local documents.

**Recommendation:** Say explicitly: “Review sends this selected text to your company server. Only final approval sends the reviewed request to the configured AI provider.” Consider a separate company-sharing confirmation or local preview before network submission. Test the company-transfer and provider-transfer consent boundaries independently.

### R5 — MEDIUM: Live refresh discards older history that the user explicitly loaded

**Files:** `apps/web/src/components/TeamChat.jsx:54`, `:87–97`, `:114`, `:210`.

**Confirmed reproduction:** Load older message 99 ahead of latest message 100. A live sync refresh returns the current latest window (100, 101). The component replaces its entire message array, removing 99. Scroll-position handling cannot preserve content that has been removed from state.

**Impact:** Readers in older history can lose their place repeatedly in active channels, and it can look as if messages disappeared. This is a client-window problem, not database data loss or an ACL bypass.

**Recommendation:** Merge authorized windows by message ID and maintain history cursors/read anchors, while still clearing immediately on access loss or retention changes. Distinguish normal new-message updates from events requiring a full security-sensitive reset. Test loaded history under live updates, not only bottom-following behavior.

### R6 — MEDIUM: PR security workflow success is not a blocking security gate

**File:** `.github/workflows/open-source-security.yml:50–68`.

**Evidence:** The scanner step deliberately uses `continue-on-error` on pull requests and `arena/**` branches. The workflow documents that this is advisory. Main/release refs remain fail-closed.

**Impact / qualification:** An all-green PR can still contain a failed qualification step, so merge reviewers cannot rely on the aggregate check alone. In the PR run examined here, the scanner step itself was successful; this is a workflow-policy risk, not evidence that that run hid a failure.

**Recommendation:** Make at least high/critical dependency and unreviewed-secret findings blocking before merge. If remediation must temporarily be advisory, expose a distinct required status that accurately reflects the merge policy and require explicit review of the detailed artifact.

### R7 — LOW: Tracked generated accessibility bundles make tests mutate source state and race scanners

**Files:** `apps/web/test/accessibility.test.mjs:20–47`; tracked `apps/web/test/.a11y-build/components.mjs` and `entry.jsx`; `scripts/release/security-scan.mjs:20–65`.

**Confirmed behavior:** The accessibility test deletes/recreates its build directory. The security scanner enumerated the generated file through `git ls-files`, then failed with ENOENT when the test had removed it. The Web suite also modified the tracked bundle; it had to be restored after verification.

**Impact:** Dirty working trees, unrelated generated diffs and fragile concurrent checks obscure real source changes. This is not a production vulnerability.

**Recommendation:** Generate under an ignored cache or unique temporary directory, remove generated bundle bytes from tracking, and make scanners operate on a stable source snapshot or tolerate deliberate exclusions.

### R8 — LOW: Published security support versions contradict the current release metadata

**Files:** `SECURITY.md:5–12` vs `VERSION:1` and root `package.json:3`.

**Evidence:** The security policy advertises support for 5.1.x and 4.0.x, while the repository identifies the current product as 0.2.0. Under the stated policy, the actual current version is not listed as supported.

**Impact:** Users and vulnerability reporters cannot tell which product releases receive security updates. This is documentation/governance drift, not a runtime exploit.

**Recommendation:** Reconcile the policy with the actual release/support process and validate release metadata consistency in CI.

## What is working well

- **Personal Core isolation:** production self-host refuses a non-loopback listener; invalid explicit bearer credentials do not fall back to owner access. Desktop uses sandboxed, context-isolated renderer preferences with Node integration disabled and restricted navigation.
- **Company authorization:** a separate API does not mount personal provider/owner administration. Private-channel authorization is server-side; history/search apply ACL checks before limiting. DMs remain company-owner-visible by design.
- **AI control:** reviewed request digests, single-use approvals, bounded context, provider/model allowlists and revision checks; no automatic provider fallback or inference on normal message send. Context/permission/policy invalidations have dedicated coverage.
- **Provider network boundary:** the main gateway checks destinations and DNS-resolved addresses, bounds request sizes and avoids credential-forwarding redirects. Explicit operator-trusted private endpoints are distinguished from default public endpoints.
- **Storage:** SQLite transactions, bounded message/history paths, credential hashing, encrypted local connector session records, and offline company snapshot/restore with credential revocation. Backups still need protected encrypted storage; a checksum is not an authenticity signature.
- **Supply-chain controls:** lockfiles, SHA-pinned GitHub actions, zero declared Core npm dependencies, a minimal nonroot Core container and read-only/no-new-privileges Compose settings. These do not remove desktop toolchain risk.
- **Supabase migration:** the tracked BYOK table enables RLS and revokes browser-role privileges, granting service-role access only. No connected project was queried or changed in this review.
- **Testing:** full Core/Web/Fabric suites, separate desktop/API tests, deterministic provider fixtures and explicit unexecuted-evidence boundaries. Current successful tests did not cover the reproductions above.

## Deployment and product-readiness gaps — not newly proven code vulnerabilities

1. **Your Windows host is not deployed or runtime-qualified here.** Company PowerShell/firewall/NTFS/Task Scheduler templates are tested as generated text, not exercised on your computer. Existing Windows desktop packaging CI is a different test and does not establish VPN-host readiness.
2. **Remote access depends on network conditions.** The WireGuard design needs a reachable inbound UDP endpoint. Public-IP availability, CGNAT, router forwarding, employee handshakes and exact firewall exposure have not been verified. Free software does not guarantee free inbound connectivity.
3. **Desktop artifacts are unsigned in the present workflow** (`.github/workflows/desktop.yml:118`; macOS identity is null in the desktop package configuration). Successful builds do not establish signing/notarization or a trusted update channel.
4. **No live provider/account/billing qualification was done.** Fixture coverage is not proof of real entitlement, model availability, quota behavior or vendor uptime.
5. **Company attempt caps are not monetary budgets; audit is not immutable; company DMs are not E2EE.** These are disclosed limits, not hidden guarantees. Production compliance/backup requirements need an operator decision.
6. **Bounded single-host design:** total conversation/message caps, eight-hour membership sessions and synchronous SQLite operations are suitable only after workload-specific validation. No HA/failover, production load/SLO qualification or automatic off-machine backup is established.
7. **Legacy/active architecture coexistence:** Fabric, model-training/release tooling, provider self-host code and historical hosted deployment evidence live together. README and several active modules clearly distinguish them, but security-version drift and large source/evidence surfaces increase review cost. Consolidate current operating guidance before adding more deployment modes.

## Recommended order of work

1. Triage/update the desktop dependency lock and make the relevant vulnerability checks blocking.
2. Fix Fabric browser-request guards and connector transition serialization; add regression tests for both.
3. Correct document-sharing consent before employees use local files in shared AI.
4. Preserve authorized historical windows during normal live updates.
5. Move generated accessibility bundles out of tracked source; reconcile security support versions.
6. Re-run suites/scanners, then conduct the actual Windows + two-network + backup-restore acceptance checklist before inviting real employees.

## Evidence locations in this session

- `/tmp/ragam-audit-core.tap`, `/tmp/ragam-audit-web.tap`, `/tmp/ragam-audit-fabric.log`
- `/tmp/ragam-audit-desktop.tap`, `/tmp/ragam-audit-api.tap`, `/tmp/ragam-audit-build.log`
- `/tmp/ragam-audit-web-deps.json`, `/tmp/ragam-audit-desktop-deps.json`, `/tmp/ragam-audit-desktop-prod.json`
- `/tmp/ragam-audit-security.json`, `/tmp/ragam-audit-security.log`
- `/tmp/ragam-audit-ui-repros.tap`; isolated connector/Fabric reproductions executed locally with synthetic data/stub work

These temporary logs are session evidence, not committed release artifacts. This report is the durable written summary. No implementation fixes, commits, pushes, PR edits, merges, live deployments or connected-app operations were performed for this review. The tracked generated Web artifact was restored after running tests.
