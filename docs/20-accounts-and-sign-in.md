# 20 — Personal workspace identity (account sign-in removed)

The supported app opens one private workspace on the user's own computer. There are
no sign-in, sign-up, email/password recovery, logout or hosted SSO pages or HTTP
endpoints. `/api/auth` reports the local workspace identity; it is not a login service.
Old `/api/auth/*` account endpoints return 404. Provider OAuth connections remain
separate from signing in to Ragam and are retained where implemented.

Core binds loopback and checks the browser Host, origin and CSRF header. The OS user
owns the installation. Do not expose this account-free API publicly. API keys still
require explicit issue/revocation and scopes; an invalid bearer never falls back to
local-owner access. See [personal setup](personal-self-host.md).

## Existing data is not discarded

Historical account-store code and its storage regressions remain to read/validate old
data and preserve identity/context isolation. They are not a supported account server.
A sole existing account can retain its context principal under the existing reviewed
local migration. Ambiguous multi-account data fails closed without deleting accounts;
keep a stopped-instance backup and export/review accounts individually. Never merge
multiple people's stores by deleting their account metadata.

Tests that need multiple principals seed synthetic account contexts directly through
a test-only helper. They do not recreate the removed registration or login HTTP routes.
