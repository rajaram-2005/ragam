# Universal API and local-first implementation evidence

This report distinguishes executable contracts from provider/hardware/production qualification. Tests and CI links are recorded on the integration PR; the generated files themselves are not proof of a passing CI run.

| Deliverable | Implementation | Evidence / remaining boundary |
|---|---|---|
| Capability manifest and discovery | Exact HTTP method/path operations, ownership, scope, schemas, deployment, streaming and jobs | `capability-manifest.mjs`; `/api/v1/capabilities` and the compatibility alias. No `ANY` or path-family promises. Local-only operations report unsupported in hosted deployments. |
| OpenAPI 3.1 | Generated from that manifest | `docs/api/openapi.json`; independently validated with Swagger Parser 13.1.0. Extensible envelope schemas do not replace domain-specific handler validation. |
| SDK and client contracts | Zero-dependency fetch/SSE client | `sdk/client.mjs`, generated `sdk/operations.json`; real memory/account-isolation requests, exact method/path/scopes, errors/request IDs, abort, chunked UTF-8 SSE and binary job content support. |
| Route/scope audit | Exact manifest-derived policy, fail closed | Every advertised operation is checked for native/canonical/compatibility mapping and insufficient-key HTTP denial; owner-only operations deny universal keys. This is not an assertion that every domain operation has a successful real-world integration fixture. |
| All-provider qualification matrix | All 46 catalogue identities have explicit evidence states | `provider-qualification.json`, offline qualification runner. 45 implemented wires, Diffusers pending. Fixture suite result is measured separately from account-dependent credentials, live authentication/inference, billing and hardware. No live calls are made. |
| Local-first runtime | Default direct-Core/desktop launch; explicit separate hosted process | Retained Ollama/OpenAI-compatible adapters and model registry composed with active memory, knowledge, MCP/workflow, usage, HSG and account data. Exact IDs, loaded vs installed vs inference-tested, multi-turn streaming, timeout and cancellation. No automatic download, cloud fallback or external search. |
| Offline/isolation/persistence | Executable regression coverage | Dedicated process tests block external Node fetch/HTTP/TCP/TLS/UDP and DNS; local identity, memory, selection, key hashing/revocation and workspace receipts survive restart. Universal keys cannot approve workspace writes. |
| CI/security/desktop/release | Automated gates, including new API/provider contract job | Exact-head results must be green before merge. Production evidence, real hardware/media-understanding, signing/notarization and live-provider qualification remain NOT TESTED/BLOCKED unless independently supplied. |

## Launch and deployment boundary

```sh
# Default: loopback-only local single-user process, no account or provider key.
AETHERIS_MODE=local npm run core
# Ollama native API is the default; to use a locally installed llama.cpp server:
AETHERIS_MODE=local AETHERIS_LOCAL_RUNTIME=llamacpp \
  AETHERIS_LOCAL_RUNTIME_URL=http://127.0.0.1:8080/v1 npm run core
# Deliberately separate process/deployment for owner-configured BYOK:
AETHERIS_MODE=hosted npm run core
```

Open the Web app using its relative `/api` proxy, or the desktop app. The local diagnostics panel probes the configured runtime and lists installed, loaded and inference-tested counts. Choose an exact discovered model; nothing is chosen or installed on the user's behalf. A missing or invalid runtime fails with an actionable error and no fallback. Existing encrypted cloud connections are preserved but are not activated or modified by local startup.

The existing Docker/Compose deployment explicitly selects `AETHERIS_MODE=hosted` to preserve container networking and backup/restore behavior. Its single-user loopback-published UI is **not** claimed to be strict-offline inference: a runtime in another container is not loopback. Use the direct/desktop local process for the strict loopback boundary; network-isolated container runtime/model packaging is not qualified by this change. Do not expose the account-free local process on a LAN or preview proxy.

## Offline threat boundary

The dedicated local Core process installs a process-wide Node networking guard before accepting requests. It blocks non-loopback DNS and connections, disables UDP/direct DNS resolution, pins `localhost` to numeric loopback and rejects redirects. Local adapters additionally validate their endpoint, cap response bytes and retain an abort/deadline through body consumption. Provider identity CLIs and OAuth routes are unavailable in local mode. No arbitrary shell execution, native add-on installation or executable plugin loading is offered.

This is not an OS network sandbox against arbitrary code injection, a malicious native extension, an already-compromised process, or a local model server that independently uses the internet. Operators needing machine-wide isolation must also apply an OS firewall/network namespace and configure the runtime itself offline. Media understanding and local function calling remain unqualified rather than being inferred from a model name. Native image/video generation is deterministic procedural HSG, not neural generation.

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

The media fixture requests explicitly select their provider and consent. Omitting a provider intentionally selects native HSG; a cloud model name alone is not a cloud-selection instruction. Native output is procedural rendering, not learned photorealistic generation. The smoke runner never uses real provider credentials, sends WhatsApp messages, collects payments or performs deployment. This complements—not replaces—the Core, Web, Fabric, offline/security and desktop suites. Live provider accounts, installed local model weights/runtime, remote MCP endpoints, hosted deployment and confirmed private contact settings remain separate installation/qualification steps. Diffusers is still pending; this audit does not relabel it implemented.
