# Universal API and personal self-host implementation evidence

This report distinguishes executable contracts from provider/hardware/production qualification. Tests and CI links are recorded on the integration PR; the generated files themselves are not proof of a passing CI run.

| Deliverable | Implementation | Evidence / remaining boundary |
|---|---|---|
| Capability manifest and discovery | Exact HTTP method/path operations, ownership, scope, schemas, deployment, streaming and jobs | `capability-manifest.mjs`; `/api/v1/capabilities` and the compatibility alias. No `ANY` or path-family promises. Only implemented personal-workspace operations are advertised. |
| OpenAPI 3.1 | Generated from that manifest | `docs/api/openapi.json`; independently validated with Swagger Parser 13.1.0. Extensible envelope schemas do not replace domain-specific handler validation. |
| SDK and client contracts | Zero-dependency fetch/SSE client | `sdk/client.mjs`, generated `sdk/operations.json`; real memory/account-isolation requests, exact method/path/scopes, errors/request IDs, abort, chunked UTF-8 SSE and binary job content support. |
| Route/scope audit | Exact manifest-derived policy, fail closed | Every advertised operation is checked for native/canonical/compatibility mapping and insufficient-key HTTP denial; owner-only operations deny universal keys. This is not an assertion that every domain operation has a successful real-world integration fixture. |
| All-provider qualification matrix | All 45 catalogue identities have explicit evidence states | `provider-qualification.json`, offline qualification runner. 45 implemented wires; unimplemented adapters are not catalogued. Fixture suite result is measured separately from account-dependent credentials, live authentication/inference, billing and hardware. No live calls are made. |
| Personal self-host | Default direct-Core/desktop launch; cross-platform browser launcher | Full connector-enabled single-user workspace on loopback. Optional local Ollama/llama.cpp/vLLM/LocalAI/ComfyUI services use the same explicit Provider Settings as cloud connections. No separate offline startup or automatic model download. |
| Isolation/persistence | Executable regression coverage | Private workspace identity and history survive restart. Per-person launcher directories and locks prevent accidental concurrent sharing. CSRF, Host checks, scopes, secret storage and explicit external-transfer consent remain. Legacy offline library tests do not imply an active offline mode. |
| CI/security/desktop/release | Automated gates, including new API/provider contract job | Exact-head results must be green before merge. Production evidence, real hardware/media-understanding, signing/notarization and live-provider qualification remain NOT TESTED/BLOCKED unless independently supplied. |

## Launch and deployment boundary

```sh
npm ci --prefix apps/web
npm run self-host
# Backend-only development, private loopback default:
AETHERIS_MODE=self_hosted npm run core
```

See [personal-self-host.md](../personal-self-host.md) for OS-specific data paths, optional local models and shutdown/backup guidance. The launcher prints a loopback-only browser URL and uses a private per-OS-user data directory. Desktop keeps its existing application-data directory. Docker preserves its existing named volume and uses `self_hosted` with a shared container network namespace so Core remains loopback-bound. Never expose these account-free installations publicly.

The active Web build always opens the full personal workspace; `VITE_HOSTED_BYOK` cannot select a central service. Old offline local-storage preferences are no longer read. The separate strict-offline startup and its diagnostics/toggle UI are removed. An explicit old `AETHERIS_MODE=local` is rejected with migration guidance rather than silently weakening an old offline deployment. Configure an optional local-model runtime through Provider Settings instead; no model/service is installed or downloaded automatically.

Retained offline adapters, sandbox/policy libraries and tests remain compatibility/research code, not an active product mode. Existing API clients can still explicitly submit `localOnly: true` as a conservative per-request constraint; omitted requests use their selected connector and still require provider-revision approval. This compatibility guard never blocks the new UI. Public-endpoint validation, redirect/private-address protections, sensitive-data approval and payment safeguards are not removed.

## Reviewed workspace operations

`AETHERIS_WORKSPACE_ROOT` is opt-in. Only existing text files up to 256 KiB are supported. Reads/preview do not write the workspace. Preview stores a bounded, account-bound receipt and the complete before/after text with SHA-256 digests, with restrictive state-file permissions. Apply/rollback require an interactive owner, explicit approval and the reviewed expected digest; stale files, replay, symlinks, traversal and protected paths are refused. Writes are atomic and verified. Receipts survive restart; interrupted transitions fail closed and need manual review. There is no implicit shell, new-file creation, autonomous tool execution or privileged file operation. A local OS user who can mutate the workspace concurrently is outside the application authorization boundary.

## Reproduction

```sh
npm run api:generate
npm run api:check
npm run api:test
node scripts/api/qualify-providers.mjs --output /tmp/provider-qualification.json
npm run test:web
npm run web:build
npm run desktop:test
# Full serial Core and Python suites use the pinned Fabric requirements.
PATH="$PWD/.venv/bin:$PATH" node --test --test-concurrency=1 \
  services/core/test/*.test.mjs services/core/test/klyvaron-release/*.test.mjs
AETHERIS_PYTHON="$PWD/.venv/bin/python3" npm run test:fabric
```

No source code or report should label live provider tests, production release evidence or signing PASS based only on these fixtures.

## Cloud billing setup (not payment qualification)

The Core-backed connection center now exposes exact discovered-model pricing, customer draft credit policies, private monthly INR postpaid drafts and separate observed provider cost estimates. Payment processor selection is deferred by the owner: checkout, collection, tax invoices and credit-limit enforcement are disabled/unimplemented. This does not change provider consent, decrypt secrets into the browser, or establish live-provider functionality. See [cloud-billing.md](cloud-billing.md).

## WhatsApp contact replacement

The owner replaced the manual UPI flow with a signed-in **Contact on WhatsApp** button, retaining pricing, usage drafts and provider-cost visibility. The contact number is private runtime configuration. QR, claim and bank-review screens/APIs are removed; old private history is retained and QR sharing is disabled on startup. Contact does not integrate WhatsApp Pay, send messages automatically, verify a phone/account, collect money or settle drafts. See [payment-contact.md](payment-contact.md).

## Repeatable cross-feature functional smoke

The API-contract CI job now executes `scripts/release/e2e-qualification.mjs` on every push/PR, rather than relying only on the archived release-evidence JSON. Its temporary report and exit code reflect the actual current implementation. To reproduce without changing archived evidence:

```sh
node scripts/release/e2e-qualification.mjs --out /tmp/ragam-e2e-current.json
node scripts/api/qualify-providers.mjs --output /tmp/ragam-provider-current.json
```

The cross-feature runner checks authentication, exact Chat model routing, SSE, cancellation, history after restart, safe provider errors, native HSG PNG/MP4 artifacts without external calls, explicit external media consent, missing-provider refusal, isolated external image success/failure, video failure/cancellation, INR usage drafts and separate provider costs, WhatsApp link-only configuration/disable, retired payment URLs, member billing isolation, plugin permissions and in-process MCP invocation/recovery.

The media fixture requests explicitly select their provider and consent. Omitting a provider intentionally selects native HSG; a cloud model name alone is not a cloud-selection instruction. Native output is procedural rendering, not learned photorealistic generation. The smoke runner never uses real provider credentials, sends WhatsApp messages, collects payments or performs deployment. This complements—not replaces—the Core, Web, Fabric, offline/security and desktop suites. Live provider accounts, optional installed local model weights/runtime, remote MCP endpoints, signed installers and confirmed private contact settings remain separate per-installation/qualification steps. The unimplemented Diffusers entry and stub-only media APIs have been removed, not relabelled implemented.
