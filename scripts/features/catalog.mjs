// Active feature traceability. Archived experiments are not runtime promises.
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const INVENTORY = 'discussed-features.md'
export const REVIEWED_FEATURE_COUNT = 70
export const GUIDE = 'docs/workspace-feature-qualification.md'
const group = (ids, sources, tests, suites, specification) => ({ ids, sources, tests, suites, specification })
export const GROUPS = [
  group([1, 2], ['scripts/self-host.mjs', 'apps/web/src/areas.js', 'apps/web/src/components/WorkspaceOptions.jsx', 'apps/web/src/workspace-options.js'], ['services/core/test/local-single-user.test.mjs', 'apps/web/test/structure.test.mjs', 'apps/web/test/workspace-options.test.mjs'], ['core', 'web', 'desktop', 'browser', 'personal-http'], 'README.md'),
  group([3, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59], ['services/core/src/team/workspace.mjs', 'services/core/src/team/connector.mjs', 'apps/web/src/components/TeamChat.jsx'], ['services/core/test/company-team.test.mjs', 'apps/web/test/company-team.test.mjs'], ['core', 'web'], 'docs/company-workspace.md'),
  group([4, 5, 6, 60, 61], ['scripts/company-windows.mjs'], ['services/core/test/company-team.test.mjs'], ['core'], 'docs/company-windows-deployment.md'),
  group([7, 8, 9], ['apps/web/src/components/ProviderConnectionCenter.jsx', 'services/core/src/online/provider-verification.mjs'], ['apps/web/test/provider-connections.test.mjs', 'services/core/test/local-runtime.test.mjs'], ['core', 'web', 'personal-http', 'browser'], 'docs/provider-connection-center.md'),
  group([10, 11, 12, 13, 14, 15, 16], ['apps/web/src/areas/ChatArea.jsx', 'apps/web/src/chat-organization.js', 'apps/web/src/chat-transcript.js'], ['apps/web/test/chat-workflow.test.mjs', 'apps/web/test/chat-organization.test.mjs', 'apps/web/test/chat-transcript.test.mjs'], ['core', 'web', 'personal-http', 'account-isolation-http', 'browser'], 'docs/29-assistant-platform-parity.md'),
  group([17, 18], ['apps/web/src/chat-files.js', 'services/core/src/online/chat-content.mjs'], ['apps/web/test/chat-files.test.mjs', 'services/core/test/online.test.mjs'], ['core', 'web', 'browser'], 'docs/29-assistant-platform-parity.md'),
  group([19], ['services/core/src/online/context-routes.mjs'], ['services/core/test/online-klyvaron.test.mjs', 'apps/web/test/phased-workflows.test.mjs'], ['core', 'web', 'personal-http'], 'docs/33-model-independent-klyvaron.md'),
  group([20, 21], ['services/core/src/online/gateway.mjs', 'apps/web/src/areas/ChatArea.jsx'], ['services/core/test/online.test.mjs', 'apps/web/test/chat-workflow.test.mjs'], ['core', 'web', 'personal-http'], 'docs/29-assistant-platform-parity.md'),
  group([22, 23], ['apps/web/src/areas/ChatArea.jsx', 'services/core/src/online/native-klyvaron.mjs'], ['apps/web/test/voice-capture.test.mjs', 'apps/web/test/phased-workflows.test.mjs'], ['core', 'web', 'fabric'], 'docs/29-assistant-platform-parity.md'),
  group([24], ['services/core/src/klyvaron/processor.mjs'], ['services/core/test/klyvaron-processor.test.mjs', 'services/core/test/online-klyvaron.test.mjs'], ['core', 'personal-http', 'browser'], 'docs/33-model-independent-klyvaron.md'),
  group([25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35], ['services/core/src/klyvaron/hsg/image-engine.mjs', 'services/core/src/klyvaron/hsg/video-engine.mjs', 'apps/web/src/areas/ImageArea.jsx', 'apps/web/src/areas/VideoArea.jsx'], ['services/core/test/hsg-studio.test.mjs', 'services/core/test/online-klyvaron-hsg.test.mjs', 'apps/web/test/studio-workflows.test.mjs'], ['core', 'web', 'personal-http', 'browser'], 'docs/creative-studios.md'),
  group([36, 37, 38, 39, 40], ['services/core/src/online/remote-servers.mjs', 'apps/web/src/areas/PluginsArea.jsx', 'apps/web/src/areas/McpArea.jsx'], ['services/core/test/online-remote-servers.test.mjs', 'services/core/test/online-mcp.test.mjs'], ['core', 'web', 'personal-http', 'browser'], 'docs/28-user-managed-servers.md'),
  group([62], ['scripts/company-deploy.mjs'], ['services/core/test/company-team.test.mjs'], ['core'], 'docs/company-linux-deployment.md'),
  group([63], ['scripts/company-storage.mjs'], ['services/core/test/company-team.test.mjs'], ['core'], 'docs/company-workspace.md'),
  group([64, 65], ['apps/desktop/local-server.mjs', 'scripts/Start-Ragam.cmd', 'scripts/Backup-Ragam.ps1', 'scripts/Restore-Ragam.ps1'], ['apps/desktop/test/local-server.test.mjs'], ['desktop', 'browser'], 'docs/personal-self-host.md'),
  group([66], ['services/core/src/online/billing.mjs', 'services/core/src/online/payment-contact.mjs'], ['services/core/test/online.test.mjs', 'apps/web/test/phased-workflows.test.mjs'], ['core', 'web', 'personal-http'], 'docs/feature-phases.md'),
  group([67, 68], ['services/fabric/fabric/server.py', '.github/workflows/open-source-security.yml'], ['services/fabric/tests/test_server.py', 'scripts/release/open-source-security.test.mjs'], ['core', 'fabric', 'security'], 'SECURITY.md'),
  group([69], ['apps/web/src/enquiry-faq.js', 'apps/web/src/components/EnquiryAssistant.jsx', 'apps/web/src/components/Shell.jsx'], ['apps/web/test/enquiry-faq.test.mjs'], ['web', 'browser'], 'docs/enquiry-assistant.md'),
  group([70], ['apps/web/src/support-identity.js', 'scripts/telegram/bot.mjs', 'scripts/telegram/client.mjs', 'scripts/telegram/replies.mjs', 'scripts/telegram/state.mjs'], ['scripts/telegram/bot.test.mjs'], ['telegram', 'web'], 'docs/telegram-enquiry-bot.md'),
]

const prerequisites = new Map()
const needs = (ids, reason) => ids.forEach(id => prerequisites.set(id, [...(prerequisites.get(id) ?? []), reason]))
needs([4, 5, 6, 60, 61, 62, 63, 64, 65], 'Owner qualification on the actual target OS/network; build/fixture tests are not installation, VPN, signing or disaster-recovery proof.')
needs([7, 8, 9, 10, 11, 16, 18, 20, 28, 29, 30, 31, 37, 38, 39, 40, 55, 56], 'An explicitly configured compatible provider/model or remote tool, separate transfer/cost consent and a real authorized round-trip. Synthetic tests do not establish vendor access.')
needs([3, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59], 'A separately configured company host and enrolled test devices. Personal and company stores/credentials must remain separate.')
needs([22], 'A locally installed OS speech voice and a real playback/Stop test; no remote voice fallback.')
needs([23], 'Implementation gap: the active model-independent product retires trained-artifact worker routes; historical ASR/TTS fixtures do not enable a usable speech runtime.')
needs([57], 'Implementation gap beyond attempt/token controls: a guaranteed monetary spending cap is not implemented or guaranteed by providers.')
needs([66], 'Drafts and the explicitly configured WhatsApp contact link work within their bounded contract; payment collection and enforceable billing are not implemented.')
needs([68], 'Fresh independent OSS/security and platform CI on the exact commit; local contract checks are not a penetration-test or production certificate.')
needs([70], 'An owner-operated bot registered separately with Telegram, a rotated token configured privately, verified public bot username and an authorized real message/reply test. No live service is established by fixtures.')

export function parseInventory(markdown) {
  const entries = [...markdown.matchAll(/^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/gm)]
    .map(([, id, name, boundary]) => ({ id: Number(id), name: name.trim(), boundary: boundary.trim() }))
  const ids = entries.map(entry => entry.id)
  if (entries.length !== REVIEWED_FEATURE_COUNT || new Set(ids).size !== REVIEWED_FEATURE_COUNT || ids.some((id, i) => id !== i + 1)) {
    throw new Error(`Review feature coverage: the active inventory must contain each ID 1–${REVIEWED_FEATURE_COUNT} exactly once, in order.`)
  }
  return entries
}

export function loadCatalog(root = ROOT) {
  const entries = parseInventory(readFileSync(resolve(root, INVENTORY), 'utf8'))
  return entries.map(entry => {
    const matches = GROUPS.filter(group => group.ids.includes(entry.id))
    if (matches.length !== 1) throw new Error(`Feature ${entry.id} must have exactly one reviewed traceability group.`)
    const { ids: _, ...coverage } = matches[0]
    for (const path of [...coverage.sources, ...coverage.tests, coverage.specification]) {
      if (!statSync(resolve(root, path)).isFile()) throw new Error(`Feature ${entry.id} has a missing source/specification/test: ${path}`)
    }
    return { ...entry, ...coverage, prerequisites: prerequisites.get(entry.id) ?? [] }
  })
}

export function qualifyFeatures(catalog, executions) {
  const bySuite = new Map(executions.map(execution => [execution.id, execution]))
  return catalog.map(feature => {
    const suites = feature.suites.map(id => ({ id, status: bySuite.get(id)?.status ?? 'NOT TESTED' }))
    const regressionStatus = suites.some(suite => suite.status === 'FAIL') ? 'FAIL'
      : suites.every(suite => suite.status === 'PASS') ? 'PASS' : 'NOT TESTED'
    return {
      ...feature, suites, regressionStatus,
      operationalStatus: regressionStatus !== 'PASS' ? regressionStatus
        : feature.prerequisites.some(reason => reason.startsWith('Implementation gap')) ? 'IMPLEMENTATION GAP'
          : feature.prerequisites.length ? 'OWNER QUALIFICATION REQUIRED' : 'AUTOMATED CONTRACT VERIFIED',
    }
  })
}

export function renderGuide(catalog) {
  return `# Workspace feature qualification\n\n` +
    `This is the executable traceability map for all **${catalog.length}** features in [the active inventory](../${INVENTORY}). Generated by \`npm run features:catalog\`; checked by \`npm run features:check\`.\n\n` +
    `## Scope and truthfulness\n\n` +
    `Use README, Founder Edition scope and current implementation guides for active contracts. Archived model cards, superseded offline/account modes and vNext proposals are historical/planned—not a promise that absent trained weights, neural image/video, payments, OCR or OS/VPN deployment are implemented. Keeping a file in GitHub does not activate it. Each user’s device is the private workspace. Owner contact is an optional public Telegram link, with no automatic workspace transfer or two-way messaging. The older shared-company connector is hidden by default behind an advanced opt-in; its qualification requirements apply only if used. See [private workspace/contact](private-device-contact.md). Optional company capabilities remain covered without becoming personal-install prerequisites.\n\n` +
    `A source link or passing suite is **not** proof that every subfeature works on your machine. The map links relevant regression suites; HTTP/browser checks exercise representative complete workflows. Reports keep suite results separate from operational requirements and implementation gaps. No missing credential/model/device becomes PASS. No live vendor call, paid request, model download or deployment is performed by these commands.\n\n` +
    `## Run the checks\n\n` +
    `1. Install Node 22, Web/Desktop dependencies and the locked Python test prerequisites using the setup guide.\n` +
    `2. \`npm ci --prefix scripts/features/browser\`. Install Chrome separately (or set \`RAGAM_CHROMIUM_EXECUTABLE\` to an installed compatible Chromium executable). The npm package does not download a browser.\n` +
    `3. \`npm run features:verify\` builds the real Web UI and executes Core, Web, Fabric, Desktop, security fixtures, isolated owner-side Telegram contracts, both HTTP profiles, and a real browser against the production personal launcher. Set \`AETHERIS_PYTHON\` to your isolated Python interpreter if needed. Private JSON/log evidence is written to a new OS temporary directory, not Git.\n` +
    `4. \`npm run features:verify -- --require-operational\` additionally refuses overall success while any feature has missing owner evidence or an implementation gap. Successful automated checks never erase those requirements.\n\n` +
    `Targeted diagnostic runs: \`node scripts/features/verify.mjs --suite personal-http\` or \`--suite browser\`. Unexecuted suites remain NOT TESTED; partial runs cannot qualify the whole inventory. Use \`--out /absolute/private/directory\` to retain evidence elsewhere. Do not point it at existing personal workspace data.\n\n` +
    `The default HTTP profile is the real account-free product. \`--profile account-isolation\` on the release E2E script is a separate internal security fixture, not an account-hosted edition. Browser checks use the actual built files, launcher and API—no fulfilled/mocked API responses and no disabled web security or CSP. They deny browser egress and exercise all five areas, deterministic Chat, local text attachments, optional owner-contact configuration/persistence/removal without company API traffic, advanced-company opt-in without enrollment, reviewed enquiry answers/fallback/clearing without API mutations or storage writes plus mobile help access, native Image/Video, Plugins/MCP discovery screens and mobile navigation. Local Plugins/MCP invocation is covered by the separate HTTP suite. This does not establish neural quality or every UI permutation.\n\n` +
    `## Feature-to-evidence map\n\n| ID | Feature | Specification | Relevant tests | Operational prerequisites / gaps |\n|---:|---|---|---|---|\n` +
    catalog.map(feature => `| ${feature.id} | ${feature.name} | [spec](../${feature.specification}) | ${feature.tests.map(path => `[${path.split('/').at(-1)}](../${path})`).join(', ')} | ${feature.prerequisites.join(' ') || 'Run its automated contracts; field/provider/quality claims beyond the documented bounds are not implied.'} |`).join('\n') + '\n'
}
