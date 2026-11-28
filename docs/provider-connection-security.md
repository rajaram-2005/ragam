# Provider Connection Center security review

Review date: 2026-11-28. This is a source/fixture assessment, not a penetration-test certification or live-provider qualification.

| Threat | Implemented boundary / evidence |
|---|---|
| OAuth login CSRF / state replay | Owner-only CSRF-protected start; 256-bit state + separate 256-bit HttpOnly browser binding; ten-minute expiry; consume before await. Tests reject wrong/missing binding, repeated callback and logged-out/member sessions. |
| Code interception / PKCE downgrade | Server-held per-attempt 256-bit verifier; mandatory S256; RFC7636 vector; unknown/duplicate callback parameters rejected. No verifier or resulting key returned to JavaScript. |
| Redirect manipulation / open redirect | Operator-configured exact HTTPS origin (HTTP loopback development exception); fixed callback path and exact Host; fixed success redirect. No forwarded-host trust or caller destinations. |
| OIDC token substitution | No OIDC flow or ID token is implemented/advertised. OpenRouter returns an API key. Other OAuth/OIDC providers remain unqualified for browser connection in this change. |
| Token races / rotation | Adobe and Vertex cache keys include credential identity; bounded caches and in-flight exchange maps; concurrent exchanges coalesce; invalidation generations prevent late cache repopulation. Adobe secret rotation and short token lifetime have deterministic tests. |
| Stale callbacks/checks resurrect deleted credentials | Installation revision checked before/after exchange or provider check. Stale results are discarded. The post-exchange unused-key case tells the operator to revoke that key remotely. |
| Revocation failure | Local deletion is explicitly distinguished from vendor revocation. No unsupported revocation endpoint, success state or fake refresh result is exposed. Vendor keys must be revoked in their portals. |
| Cross-account credential management | Existing installation owner boundary remains intact. Members cannot modify/test/authorize/activate/delete; public views contain no decrypted credentials. This is a shared installation vault, not private per-member accounts. |
| Secrets at rest / accidental API exposure | Existing AES-256-GCM vault, random IVs, atomic rename, 0700 directory and 0600 files; existing master-key mode tightened. Explicit public field allowlists and finite verification/usage schemas; no raw vendor errors in reports. Backup/restart tests decrypt only inside the test process. |
| Provider SSRF / private network access / DNS rebinding | Every new outbound exchange/probe/inference uses the existing guarded transport. No redirects; DNS checked at socket resolution; private origins require explicit operator trust. The Center cannot modify trust settings. No ambient metadata-server probing. Existing SSRF regression suites retained. |
| Malicious model metadata / XSS | Bound model count/ID lengths, reject controls and credential echoes; React renders text, not HTML; official links allow only HTTPS without URL credentials. Provider model IDs never become remote resource fetch URLs in the Center. |
| API abuse / rate-limit bypass | Per-owner/source/installation buckets shared across provider IDs/routes (including the legacy model probe), independent callback throttle; two installation-wide checks and one per connection. No X-Forwarded-For trust. Single-process scope is documented. |
| Unintended costs / inference capability inflation | Model-list checks never generate media. Text inference needs explicit consent plus current revision/model; bounded requested output and no fallback/retry. Curated catalogue, auth acceptance, endpoint reachability, model discovery and inference remain distinct. |
| Secret-bearing logs / URLs | New application logs contain normalized codes/categories, never URL queries or vendor payloads. No provider secrets in browser persistence. OAuth authorization code appears only in the protocol callback query; operators must not enable raw proxy access logging for this path. Success redirect removes it and sets no-referrer/no-store. |
| CSRF / unauthorized mutations | Existing custom-header and origin checks remain in front of ordinary mutations. Callback validation is independent of ordinary session-cookie submission. Tests cover absent CSRF header, foreign origin, logged-out and member requests. |

## Residual risks / deliberately unimplemented

- No generic standard OAuth authorization-code/OIDC/refresh-token framework, ADC browser completion, IAM Identity Center acquisition, Entra login, or cross-provider shared identity has been qualified here. No endpoints are invented to hide this gap.
- Several existing adapters expose public or curated model lists. They cannot prove account entitlement/authentication; the report leaves that stage unknown. Most vendors have not received a separately qualified non-inference credential probe in this change.
- Credentials can coexist for different catalogue IDs; multiple private accounts for one provider ID and scope-aware shared credentials remain future work.
- The optional LAN proxy's Host rewriting does not match the strict OAuth callback Host contract. Manual credential entry remains available; no security guard was relaxed.
- No automatic vendor polling. Verification is historical and can become stale or revoked externally. Successful media jobs remain in the existing job/evidence system, not promoted to a new Connection Center inference stage.
- Process-local token/rate-limit state is unsuitable for claiming coordinated multi-replica behavior. Self-hosted single-Core Compose remains the supported architecture.
- Deletion cannot erase backups/snapshots, cancel already-issued remote credentials or guarantee no previously authorized request remains in flight. Rotate/revoke at the vendor when necessary.
- Independent scanner products and Docker need their own working prerequisites. Passing deterministic tests is not a substitute for ZAP, Semgrep, Gitleaks, Trivy, a browser accessibility audit or real-provider acceptance.
