// One fail-closed scope boundary for native routes and both versioned namespaces.
// Interactive owner operations are deliberately not granted by any bearer scope.
export function apiKeyScopesFor(method, path) {
  const read = method === 'GET' || method === 'HEAD'
  if (['/api/ready', '/api/config', '/api/v1/status', '/api/v1/ready'].includes(path)) return null
  if (/^\/api\/(?:aetheris\/)?v1\/(usage|providers|api-keys|capabilities)(?:\/|$)/.test(path)) return null // dispatcher authorizes these
  if (/^\/api\/(auth|api-keys|provider-auth)(?:\/|$)/.test(path)) return []
  if (/^\/api\/providers(?:\/|$)/.test(path)) return read ? ['provider.read', 'model.read'] : []
  if (/^\/api\/models(?:\/|$)/.test(path)) return read ? ['model.read'] : []
  if (/^\/api\/usage(?:\/|$)/.test(path)) return ['usage.read']
  if (/^\/api\/chat(?:\/|$)/.test(path)) return ['chat.write']
  if (/^\/api\/image(?:\/|$)/.test(path)) return ['image.write']
  if (/^\/api\/video(?:\/|$)/.test(path)) return ['video.write']
  if (/^\/api\/voice(?:\/|$)/.test(path)) return ['audio.write']
  if (/^\/api\/media(?:\/|$)/.test(path)) return ['media.read']
  if (/^\/api\/knowledge(?:\/|$)/.test(path)) return read || path === '/api/knowledge/search' ? ['knowledge.read'] : ['knowledge.write']
  if (/^\/api\/memory(?:\/|$)/.test(path)) return read ? ['memory.read'] : ['memory.write']
  if (/^\/api\/(sessions|conversations)(?:\/|$)/.test(path)) return ['chat.write']
  if (/^\/api\/files(?:\/|$)/.test(path)) return read ? ['file.read'] : ['file.write']
  if (/^\/api\/plugins(?:\/|$)/.test(path)) return read ? ['plugin.read'] : []
  if (/^\/api\/mcp(?:\/|$)/.test(path)) {
    if (read) return ['mcp.read']
    if (['/api/mcp/preflight', '/api/mcp/call'].includes(path)) return ['mcp.execute']
    return []
  }
  if (/^\/api\/tools(?:\/|$)/.test(path)) return read ? ['tool.discover'] : ['tool.execute']
  if (/^\/api\/(orchestration|automation)(?:\/|$)/.test(path)) return read ? ['workflow.read'] : ['workflow.write']
  if (/^\/api\/klyvaron(?:\/|$)/.test(path)) return read ? ['model.read'] : ['chat.write']
  return []
}
