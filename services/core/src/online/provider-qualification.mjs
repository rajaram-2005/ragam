import { PROVIDERS, describeProvider } from '../providers/catalog.mjs'
import { IMPLEMENTED } from '../providers/wires/index.mjs'

// This is an inventory of evidence boundaries, NOT fabricated live results.
export function providerQualificationMatrix() {
  return PROVIDERS.map((provider) => ({
    id: provider.id, category: provider.category,
    modalities: describeProvider(provider.id).capabilities,
    adapter: IMPLEMENTED.includes(provider.wire) ? 'IMPLEMENTED' : 'PENDING',
    fixture: IMPLEMENTED.includes(provider.wire) ? 'CONTRACT_COVERED' : 'NOT_TESTED',
    fixtureEvidence: IMPLEMENTED.includes(provider.wire) ? ['services/core/test/online-wires.test.mjs', 'services/core/test/online-world-providers.test.mjs', 'services/core/test/provider-adapters.test.mjs', 'services/core/test/provider-adapters-integration.test.mjs'] : [],
    credentialReadiness: 'ACCOUNT_DEPENDENT',
    liveAuthentication: 'NOT_TESTED', liveInference: 'NOT_TESTED',
    billing: 'OWNER_AUTHORIZATION_REQUIRED', hardware: 'NOT_TESTED',
  }))
}
