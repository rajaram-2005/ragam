# Contributing to Aetheris Omni (Ragam)

Thanks for your interest in improving Aetheris Omni. This is a personal self-hosted
AI workspace: each person runs their own private installation. The codebase is
deliberately split into components with different dependency footprints, so please
read the layout below before changing anything.

## Prerequisites

- **Node.js 22.23.5** — pinned in [`.nvmrc`](./.nvmrc) and used by the production
  Docker images (`Dockerfile.core`, `Dockerfile.web`) and CI. Run `nvm use` (or set
  your runtime to the `.nvmrc` version) so CI, the container image, and your machine
  agree. The build relies on `node:sqlite`, so Node ≥ 22.5.0 is the hard floor.
- **npm** (for the `apps/web` component only).
- **Python 3.11 + NumPy** — only needed to run the `services/fabric` (training)
  test suite. The active product does not require Python or any GPU/torch runtime.

## Repository layout

| Path | What it is | Dependencies |
|------|-----------|--------------|
| `services/core` | The zero-dependency Node Core service (API, accounts, billing drafts, Klyvaron deterministic processor, native HSG media encoders, MCP server). | **None** — Node standard library only (`node:sqlite`, `node:crypto`, …). |
| `apps/web` | React + Vite single-page UI (the five areas: Chat, Image, Video, Plugins, MCP). | npm dependencies (React, pdfjs-dist, Vite). |
| `apps/desktop` | Electron wrapper that runs Core on loopback and serves the built UI. | npm dependencies. |
| `services/fabric` | Python + NumPy training/verification service (CPU-only, no torch). | `numpy`, `pytest` (see `requirements.lock`). |
| `supabase/migrations` | **Historical schema records only** — see the header comments. Not part of the active build. | — |
| `docs` | Architecture, status, security, release, and provider documentation. | — |

### Hard rule: keep Core dependency-free

`services/core` must stay at **zero npm dependencies** (CI enforces this). If you
need a library there, propose it in an issue first — the default answer is "implement
it with the Node standard library." `apps/web` and `apps/desktop` may use npm, but
Core never imports them.

## Building and running

```bash
# Core service (no install needed)
npm run core

# Web UI dev server (install once first)
npm run web:install && npm run web

# Desktop preview
npm run desktop:install && npm run desktop

# Full self-hosted stack via Docker Compose (loopback)
npm run self-host
```

## Tests

`npm test` runs all three component suites. They are independent:

```bash
npm run test:core     # services/core  (node --test, zero-dep, no install)
npm run test:web      # apps/web       (needs: cd apps/web && npm ci first)
npm run test:fabric   # services/fabric (needs Python 3.11 + NumPy)
```

Notes:
- `services/core` tests run one file at a time with `--test-concurrency=1` in CI
  because the Max acceptance tests exercise a CPU inference runtime that expects the
  whole worker-thread budget.
- If you change a generated contract or the OpenAPI document, run
  `npm run api:check` (and `npm run api:test` for the SDK/authorization contracts).
- If you change the native HSG media encoders (`services/core/src/klyvaron/hsg/*`),
  the `hsg-mp4` suite independently re-parses generated MP4/APNG bytes with a
  from-scratch reader — keep that decoder honest; do not make tests trust the encoder.

## Commit and pull-request conventions

- Keep changes focused; one logical change per PR.
- Describe *why* in the commit body, not just *what*.
- For fixes, add or update a test that fails without the fix.
- The CI pipeline enforces: zero-core-dependency gate, `npm audit` on production
  deps, OpenAPI validation, the HSG six-engine benchmark qualification, and the
  release-evidence gate. A red check states its reason — read the annotation.
- Do not commit provider credentials, API keys, or `.env` contents. Secrets belong
  in the operator's environment, never in the tree.

## Security

Found a vulnerability? Do **not** open a public issue with details. Follow
[SECURITY.md](./SECURITY.md) and report privately. The "historical hosted BYOK"
modules and the Supabase migration under `supabase/migrations/` are retained for
reference only and are explicitly out of scope for the active self-hosted build —
see `docs/30-hosted-byok.md`.

## Documentation

If your change affects behavior a user or operator sees, update the relevant
`docs/*.md` and, if it changes the contract, `docs/api/openapi.json`. The
`docs.test.mjs` suite checks that docs match the implementation (model cards,
released tiers, etc.).
