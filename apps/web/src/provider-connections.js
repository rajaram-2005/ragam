// Pure view logic. Provider identities, classifications, endpoints and capabilities
// always come from Core's catalogue, never a second frontend provider list.
export const readableState = (value) => String(value ?? 'not_checked').replaceAll('_', ' ')
export function filterConnections(providers, { search = '', category = '', authentication = '', status = '' } = {}) {
  const query = search.trim().toLocaleLowerCase()
  return providers.filter((provider) => {
    const auth = provider.authentication ?? {}
    return (!query || `${provider.label} ${provider.id}`.toLocaleLowerCase().includes(query))
      && (!category || auth.category === category || auth.modality === category)
      && (!authentication || auth.classification === authentication)
      && (!status || provider.health?.state === status)
  })
}
export function officialLink(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null } catch { return null }
}
