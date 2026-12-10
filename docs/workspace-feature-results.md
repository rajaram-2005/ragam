# Active feature verification results

This records the whole-workspace run delivered with `282c30d`. Subsequent private-device/Telegram-contact changes and their verification are documented in [private device contact](private-device-contact.md) and the current [status inventory](03-status.md). These earlier counts are historical evidence, not a claim about a later commit.

## Outcome

The local whole-workspace run completed with **12/12 automated stages passing**. This is **not full operational qualification of all 68 features**.

The executable traceability map is [workspace-feature-qualification.md](workspace-feature-qualification.md). Its reviewed classification currently yields:

- **19** features: automated contracts verified within documented bounds.
- **47** features: owner/device/provider qualification still required, even with passing regression suites.
- **2** features: implementation gaps (trained speech runtime and guaranteed monetary spending caps).

These are feature-level categories, not test counts or a product-completion percentage. A passing broad suite cannot establish every subfeature or external integration. Billing/payment collection is also absent: feature 66 covers non-payable rate/credit drafts and an optional contact-only link, not automatic payment processing or enforceable billing.

## Changes made

- Made the release HTTP smoke exercise the real account-free personal product by default. Kept account isolation as an explicit, separate internal fixture profile.
- Added all eight deterministic processor operations across Lite/Pro/Max to HTTP verification. These are resource profiles, not reasoning models.
- Fixed the Chat attachment-read race: Send is guarded during local extraction, selection invalidates prior approval, and late reads cannot reappear after switching conversations.
- Added personal/desktop browser security headers, WASM MIME handling and real 404 responses for missing asset bundles instead of successful HTML fallbacks.
- Added a locked development-only browser harness using the actual built UI, production personal launcher and API. It denies browser egress and does not mock API responses or disable CSP/web security.
- Added the 68-feature source/specification/test catalogue, generated guide, negative qualification tests, whole-workspace runner and CI traceability/both-HTTP-profile checks.

## Local verification

| Stage | Result |
|---|---|
| Production Web build | PASS |
| Core | 1,578 passed; 4 skipped; 0 failed |
| Web | 365 passed; 0 failed |
| Fabric | PASS |
| Desktop | 16 passed; 0 failed |
| Security regression fixtures | 30 passed; 0 failed |
| Feature catalogue/qualification tests | 7 passed; 0 failed |
| Documentation accuracy | 50 passed; 0 failed |
| API contract/filesystem inventory | PASS |
| Production-personal HTTP smoke | 24 passed; 0 failed |
| Internal account-isolation HTTP fixture | 24 passed; 0 failed |
| Real-browser workflows | 11 passed; no recorded page/console errors or external attempts |

The four skipped Core cases require ignored legacy trained-artifact packages. They are not qualified by these results and are not needed by the active deterministic processor. No tests were disabled to obtain the passing run. An earlier run correctly failed on three stale documentation line-count assertions; the generated inventories were synchronized and the **entire** runner was rerun successfully.

Browser coverage: desktop navigation/discovery screens for all five areas; account-free local owner with no configured provider; text attachment and deterministic Chat processing; generated native Image and Video previews; mobile navigation/layout for all five areas; actual static security headers and missing-asset failure. Local Plugins/MCP invocation is covered by HTTP, not claimed as browser invocation coverage. Native HSG outputs are procedural, not trained neural generation.

The browser ran in an isolated Linux container with the explicit no-OS-sandbox flag; same-origin enforcement, web security and CSP remained enabled. This is not qualification of the Windows installer, native OS playback or target GPU/drivers. The new browser dependency audit reported zero vulnerabilities; this is not a full security assessment.

The final local evidence directory was `/tmp/ragam-feature-final-verification` (private logs and `report.json`; temporary, not committed). Reproduce using the setup and commands in the qualification guide. Passing local results do not establish fresh GitHub scanner/platform results on the subsequent commit.

## Remaining work, not silently waived

1. **Trained speech (feature 23):** retained recording/compatibility fixtures do not supply an active transcription/generated-speech runtime. Verified artifacts and a supported runtime path are missing; OS read-aloud is a different feature.
2. **Monetary spending cap (feature 57):** permission, attempt and token controls exist. Guaranteed currency-denominated caps, including provider-side charges, are not implemented.
3. **Real external services:** exact compatible provider/model and remote tool access, explicit transfer/cost approval and authorized end-to-end round-trips remain necessary. Fixtures do not prove account entitlement or vendor behavior.
4. **Owner Windows machine and company network:** installation, local speech playback, two enrolled devices on different networks, WireGuard reachability, restore drills and optional company operations still require target-environment tests.
5. **Release security:** fresh exact-commit platform/scanner CI, signing and independent security review remain distinct from the local security regression suite.

`npm run features:verify -- --require-operational` intentionally exits unsuccessfully while these operational requirements/gaps remain. No live paid requests, model downloads, deployment, merge or release publication were performed as part of this verification.
