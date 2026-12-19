# 30 — Hosted BYOK edition removed

The Vercel/Supabase hosted-account edition is no longer shipped. Its Web component,
stylesheet, fixed API rewrite and serverless API entry point have been removed.
`VITE_HOSTED_BYOK` does not select another app. `AETHERIS_MODE=hosted` is rejected;
it is never silently converted into an account-free public service.

Use [personal self-host](personal-self-host.md) on each person's computer. Cloud
providers and optional downloaded-model runtimes use the same Provider Settings.
No central Ragam account or external hosted database is required.

## Existing installations and data

This source cleanup does not delete or modify any remote project, database, account,
credential, or deployment. Existing remote deployments are not automatically stopped.
Retire them privately after exporting any required data and revoking their credentials.
The historical SQL migration that described the old schema has been removed from the
repository along with the hosted edition; this note remains only as a record of the cleanup.
Do not recreate or apply a destructive migration.
There is no automatic conversion of a multi-user remote database into a private local
workspace. Keep backups; do not copy secrets into the repository or browser storage.

See [unsupported surface removal](unsupported-surface-removal.md) for the full boundary.
