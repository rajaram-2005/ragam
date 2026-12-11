# Company Linux/VPS deployment runbook

**Status: deployment tooling prepared and locally tested; no live server deployed.** You must supply the company server/domain and arrange authorized server access. Do not send passwords, private SSH keys, invitations or provider keys in chat. This environment has not provisioned a VPS, changed DNS, opened firewall ports, obtained certificates or started a public service.

The service is a single-process SQLite text workspace, not a horizontally scalable SaaS. Use a maintained Linux distribution with systemd, a patched supported Node 22 release (minimum 22.5), Caddy 2, enough persistent disk, monitored backups and a company-controlled DNS hostname. This package does not deploy the optional AI Core automatically.

## 1. Choose a reviewed revision and generate configuration

Use a reviewed Ragam checkout containing `scripts/company-server.mjs`, `company-deploy.mjs` and `company-storage.mjs`. Do not substitute an older `main` checkout that lacks these changes. Keep the application checkout read-only to the service user.

```sh
# Replace this hostname with your company's actual DNS hostname.
npm run company:deploy:prepare -- --domain chat.your-company.tld --out /tmp/ragam-company-bundle
# If Node is elsewhere on the TARGET server, also pass --node-path /absolute/path/to/node.
```

The generator validates configuration inputs and refuses to overwrite an existing output directory. It writes a systemd unit, HTTPS Caddy site, credential-free environment template and deployment note. It never connects to the named domain or publishes anything. The default executable is `/usr/bin/node`; verify `node --version` and the executable path on the target before installation. Generated bundle files are mode 0600.

## 2. Prepare the company server

As an authorized server administrator:

1. Install the reviewed checkout at `/opt/ragam`, owned by a deployment administrator (not writable by `ragam-team`). Install Node at the configured executable path and verify version >=22.5.
2. Create an unprivileged service account and configuration directory:

```sh
sudo useradd --system --home-dir /var/lib/ragam-team --shell /usr/sbin/nologin ragam-team
sudo install -d -m 0750 -o root -g ragam-team /etc/ragam-company
sudo install -m 0640 -o root -g ragam-team /tmp/ragam-company-bundle/company.env.example /etc/ragam-company/company.env
sudo install -m 0644 -o root -g root /tmp/ragam-company-bundle/ragam-company.service /etc/systemd/system/ragam-company.service
```

Review/edit `/etc/ragam-company/company.env` on the server. The unit uses `StateDirectory=ragam-team` to create `/var/lib/ragam-team` as a persistent 0700 directory. Do not put company storage under `/opt/ragam`, an ephemeral container filesystem, a personal Core directory or a public web root. No npm packages are needed for the company API.

The generated unit uses `UMask=0077`, a dedicated unprivileged account, filesystem protections, private temporary files and a 100-second graceful shutdown allowance. Keep those protections unless a reviewed platform requirement says otherwise. `RAGAM_COMPANY_RECOVER_STALE_LOCK=true` permits recovery only when the recorded PID is positively absent (`ESRCH`); live, inaccessible, invalid or ambiguous PID locks still fail closed. This is not a distributed lock or multi-instance deployment.

## 3. Optional company AI gateway

The team server works without AI. If needed, separately run a company-owned Core on loopback with a different private data directory. Configure/test its Chat provider locally and issue only `model.read` and `chat.write` developer scopes. Never expose that Core's implicit-owner listener publicly.

Write the scoped key securely to `/etc/ragam-company/ai-core.key`, owner `root:ragam-team`, mode 0640. Set `RAGAM_COMPANY_AI_KEY_FILE` in the protected environment file. Do not also set `RAGAM_COMPANY_AI_KEY`; ambiguous key sources are refused. Key files must be regular files <=1 KiB with no world permissions. Operator allowlist and token ceiling remain environment-controlled. The owner UI manages the persisted AI enable switch and daily attempt caps; those are not monetary budgets.

No provider credential, developer key or invitation belongs in a generated bundle, repository, shell-history example or deployment log. Existing personal provider credentials are never imported.

## 4. Start privately, then configure HTTPS

```sh
sudo systemd-analyze verify /etc/systemd/system/ragam-company.service
sudo systemctl daemon-reload
sudo systemctl enable --now ragam-company
curl --fail http://127.0.0.1:8795/health
```

Only the health endpoint is public. An unauthenticated request to `/v1/workspace` must return 401. `/api/auth`, `/api/providers` and other personal Core routes must not expose an owner session on this service.

Point your real DNS hostname at the VPS. Install the generated Caddy site into your existing Caddy configuration using your normal reviewed procedure; **do not replace unrelated existing sites**. Then validate before reloading:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
# Use the real company hostname, not a placeholder:
curl --fail https://chat.your-company.tld/health
```

Caddy must be able to obtain a certificate for your real domain. Allow public TCP 80/443 as required by your certificate/network policy, restrict administrative SSH, and **do not publish TCP 8795 or the AI Core port**. Preserve Authorization, Origin and browser security headers; do not enable CORS or strip Origin to bypass the company API's browser restrictions. Do not log authorization headers, JSON bodies or invitation tokens. Apply ingress connection and join-attempt controls appropriate to your company; the built-in limiter is not a distributed abuse-protection service. Reverse-proxy response-header timeout is 90 seconds, allowing idle sync and bounded AI calls.

Caddy syntax/runtime/certificate issuance must be validated on the target. Caddy is not installed in this sandbox; no live certificate or proxy smoke is claimed here. The generated systemd unit was syntax-verified locally using this sandbox's actual Node path, not installed or started by systemd.

## 5. Enrol the owner and verify from two devices

First startup writes `/var/lib/ragam-team/owner.invitation` (0600), not the token itself in logs. Retrieve it through an approved administrative channel, securely enrol the owner in **their own Ragam → Chat → Company workspace**, then remove the consumed invitation file. Invite a second person on a separate installation and verify:

- Human messages arrive via live sync without an inference call.
- A private channel is absent to an uninvited member; removing access blocks reads, search, thread history, mentions and AI access.
- DMs are visible to the original pair **and company owner**, not unrelated members; there is no E2EE.
- Only the exact approved AI prompt/document text reaches the selected company model, if AI is configured.
- Viewer roles cannot post/invoke AI; delegated channel admins cannot change owner policies or read uninvited private channels.
- Owner audit and retention previews work; never test deletion against valuable history without a backup.

Record deployment revision, Node/Caddy versions, DNS/TLS checks, service health, two-device results and backup/restore evidence using your company's change process. Passing repository fixtures are not a substitute for these target-server checks.

## 6. Offline backup and restore

The snapshot utility holds the launcher's maintenance lock, uses SQLite `VACUUM INTO` plus integrity checking, writes a mode-0600 database and SHA-256 manifest, and refuses live service locks or output overwrites. Encrypt/protect snapshots: messages and approved AI context are plaintext in SQLite. A digest detects corruption, **not malicious modification by someone who can replace both files**. Copy both snapshot and `.json` manifest to protected off-machine storage.

```sh
sudo systemctl stop ragam-company
# Run with a private, writable backup destination owned by the service account.
sudo -u ragam-team /usr/bin/node /opt/ragam/scripts/company-storage.mjs backup \
  --data-dir /var/lib/ragam-team --output /absolute/private-backups/team-YYYYMMDD.sqlite
sudo systemctl start ragam-company
```

To restore, stop the service and preserve the original directory as a rollback copy using your approved maintenance process. Restore only a trusted snapshot into a **fresh target without a database**:

```sh
sudo -u ragam-team /usr/bin/node /opt/ragam/scripts/company-storage.mjs restore \
  --data-dir /absolute/fresh-restore-directory --input /absolute/private-backups/team-YYYYMMDD.sqlite
```

Restore revokes every saved session and invitation to prevent resurrecting old credentials. It preserves messages, memberships, ACLs, policy and audit history, appending a restore event. Configure the service to use the restored data directory (including systemd writable-path protections) or install the restored directory at the original state path while stopped. Recover the owner offline with the same protected company environment and service account by running `scripts/company-server.mjs --recover-owner`, securely enrol the owner, then restart under systemd. Do not run the recovery listener concurrently with the service or paste the environment/secret values into chat. Reissue member invitations.

A local fixture exercises snapshot → fresh restore → credential invalidation → owner recovery → retained message verification. You must still rehearse recovery on the actual VPS and verify your off-machine encryption/backup procedures. Backups and copied/quoted history are not erased by the retention UI.

## Upgrade / rollback

Stop the service, take and verify a protected snapshot, install a reviewed application revision, validate configuration and start. SQLite migrations are additive, preserving legacy channels as workspace-visible. Do not run old code against a newer database and assume schema compatibility. Roll back code **and the matching stopped database snapshot** under a maintenance plan, then recover/re-enrol the owner; snapshot restoration deliberately revokes old credentials. Check logs for generic startup errors without exposing sensitive data. No CI job or script here automatically deploys to an unspecified server.
