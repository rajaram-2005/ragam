# Universal API provider rollout — step by step

## Goal and evidence boundary

All 44 catalogued providers should work through the same guarded universal API,
with provider-specific wire contracts, explicit account/model selection, separate
credentials for each connection, and no cross-provider fallback. Implemented
adapters and passing fixtures are necessary but **not sufficient for live
readiness**: vendor credentials, entitlements, regional access, billing and the
selected model must also work on each personal installation.

The development sandbox permits outbound traffic only to GitHub and package
registries, not vendor inference hosts. Live vendor authentication/inference
cannot be qualified here. Never paste vendor secrets into chat or Git; enter them
only in the installer's secure Provider Settings. No paid requests are authorized
by this rollout document or by running the fixture suite.

## Order and current progress

| Step | Scope | Current evidence |
| --- | --- | --- |
| 1 | Universal provider discovery and per-account evidence | All 45 descriptors tested; secondary accounts, selected models, keyless configurations, expired/failed health and secret filtering covered. |
| 2a | 24 Chat providers listed below | Real app HTTP through **both** universal namespaces and real gateway to isolated HTTP fixtures; no live vendor verification. |
| 2b | Six specialized Chat providers: Anthropic, Gemini, Cohere, Azure OpenAI, Vertex AI, Bedrock | Both universal namespaces covered with native auth/body/usage, completion, SSE termination checks, cancellation and failure isolation. Bedrock is buffered Converse, not token streaming; no live qualification. |
| 3 | Ten Image providers | Both namespaces: guarded async jobs, exact adapter/auth dispatch, stored PNG artifacts, errors, cancellation and credential-free delivery-host downloads. Isolated fixtures only. |
| 4 | Five Video providers | Both namespaces: guarded submission/polling, validated MP4 artifacts (never stills), errors, cancellation and delivery credential isolation. Isolated fixtures only. |
| 5 | Real configured-account qualification | Not executed here. Requires operator configuration, vendor access, current endpoint/credential validation and separate authorization of billable inference. |

Step 2a covers OpenAI, Ollama, llama.cpp, Baidu Qianfan, Alibaba Model Studio,
OpenRouter, Mistral, DeepSeek, Cerebras, DeepInfra, MiniMax, SiliconFlow, Moonshot,
Sarvam, Groq, Together, Fireworks, xAI, Perplexity, Novita, SambaNova, Hugging Face,
vLLM and LocalAI. The test asserts this is exactly the non-specialized Chat subset
of the catalogue; a newly added provider cannot silently escape the matrix.

For every provider in 2a, the test configures an isolated synthetic connection,
checks saving does not contact the peer, discovers a model through the expected
provider path, and explicitly selects that model. Then, for **each** namespace,
it checks discovery, insufficient-scope denial and consent denial without any
provider call, authorized completion, streaming, exact model/path/credential
header, and secret filtering. A quota failure is safely normalized and causes
exactly one request: no retry, substitute model or fallback provider.

Special cases include Sarvam's API-subscription header, xAI Responses streaming,
Alibaba's separate catalogue API, Together's bare model array, Fireworks' account
ID, OpenRouter's key probe, and DeepInfra/SiliconFlow catalogue filters. Paths in
the tests are independent expectations, not read back from the adapter under test.

## Discovery contract improvements

`GET /api/v1/providers` (and `/api/aetheris/v1/providers`) now adds:

- `adapterCapabilities`: actual implemented discovery, inference, streaming,
  authentication-probe and cancellation paths, not vendor/model guarantees.
- `connectionCount` and an allowlisted `connections` array with each saved
  account's connection ID, selected model, credential readiness, normalized health
  and count of previously inference-tested models.
- `connectionHealth`: current health of the summary account, including expired
  or failed states. Historical verification counts alone do not make current
  health verified.

The summary `connection` retains the primary account when present; otherwise it
shows the first saved secondary account. **This is discovery only**: it does not
activate, select, reroute to, or prefer a healthier account. A secondary account's
successful inference never qualifies an untested primary account.

`connection.model` now reports the store's real `selectedModel`. A successfully
configured keyless runtime or cloud-identity connection reports
`configured_without_stored_key`, rather than implying a missing key. This label
means configuration exists, **not** that authentication/inference was validated.

Existing `liveInference: connection_has_inference_evidence` is a historical
connection-evidence marker, not a live vendor guarantee. Interpret it together
with current health and the independent catalogue qualification field. Neither
fixtures nor discovery can certify billing balance, hardware or model capabilities.

## Operator sequence for each provider

1. Start the personal self-host installation. Open Provider Settings and choose
   the **exact** provider and modality. Start local runtimes yourself; connecting
   never installs models or software.
2. Enter the Core-reachable endpoint and provider-specific fields. Use secure
   settings for API keys or structured credentials. Local endpoints need their
   exact origin explicitly trusted by the operator. Do not use a browser's
   `localhost` to refer to a different Core machine.
3. Save the connection. Saving is not authentication and must not infer a model,
   activate another modality, spend money or silently reuse another provider's key.
4. Run that connection's explicit connection test. Inspect endpoint,
   authentication and discovery results separately. An adapter catalogue is not
   proof of vendor authentication. Resolve account, quota or region failures
   without fallback.
5. Explicitly select a returned model. Re-read the current connection revision
   before approving a request. A changed revision requires fresh approval.
6. If desired, authorize the existing possibly-billable inference-verification
   action for that exact connection and revision. This action is interactive
   owner-only; a universal developer key cannot manage credentials or authorize
   owner-only verification on its own.
7. Issue a scoped Ragam API key on your installation. Use the same key against
   `/api/v1` or the compatibility alias `/api/aetheris/v1`. Chat completion uses
   `POST /chat`; streaming uses `POST /chat/stream`. Requests still need explicit
   transfer approval for the current connection revision. Media, context, tools,
   sensitive data and native search have additional separate approvals.
8. Confirm the response identifies the selected provider/model and records usage
   without exposing credentials. Exercise cancellation and a controlled failure.
   Do not interpret a successful test for one model/account as proof for every
   model, modality or account.

Native procedural HSG Image/Video remains separately selectable and is not
reclassified as trained visual generation by this work. Provider billing costs
and INR customer billing drafts remain distinct; no payment gateway or automatic
collection is added.

## Reproduce the current cohort

```sh
node --test services/core/test/aetheris-api.test.mjs \
  services/core/test/universal-providers-http.test.mjs \
  services/core/test/universal-specialized-http.test.mjs \
  services/core/test/universal-media-http.test.mjs
# The dedicated CI API job runs these plus SDK/scope/local-runtime checks:
npm run api:test
```

These 65 tests use synthetic credentials and disposable local state. They make
no external provider requests. Broader provider adapter, universal scope/security,
SDK/OpenAPI and media suites remain part of the Core regression suite. See
[the provider framework](27-provider-framework.md) for the authoritative 45-entry
catalogue and [setup](04-setup.md) for personal-install configuration.


## Specialized Chat fixes and evidence

The six-provider cohort discovered and fixed two issues: five native SSE adapters
were incorrectly advertised as non-streaming because they implement `onText`
inside `chat`, and explicit quota-exhaustion codes were classified as rate limits.
The native wires now declare their implemented streaming and abort-signal paths and share a safe
HTTP error normalizer. Only bounded typed vendor codes affect exhausted-quota
classification; ambiguous Google `RESOURCE_EXHAUSTED`, AWS throttling, or prose
mentioning quota do not prove depleted billing. Error code/message responses never
include raw vendor payloads. Authentication/access refusals retain the established
`provider_auth_failed` contract. This supplies advice, not automatic retries.

For all six, the tests use production app and gateway HTTP sockets through both
universal namespaces, verify provider paths and native authentication, normalized
token usage, selected model, denied scopes/consent without outbound calls,
completion and response behavior, malformed results, auth/rate/quota failures,
and client-abort propagation to the provider socket without fallback. Truncated
native SSE streams produce an error and **no successful done event**.

Vertex's service-account credential uses an ephemeral generated RSA key; the peer
verifies the actual JWT signature, audience, scope, issuer and lifetime. The token
is cached for subsequent inference; neither private-key bytes nor tokens appear
in discovery or plaintext stored credentials. Bedrock uses temporary synthetic
IAM credentials, SigV4 headers and a session token. Its `/chat/stream` response is
a **single buffered done event** from Converse, without fake delta events; binary
ConverseStream is not implemented. Existing SigV4 algorithm/credential unit tests
remain part of Core. Cloud CLI identity modes are retained with their existing
strict endpoint/tenant/project tests, not claimed live-qualified by these fixtures.

The dedicated `npm run api:test` CI command now includes **both** Chat cohorts,
provider discovery, universal security, SDK/contract and local-runtime tests
(**67 tests** at the specialized Chat step; **85** with the media cohort). Adding the cohort only to a full Core run would not
have protected the separately named universal API qualification job.


## Image/Video completion and migration notes

All **ten Image and five Video catalogue providers** now have dedicated universal
HTTP coverage through **both** namespaces, completing the 44-provider fixture
matrix. This is not live vendor qualification or a claim that every hosted model
is supported. Tests select one documented model per adapter; catalogue equality
checks prevent an adapter from silently escaping the cohort. Other models and
controls retain their adapter-level constraints and need their own live checks.

The media matrix exercises connection setup/discovery, exact modality/auth and
submission paths, denied scopes and consent without provider calls, explicit
model dispatch, exactly one generation submission per job, async polling,
normalized HTTP quota/auth errors, and malformed/failed operations. Job completion
requires real stored bytes: test peers return encoded PNG and MJPEG-in-MP4 media,
then the test fetches the artifact through the universal API and compares its hash
and bytes. Another account cannot read the job or its content. A still image is
refused as video. Redirecting downloads, foreign polling URLs and raw async error
text do not become successful artifacts or credential transfers.

Cancellation tests abort the in-flight HTTP submission for all fifteen providers
through both namespaces. For fal Image/Video, Replicate Image/Video, Runway and
Luma, tests also observe the exact best-effort upstream cancel operation after
submission/polling. The Replicate cancellation bug (bodyless requests defaulting
to GET) is fixed to explicit **POST**; fal uses PUT and Runway/Luma use DELETE.
The cancellation capability means local signal propagation, **not** a promise
that a provider stops computation, refunds charges or supports server-side cancel
on every model. ComfyUI intentionally does not globally interrupt other jobs.

Fixed absolute polling URL handling in Replicate/fal/BFL: provider-returned paths
are sent from their validated origin, not appended to a configured version prefix
again. This prevents `/v1/v1/...` polling/cancel URLs. Polling origins must still
match exactly; delivery hosts are separately trusted and receive no API key.
Firefly uses a test-only gateway wrapper to redirect its hard-pinned IMS token
host to the fixture peer; the real transport still handles form encoding/HTTP.
This seam is disclosed, not a real Adobe token exchange or a production endpoint
configuration change. Curated model lists alone never prove authentication.

Wrong-modality connections are now rejected **before** enqueue/transfer. Native
media wires use the same safe typed HTTP-error normalization as native Chat.
Raw vendor failure reasons, arbitrary operation-state text and Gemini block/MIME
strings are not echoed into public failure records. No automatic provider/model
substitution, paid retry, collector, visual training or cloud deployment is added.

**External-media API migration:** `authorization.remoteMediaConfirmed: true` now
also **requires** the current `authorization.providerRevision`. Omitted or stale
revision returns `409 provider_changed`; missing consent returns `403
consent_required`. The Studio already sends both. Scripts/SDK clients should read
the current revision from `GET /api/v1/connections` (the saved-connection view)
and approve that exact revision before generation. Native HSG remains the default
and needs no remote authorization. OpenAPI/SDK operation schemas document this
conditional requirement. Existing media qualification fixtures were updated to
send explicit current approval, not to bypass the guard.

All provider implementation/fixture cohorts (steps 1–4) are now covered. Step 5,
authorized live account/model qualification on the personal installation, remains
unexecuted and blocked here by vendor-network restrictions. This work does not
authorize a merge, live call or deployment; the user selected finishing provider
work on the branch before considering main.
