# Removed unsupported and obsolete product surfaces

The supported product is one personal self-host installation per person, on their
own supported computer, with optional configured local/cloud connectors.

Removed from executable entry points and the active interface:

- Central hosted BYOK Web/API and the fixed Vercel rewrite.
- Account login, signup, recovery, logout and hosted SSO HTTP routes/pages.
- The dedicated strict-offline runtime composition, its networking monkey patches,
  runtime/probe APIs and the older standalone server entry point. Old startup modes
  fail explicitly; they are not silently network-enabled.
- The unimplemented Diffusers catalogue row.
- Stub-only image editing, image/video understanding and speech synthesis/transcription
  methods, handlers, client calls, UI controls and generated API/SDK operations.
  These routes now return 404; capability discovery no longer advertises them.

Kept deliberately:

- Working local/cloud provider wires, provider OAuth/credential connectors and
  explicit model selection. Fixture coverage is not live-provider qualification.
- Native procedural HSG image/video generation, scenes/storyboards, Chat, MCP,
  plugins, knowledge, approved memory, workspace review and billing drafts/contact.
- Per-request `localOnly: true`, egress/SSRF/redirect/secret checks, current-recipient
  approvals, API-key scopes and explicit paid-call consent.
- Account-store readers/migrations, policy/adaptor libraries and supported historical
  artifact/storage tests. They preserve existing data and isolation, not old startup
  modes. Synthetic multi-principal tests seed contexts directly, never through a
  hidden replacement login endpoint.
- Historical SQL schema migrations, evidence and Git history. No private files,
  stored credentials, model downloads, remote databases or deployments were deleted.

No trained model, mobile installer, signing, live vendor or hardware qualification
has been invented. Unsupported capabilities were removed rather than made to look ready.

## Validation after removal

- Full Core suite: 1,453 passed, zero failed; four existing trained-artifact
  acceptance cases skipped because their ignored model packages are not installed.
- Full Web suite: 306 passed; production bundle built.
- Full Fabric suite: 837 passed with the locked Python dependencies.
- Desktop/launcher: 12 passed; cross-feature HTTP qualification: 23 passed.
- Security-runner regressions: 30 passed. All 11 revised authorization probes
  passed against real loopback HTTP through a local test proxy.
- Generated API/SDK contracts, documentation inventories and unused-import audit pass.

Docker images/Compose and ZAP were not executed in this sandbox (Docker unavailable).
The container hardening/configuration regressions are not a substitute for that run.
No live vendor inference, deployment, model download, payment or message was performed.
