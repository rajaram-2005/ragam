import { PROVIDERS, describeProvider } from '../providers/catalog.mjs'
import { IMPLEMENTED, wireFor } from '../providers/wires/index.mjs'

// Inventory of evidence boundaries, NOT fabricated live account/model results.
export function providerQualificationMatrix() {
  return PROVIDERS.map((provider) => {
    const implemented = IMPLEMENTED.includes(provider.wire)
    const modality = implemented ? wireFor(provider.wire).modality ?? 'chat' : null
    const cohort = modality !== 'chat' ? 'universal-media-http'
      : ['anthropic', 'gemini', 'cohere', 'azure-openai', 'vertex', 'bedrock'].includes(provider.id) ? 'universal-specialized-http' : 'universal-providers-http'
    return {
      id: provider.id, category: provider.category,
      modalities: describeProvider(provider.id).capabilities,
      adapter: implemented ? 'IMPLEMENTED' : 'PENDING',
      fixture: implemented ? 'CONTRACT_COVERED' : 'NOT_TESTED',
      fixtureEvidence: implemented ? [`services/core/test/${cohort}.test.mjs`] : [],
      credentialReadiness: 'ACCOUNT_DEPENDENT',
      liveAuthentication: 'NOT_TESTED', liveInference: 'NOT_TESTED',
      billing: 'OWNER_AUTHORIZATION_REQUIRED', hardware: 'NOT_TESTED',
    }
  })
}
