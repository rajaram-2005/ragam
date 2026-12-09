# PR #67 repair and qualification record

## Target and delivery

Target: [PR #67 — Unify online Ragam with downloaded local model runtimes](https://github.com/rajaram-2005/ragam/pull/67), inspected at `f2a7be2106315f06cb210c09ae80de015d93c87b`.

The target subsequently advanced to `0926a5a5810ec25e1b22959396422c5c0c69fdaf`
with documentation-only inventory refreshes; those changes were also integrated
and the inventories regenerated for the combined source.

This Arena session is fixed to `arena/132a266b-ragam`, not PR #67's
`feature/unified-model-runtime` branch. The target head was integrated into the
session branch without switching branches, preserving the preceding local-security
and company-workspace fixes. Delivery is a companion pull request **into
`feature/unified-model-runtime`**. Neither PR is merged by this repair.

Founder Edition remains the primary single-owner Windows release scope from #67.
Existing collaboration work is retained as optional infrastructure, not promoted to
a Founder Edition release prerequisite.

## Observed failures

The inspected CI run `48087971450` reported failures in Core, Universal API and
Documentation. GitHub's job metadata shows both Universal API and Documentation
stopped at their first **generated contract check**, before their substantive tests.
There were no inline PR review comments or submitted reviews at inspection time.
The original run also had release verification and Windows packaging still running.

Job log downloads redirected to an inaccessible external blob host in this sandbox;
therefore no claim is made to have read the original Core failure traceback. The
combined source has instead been tested locally as recorded below.

## Repairs

1. Reconciled current-head source/module inventories after retirement of the
   ComfyUI adapter and integration of the retained optional collaboration work.
   Retired historical rows are not counted as active modules.
2. Regenerated all four manifest-derived API artifacts: OpenAPI, route/scope audit,
   SDK operations and provider qualification matrix. Generator check mode passes
   against the checked-in results; no check was disabled or made advisory.
3. Updated current measured suite inventories consistently in README, setup/status
   documentation and release/documentation assertions: **Core 1,582 + Web 365 +
   Fabric 841 = 2,788 cases**. Historical execution statements remain historical.
4. Removed the unused auto-installed Squirrel peer dependency from the desktop
   installer graph. Supported Windows packaging is NSIS; macOS remains DMG and
   Linux remains AppImage/deb. Project-local `.npmrc` uses explicit dependency
   resolution, and the lockfile no longer contains Squirrel/electron-winstaller/
   temp/rimraf or their obsolete glob chain. This is dependency removal, not an
   advisory exclusion or a forced incompatible glob override. See
   [desktop build dependencies](../apps/desktop/README.md) for the peer-resolution
   trade-off and future-upgrade requirements.
5. Desktop CI now blocks **every low/moderate/high/critical** npm audit finding.
   Added a regression asserting the legacy installer chain is absent and the
   configured platform builder modules/NSIS registration still load.
6. Corrected the stale Chat-only Connection Center guide and ten-Image-connector
   Studio count. Marked the old media-removal audit as historical and added
   assertions preventing the current guide from drifting back to that retired scope.
7. Bounded FFmpeg package-manager retries and all new external qualification steps
   with explicit timeouts. Decoder/version reporting no longer uses a truncating
   pipe; unavailable tools still fail rather than skipping qualification.
8. Preserved the prior request/credential/approval fixes, fail-closed OSS workflow,
   generated-accessibility-output cleanup and version-policy consistency checks.

## Local verification

| Check | Result |
|---|---|
| Full Core | **1,578 passed, 4 existing missing-artifact skips, 0 failed / 1,582 total** |
| Full Web | **365 passed** |
| Full Fabric | **841 cases completed successfully; exit 0** |
| Desktop / launcher | **16 passed** after clean dependency install |
| Universal API fixtures | **85 passed** (overlaps Core) |
| Documentation/release | **65 passed** after inventory reconciliation |
| OSS security-runner policy/fixtures | **30 passed** |
| Lightweight repository security scan | **10 passed, 0 failed** |
| Production Web bundle | Passed |
| API generation and filesystem inventory check | Passed |
| Independent OpenAPI parser | Swagger Parser accepted OpenAPI 3.1.0, 134 paths |
| Desktop npm audit, including build dependencies | **0 reported vulnerabilities** after clean install |
| Web npm audit, including development dependencies | **0 reported vulnerabilities** |
| Independent native HSG media decode | **All six Image/Video profiles passed FFmpeg/FFprobe decoding**, dimensions and video frame-count/distinct-frame checks |

These results are local checks against the integrated source, not the original
PR head or a future GitHub merge commit.

Verification tools were installed outside the checkout; no model or generated-media
payload is added to Git. The clean desktop dependency installation used
`ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --prefix apps/desktop --ignore-scripts`,
so it is not an Electron launch or native installer build.

## Follow-up repairs and fresh-CI evidence

The companion is [PR #69](https://github.com/rajaram-2005/ragam/pull/69),
with base `feature/unified-model-runtime`; neither #67 nor #69 is merged.

- Fixed the oversized-upload regression to send only headers plus a bounded body
  prefix before reading the rejection. The server explicitly advertises
  `Connection: close` on early rejected uploads. Both header-only and partial-body
  oversized uploads are covered, without a full-body-send/early-close socket race.
- Fresh Fabric verification completed all **841 cases**; the focused HTTP server
  suite passed **35 cases**, and a separate **100-request** raw-socket stress check
  passed. The later combined command's nonzero status was a separate post-suite
  import missing `PYTHONPATH`, not a pytest failure.
- Added bounded, sanitized failure annotations that preserve scanner stages,
  failed gates, package versions/fixed versions and DNS hostnames. Annotation
  batching respects GitHub's message/count limits. Raw scanner logs, source
  snippets, credentials and request/response bodies remain withheld.
- The annotations identified all **46 Trivy findings** in the previous pinned
  Caddy edge image, not in Core/Web. Added `Dockerfile.edge`: keep released Caddy
  **2.11.9**, rebuild with **Go 1.27.5**, update Smallstep to remove retired
  `go-jose/v3` rather than ignore its unfixed advisories, and update networking,
  cryptography, OpenTelemetry and Alpine packages. The scanner and production
  Compose definitions now use the same Dockerfile/image; its SHA-256 and runtime
  base-image digest are checked against the lock. The LAN password-hashing helper
  builds/uses that same remediated image rather than executing the old image.
- Added an independent Caddy build/configuration/runtime-smoke CI job. Both the
  normal and rendered LAN configuration shapes are checked during construction;
  the LAN adaptation does not generate or bake a private CA into the image.
- ZAP target-health probes passed even while active scans failed. Disabled ZAP
  telemetry and automatic add-on updates without granting network egress. Inspection
  of the packaged scripts also identified their `./zap.out` scratch file: ZAP now
  uses its private writable home as its working directory, while `/zap` and the
  container root remain read-only. Per-scan diagnostics no longer reuse stale logs
  from the version preflight. These changes still require a complete active-scan
  result; reachable health probes alone cannot pass DAST.
- Latest local reruns: **30 security-runner fixtures**, **35 Fabric server cases**,
  **65 documentation/release cases**, and generated API/inventory checks passed.

Historical remote evidence at `7647156`: CI run `48090970736` succeeded, including
actual downloaded Ollama/Qwen3 inference and independent native media decoding;
Desktop runs `48090970746` and `48090952283` succeeded across their platform jobs.
At `95fef22`, fresh Core, Web, Fabric, API, documentation and Compose smoke jobs
also passed. Those results do not qualify the subsequently changed Caddy build or
ZAP execution. Superseded active runs were canceled when necessary to free runner
capacity; cancellation is not recorded as a passing check.

Remote follow-up at `cbd8559`, run `48350110920`: the rebuilt non-root Caddy
configuration/build/runtime smoke **passed**; Trivy's dependency gate **passed**
with the former 46 package findings and the new Dockerfile findings removed.
SAST, finding review, secret scanning, authorization, checksums and source integrity
also **passed**. Web active scanning completed, with missing CSP and informational
observations retained. API active scanning still failed with
`ScanNotStartedException:main:507`. The packaged API script requests `API-Minimal`,
but the pinned container ships it under `/home/zap/.ZAP/policies`, not the new
private home. The wrapper now seeds that **unchanged bundled policy** before Java
starts. Production and scan Nginx configurations also add CSP/frame/nosniff/referrer
headers; all **365 Web tests** and a fresh production bundle passed locally.

**Fresh complete DAST and current-head qualification remain pending.** No finding,
severity, scanner, image or release gate has been excluded to turn failures green.

## Still requires external/owner qualification

- Fresh CI must run against the companion head and, after integration, against #67's
  new head; the original failed statuses do not become green merely because a fix PR exists.
- Real downloaded Ollama/Qwen3 inference is retained as a mandatory CI gate. The
  earlier successful remote execution above is historical evidence, not a substitute
  for current-head verification. This sandbox cannot perform that download locally.
- No real cloud-provider call was made; owner configuration and consent are required.
- No actual clean Windows installation, restart/reboot/upgrade/uninstall/reinstall,
  target-machine backup/restore, Authenticode signing or cross-network VPN test was
  performed. These Founder Edition release gates are not solvable by claiming CI
  package output is a deployed or signed application.
- Full external OSS scanner execution/Compose and target-platform packaging remain
  CI qualifications, distinct from local regression suites. No findings or release
  gates are suppressed to manufacture a pass.
