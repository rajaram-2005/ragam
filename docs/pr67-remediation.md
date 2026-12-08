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

## Still requires external/owner qualification

- Fresh CI must run against the companion head and, after integration, against #67's
  new head; the original failed statuses do not become green merely because a fix PR exists.
- Real downloaded Ollama/Qwen3 inference is retained as a mandatory CI gate. This
  sandbox has no installed Ollama/model and cannot reach the download hosts; local
  fixtures and decoder checks do not establish real language-model inference.
- No real cloud-provider call was made; owner configuration and consent are required.
- No actual clean Windows installation, restart/reboot/upgrade/uninstall/reinstall,
  target-machine backup/restore, Authenticode signing or cross-network VPN test was
  performed. These Founder Edition release gates are not solvable by claiming CI
  package output is a deployed or signed application.
- Full external OSS scanner execution/Compose and target-platform packaging remain
  CI qualifications, distinct from local regression suites. No findings or release
  gates are suppressed to manufacture a pass.
