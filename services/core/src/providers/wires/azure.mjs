// Azure OpenAI (Microsoft Foundry Models), v1 API.
//
// Verified against the official reference (2026-10-17):
//   https://learn.microsoft.com/en-us/azure/foundry/openai/api-version-lifecycle — the v1 API is
//       `https://{resource}.openai.azure.com/openai/v1/`, takes no `api-version`, and names the
//       deployment in the request body's `model` field rather than in the path.
//   https://learn.microsoft.com/en-us/rest/api/microsoft-foundry/azureopenai/models — `GET
//       {endpoint}/openai/v1/models`.
//   https://learn.microsoft.com/en-us/rest/api/microsoft-foundry/azureopenai/chat — `POST
//       {endpoint}/openai/v1/chat/completions`, with `api-key` or `Authorization: Bearer` auth.
//   https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/web-search — explicit search uses
//       `POST {endpoint}/openai/v1/responses` and the `web_search` server tool.
//
// Why this is a wire and not "OpenAI with a different base URL": the credential header is
// `api-key` for keys (or Entra Bearer for operator-enabled CLI identity), and the endpoint is `/openai/v1/...`, not `/v1/...`. An OpenAI
// base pointed at an Azure resource would send the key to a header Azure ignores and a path Azure
// does not serve, and the failure would look like a bad key. The response and stream shapes are
// OpenAI's, and the contract test pins that too.

import { failure } from '../../online/failure.mjs'
import { appendOpenAIToolDeltas, finishOpenAIToolDeltas, idsFromData, openAIMessages, openAIToolCalls, tokens } from './common.mjs'
import { chat as chatResponses } from './openai-responses.mjs'

export const wire = 'azure_openai'
export const credential = 'api_key'
export const chatInputKinds = Object.freeze(['image'])
export const chatTools = true
export const chatNativeSearch = true

export function validateConfig(config) {
  if (config.authMode !== 'entra_azure_cli') {
    if (Object.keys(config.options ?? {}).length) throw failure('invalid_provider_config', 'API-key Azure connections do not accept identity options.', 400)
    return
  }
  const tenantId = config.options?.tenantId
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId ?? '') || Object.keys(config.options).some((key) => key !== 'tenantId')) throw failure('invalid_provider_config', 'Entra inference requires the exact tenantId GUID.', 400)
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.openai\.azure\.com$/.test(config.baseUrl)) throw failure('invalid_provider_config', 'Entra inference tokens may only be sent to an exact HTTPS Azure OpenAI resource origin.', 400)
}
async function headers(config) {
  if (config.authMode !== 'entra_azure_cli') return { 'api-key': config.apiKey }
  validateConfig(config)
  if (typeof config.getAccessToken !== 'function') throw failure('entra_identity_disabled', 'Entra inference credential source is unavailable.', 409)
  const token = await config.getAccessToken()
  if (typeof token !== 'string' || !/^[A-Za-z0-9._~-]{20,16384}$/.test(token)) throw failure('entra_azure_cli_invalid_response', 'Entra returned an invalid token.', 502)
  return { authorization: `Bearer ${token}` }
}
const MAX_MODELS = 500

export async function models(transport, config) {
  const requestHeaders = await headers(config)
  const data = await transport(config, '/openai/v1/models', { headers: requestHeaders })
  const bearer = requestHeaders.authorization?.slice('Bearer '.length)
  if (bearer && JSON.stringify(data)?.includes(bearer)) throw failure('invalid_model_list', 'Azure returned unsafe model metadata.', 502)
  if (!Array.isArray(data?.data) || data.data.length > MAX_MODELS) {
    throw failure('invalid_model_list', 'Azure OpenAI must return at most 500 model records.', 502)
  }
  // This is the resource's model list, not its deployment list: Azure exposes deployment listing
  // only through the ARM management plane, with an Entra token this connection does not hold. The
  // v1 API names the *deployment* in the body's `model` field, so a listed id works when the
  // deployment carries the same name. The UI and docs/27 say that instead of implying discovery
  // found deployments.
  return idsFromData(data)
}

export async function chat(transport, config, { model, messages, maxTokens, temperature, signal, onText, maxRequestBytes, tools = [], nativeSearch = false }) {
  if (nativeSearch) return chatResponses(transport, config, { path: '/openai/v1/responses', headers: await headers(config), model, messages, maxTokens, temperature, signal, onText, maxRequestBytes, tools, nativeSearch })
  if (!model) throw failure('invalid_model', 'Choose an Azure OpenAI deployment.', 400)
  const body = {
    model,
    messages: openAIMessages(messages),
    max_tokens: maxTokens,
    stream: Boolean(onText),
    ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(tools.length ? { tools: tools.map((tool) => ({ type: 'function', function: tool })), tool_choice: 'auto' } : {}),
  }

  if (!onText) {
    const data = await transport(config, '/openai/v1/chat/completions', { headers: await headers(config), signal, body, maxRequestBytes })
    const message = data?.choices?.[0]?.message
    const text = message?.content
    const toolCalls = openAIToolCalls(message?.tool_calls ?? [])
    if (typeof text !== 'string' && !toolCalls.length) {
      throw failure('invalid_completion', 'Azure OpenAI returned no text completion. No model was substituted.', 502)
    }
    return { text: typeof text === 'string' ? text : '', model: data?.model ?? null, usage: usageOf(data?.usage), toolCalls }
  }

  let text = ''
  let reported = null
  let usage = null
  const toolDeltas = new Map()
  const onFrame = (frame) => {
    if (frame?.model) reported = frame.model
    if (frame?.usage) usage = usageOf(frame.usage) ?? usage
    const choice = frame?.choices?.[0]
    appendOpenAIToolDeltas(toolDeltas, choice?.delta?.tool_calls)
    const delta = choice?.delta?.content
    if (typeof delta === 'string') { text += delta; onText(delta) }
  }
  await transport(config, '/openai/v1/chat/completions', { headers: await headers(config), signal, body, onFrame, maxRequestBytes })
  const toolCalls = finishOpenAIToolDeltas(toolDeltas)
  if (!text && !toolCalls.length) throw failure('invalid_completion', 'Azure OpenAI returned no text or function proposal.', 502)
  return { text, model: reported, usage, toolCalls }
}

function usageOf(usage) {
  return tokens(usage?.prompt_tokens, usage?.completion_tokens)
}

export { normalizeWireError as normalizeError } from '../errors.mjs'
// Native SSE is implemented in chat(..., { onText }); no separate stream export.
export const streaming = true
// The request signal is passed through to the shared transport.
export const cancellation = true
