#!/usr/bin/env node
// Generates a Linux deployment bundle only. Never installs, connects, changes DNS or publishes.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function generateCompanyDeployment({ domain, out, nodePath = '/usr/bin/node' }) {
  if (typeof domain !== 'string' || domain.length > 253 || !/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(domain) || domain.includes('..')) throw new Error('Supply a DNS hostname only, without URL, ports, whitespace, wildcards or Caddy directives.')
  if (!isAbsolute(nodePath) || !/^\/[A-Za-z0-9_./-]+$/.test(nodePath) || nodePath.split('/').includes('..')) throw new Error('Use an absolute Node executable path without whitespace or directives.')
  if (!isAbsolute(out ?? '')) throw new Error('Use an absolute output directory.')
  if (existsSync(out)) throw new Error('Output already exists; use a new directory to avoid overwriting reviewed configuration.')
  mkdirSync(out, { recursive: true, mode: 0o700 })
  const files = {
    'ragam-company.service': `[Unit]
Description=Ragam company-owned team API
Wants=network-online.target
After=network-online.target
[Service]
Type=simple
User=ragam-team
Group=ragam-team
WorkingDirectory=/opt/ragam
EnvironmentFile=/etc/ragam-company/company.env
ExecStart=${nodePath} /opt/ragam/scripts/company-server.mjs
Restart=on-failure
RestartSec=5
TimeoutStopSec=100
KillSignal=SIGTERM
StateDirectory=ragam-team
StateDirectoryMode=0700
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
ReadWritePaths=/var/lib/ragam-team
[Install]
WantedBy=multi-user.target
`,
    'Caddyfile': `${domain.toLowerCase()} {
    request_body {
        max_size 64KB
    }
    header {
        Strict-Transport-Security "max-age=31536000"
        X-Content-Type-Options nosniff
        Referrer-Policy no-referrer
    }
    reverse_proxy 127.0.0.1:8795 {
        transport http {
            response_header_timeout 90s
        }
    }
}
`,
    'company.env.example': `# Copy to /etc/ragam-company/company.env, owned root:ragam-team, mode 0640.
# This file contains no credentials. Set real secrets only on the company server.
RAGAM_COMPANY_NAME="Company workspace"
RAGAM_COMPANY_DATA_DIR=/var/lib/ragam-team
RAGAM_COMPANY_HOST=127.0.0.1
RAGAM_COMPANY_PORT=8795
RAGAM_COMPANY_RECOVER_STALE_LOCK=true
# Optional separate company AI Core. Do not expose its implicit-owner listener.
# RAGAM_COMPANY_AI_CORE=http://127.0.0.1:8790
# RAGAM_COMPANY_AI_ALLOW_HTTP=true
# Prefer RAGAM_COMPANY_AI_KEY_FILE=/etc/ragam-company/ai-core.key (mode 0640).
# RAGAM_COMPANY_AI_ROUTES='[{"provider":"openai","model":"EXACT_SAVED_MODEL_ID"}]'
RAGAM_COMPANY_AI_DAILY_LIMIT=10
RAGAM_COMPANY_AI_MAX_TOKENS=512
`,
    'DEPLOYMENT.txt': `GENERATED CONFIGURATION ONLY — NOT A LIVE DEPLOYMENT
Target HTTPS origin: https://${domain.toLowerCase()}
Read docs/company-linux-deployment.md in the matching Ragam checkout.
Install Node >=22.5 at ${nodePath} (a currently supported patched Node 22 is recommended).
Review the service user, paths, firewall, Caddy configuration and secret permissions first.
No DNS lookup, certificate request, connection or installation was performed.
`,
  }
  for (const [name, value] of Object.entries(files)) writeFileSync(join(out, name), value, { flag: 'wx', mode: 0o600 })
  return { domain: domain.toLowerCase(), files: Object.keys(files), deployed: false }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const value = name => { const index = process.argv.indexOf(name); return index < 0 ? undefined : process.argv[index + 1] }
  try { const result = generateCompanyDeployment({ domain: value('--domain'), out: value('--out'), ...(value('--node-path') ? { nodePath: value('--node-path') } : {}) }); console.log(JSON.stringify(result)) }
  catch { console.error('Deployment bundle generation failed. Use --domain <DNS-hostname> --out <new-absolute-directory>; no deployment was performed.'); process.exitCode = 1 }
}
