// Workspace-adaptive @ mention context.
//
// The composer is generic; what makes it context-aware is the suggestion set
// supplied to it. This module maps a workspace to the categories of mentions
// that are relevant AND available there. A disconnected service, an
// uninstalled plugin, a model the workspace cannot use, or a capability that
// is not enabled is never offered — the rule that a mention must select
// something that actually exists and is authorized.

// The Klyvaron engine tiers are stable product-level facts (Lite/Pro/Max for
// both image and video). They are named here rather than imported from the
// core source so the web app stays self-contained; the runtime model list
// still comes from the API, this only drives @ mention suggestions.
const KLYVARON_TIERS = ['lite', 'pro', 'max']

const labelFor = (tier) => `Klyvaron-${tier[0].toUpperCase()}${tier.slice(1)}`

// The shared workspace/app mentions available everywhere.
const WORKSPACES = [
  { id: 'image', label: 'Image', kind: 'workspace', description: 'Image Studio' },
  { id: 'video', label: 'Video', kind: 'workspace', description: 'Video Studio' },
  { id: 'chat', label: 'Chat', kind: 'workspace', description: 'Conversation' },
]

/** The Klyvaron model tiers, with image/video variants per workspace. */
function modelMentions(workspace) {
  const imageModels = KLYVARON_TIERS.map((tier) => ({
    id: `klyvaron-${tier}-image`,
    label: labelFor(tier),
    kind: 'model',
    description: `Klyvaron ${tier} image engine`,
  }))
  const videoModels = KLYVARON_TIERS.map((tier) => ({
    id: `klyvaron-${tier}-video`,
    label: labelFor(tier),
    kind: 'model',
    description: `Klyvaron ${tier} video engine`,
  }))
  if (workspace === 'image') return imageModels
  if (workspace === 'video') return videoModels
  // Chat and documents see the full catalogue.
  return [...imageModels, ...videoModels]
}

/** Tool/capability mentions. Only those that exist are offered. */
function toolMentions(workspace, { pluginsEnabled, mcpEnabled } = {}) {
  const tools = [
    { id: 'files', label: 'Files', kind: 'tool', description: 'Uploaded documents & assets' },
    { id: 'assets', label: 'Assets', kind: 'tool', description: 'Saved scene assets' },
    { id: 'render', label: 'Render', kind: 'tool', description: 'Render the current scene' },
  ]
  if (workspace === 'video') {
    tools.push({ id: 'timeline', label: 'Timeline', kind: 'tool', description: 'Video timeline' })
  }
  if (pluginsEnabled) tools.push({ id: 'plugins', label: 'Plugins', kind: 'tool', description: 'Installed plugins' })
  if (mcpEnabled) tools.push({ id: 'mcp', label: 'MCP', kind: 'tool', description: 'MCP servers & tools' })
  return tools
}

/**
 * Build the mention context for a workspace from runtime state.
 *
 * @param {'chat'|'image'|'video'|'documents'} workspace
 * @param {object} [state]
 * @param {boolean} [state.pluginsEnabled]
 * @param {boolean} [state.mcpEnabled]
 * @param {Array}  [state.services] connected services [{id,label,connected}]
 * @param {Array}  [state.files]     available files/documents [{id,label,description}]
 * @returns {object} the context object for buildSuggestionSet
 */
export function buildMentionContext(workspace, state = {}) {
  const { pluginsEnabled = false, mcpEnabled = false, services = [], files = [] } = state

  // Workspaces: the relevant app mentions. The document workspace also
  // references the other workspaces as sources.
  const workspaces = WORKSPACES
    .filter((entry) => workspace === 'documents' || entry.id !== workspace)
    .map((entry) => ({ ...entry }))
  if (workspace === 'documents') {
    workspaces.push({ id: 'documents', label: 'Documents', kind: 'workspace', description: 'Document workspace' })
  }

  const resources = files.map((file) => ({
    id: file.id,
    label: file.label,
    kind: 'resource',
    description: file.description ?? '',
  }))

  const connected = services
    .filter((service) => service.connected)
    .map((service) => ({
      id: service.id,
      label: service.label,
      kind: 'service',
      description: service.description ?? 'Connected integration',
    }))

  return {
    workspaces,
    models: modelMentions(workspace),
    tools: toolMentions(workspace, { pluginsEnabled, mcpEnabled }),
    resources,
    services: connected,
  }
}

export { WORKSPACES, KLYVARON_TIERS }
