# Ragam Founder Edition 1.0

## Product decision

Ragam is being qualified first as a single-founder, owner-operated workspace. The first production target is the founder's own Windows PC. The product must be useful and dependable for one operator before optional multi-user or enterprise capabilities are prioritized.

This is a release-scope decision, not a deletion mandate. Retain reusable authentication, authorization, provider, collaboration and deployment infrastructure where it is safe and maintainable. Do not make employee onboarding, employee roles, multi-employee presence, team administration, group calls or organization-wide billing prerequisites for Founder Edition 1.0.

## Release outcome

Ragam Founder Edition 1.0 is ready only when the following are demonstrated on a clean Windows installation:

- The Windows installer builds reproducibly and its integrity can be verified.
- Installation, first launch, application restart, Windows reboot, upgrade and uninstall/reinstall behavior are tested.
- The desktop shell starts the bundled Core and web UI, binds only to loopback, and exits without orphaning child processes.
- Workspace data and provider credentials persist across restarts and upgrades.
- Backup and restore are exercised on a real Windows host, including recovery after an interrupted restore.
- Owner sign-in/session recovery is documented and protected. No employee account workflow is required.
- At least one local model runtime and one explicitly configured cloud provider complete real inference when their credentials and local services are available. No provider is called live without explicit owner configuration and consent.
- Provider usage is visible. Any budget enforcement is described accurately; provider-side hard spending caps are not claimed unless the provider guarantees them.
- Security scans, dependency review, API authorization checks and installer qualification pass without suppressing unresolved findings.
- The release includes clear setup, backup, restore, troubleshooting and recovery instructions.

## Work sequence

### P0 — Release correctness

1. Keep Core, Web, Desktop, API inventory and release qualification CI green.
2. Resolve all known dependency advisories, including desktop packaging dependencies, by upgrading to compatible fixed versions and refreshing lockfiles. Do not use overrides that mask unresolved transitive risk.
3. Preserve fail-closed security checks. Investigate scanner/network failures separately from actual findings.
4. Verify that the desktop package contains every runtime asset it needs and no development-only or secret material.

### P1 — Windows founder deployment

1. Qualify the Windows x64 NSIS installer on a clean Windows 11 machine.
2. Test first-run startup, data persistence, provider setup, restart, reboot, upgrade, backup, restore and uninstall/reinstall.
3. Add Authenticode signing when the owner supplies a valid code-signing certificate and protected signing secret. Until then, label builds unsigned and provide checksum verification; do not imply publisher verification.
4. Provide a simple, founder-facing recovery path for Core startup failures, missing runtimes, corrupted local state and failed upgrades.

### P2 — AI and personal workspace

1. Verify Ollama and llama.cpp discovery and inference using exact installed model IDs.
2. Verify one cloud provider using owner-supplied credentials, explicit consent and a real completion.
3. Consolidate provider health, model selection, usage estimates and budget alerts in the founder's settings.
4. Qualify the Chat, Knowledge, Image, Video, Plugins and MCP workflows that the founder intends to use. Keep unverified features visibly labelled.

### P3 — Secure access from the founder's other devices

1. Keep the default desktop and local service loopback-only.
2. If remote access is needed, use an authenticated VPN or a reviewed relay design that handles CGNAT without exposing Core directly to the public internet.
3. Test from a second network and verify session expiry, device revocation and recovery.

## Explicitly deferred

- Employee provisioning and employee lifecycle management.
- Team roles, organization-wide administration and multi-tenant operations.
- Multi-employee presence, group voice/video calls and company-wide messaging workflows.
- Organization billing, employee chargeback and payment collection.
- Enterprise rollout automation and support for fleets of managed Windows devices.

These capabilities may be added later without changing the single-founder default.

## Current qualification boundary

The repository can build and test software in CI, but CI does not install Ragam on the founder's PC. A successful desktop package workflow is not proof of a clean Windows installation, a signed installer, real provider authentication, cross-network VPN access or a completed backup/restore on the target machine.

The current CI evidence must be checked against the latest commit before release. Any failed or pending workflow remains a blocker. Local Windows qualification requires the actual target PC and owner-controlled provider credentials.
