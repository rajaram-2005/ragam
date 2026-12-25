import React from 'react'
// What this build can actually reach, shown next to the connection it reaches.
//
// The distinction this component exists to make visible: a provider being *listed* is not a
// provider being *supported*. Three statuses, three sentences, no controls — because there is
// nothing here a user can switch on that would work, and a disabled control is still a promise.
//
// `ready`       a tested code path reaches it. The capability list is what the tests exercise.
// `gateway_only` an individual contract adapter is fixture-tested; no live vendor qualification is implied.

const STATUS_TEXT = {
  ready: 'wire contract-tested in this build; live vendor qualification pending',
  gateway_only: 'adapter contract-tested; live vendor verification pending',
}

export default function ProviderCatalogue({ catalog }) {
  if (!catalog || !Array.isArray(catalog.providers) || catalog.providers.length === 0) return null
  const reachable = catalog.providers.filter((provider) => provider.status !== 'pending')
  const recommendedCount = catalog.providers.filter((provider) => provider.recommended).length
  return <details className="provider-catalogue" style={{ marginTop: 20 }}>
    <summary>Provider support — {catalog.summary} · {recommendedCount} recommended</summary>
    <p className="small">“Recommended” is not a live check.</p>
    <ul className="small" aria-label="Reachable providers">
      {reachable.map((provider) => <li key={provider.id}>
        <strong>{provider.label}</strong>{provider.recommended ? <> · <span>Recommended</span></> : null} — {STATUS_TEXT[provider.status]}
        {provider.integrationType ? ` · ${provider.integrationType.replaceAll('-', ' ')}` : ''}
        {provider.adapterStatus ? ` · ${provider.adapterStatus}` : ''}
        {provider.liveVerification ? ` · live: ${provider.liveVerification}` : ''}
        {provider.capabilities.length ? ` (tested: ${provider.capabilities.map((capability) => capability.id).join(', ')})` : ''}
        {provider.docsUrl ? <> · <a href={provider.docsUrl} target="_blank" rel="noreferrer">official API docs</a></> : null}
      </li>)}
    </ul>
  </details>
}
