# Provider landscape and cost boundary

RAGAM's built-in provider catalogue contains **30 Chat/local entries**: 8 ready, 22 gateway_only, and 0 pending. ready and gateway_only describe implemented Chat API contracts and fixture coverage; neither means that a vendor was contacted, the user has account access, or an account is free.

The **Recommended** label in Provider Settings is a curated set of **30 Chat/local entries**. It is a navigation aid, not a live verification, quality/reliability ranking, capability guarantee, or price endorsement. All 30 catalogue entries remain available according to their Chat adapter status.

### Recommended shortlist

The curated set includes four selected self-hosted runtimes for Chat.

- **Direct model and cloud APIs:** OpenAI, Anthropic Claude, Google Gemini, Azure OpenAI, Google Vertex AI, Amazon Bedrock, and Cohere.
- **Chat API platforms and routers:** OpenRouter, Hugging Face Inference Providers, Baidu Qianfan, Alibaba Cloud Model Studio, Mistral AI, DeepSeek, Cerebras, DeepInfra, MiniMax, SiliconFlow, Moonshot AI (Kimi), Sarvam AI, Groq, Together AI, Fireworks AI, xAI, Perplexity Router, Novita AI, and SambaNova.
- **Self-hosted runtimes for Chat:** Ollama, llama.cpp, vLLM, and LocalAI.

## Provider entries

### Direct Chat and cloud-runtime adapters (ready)

Ollama, llama.cpp, Anthropic Claude, Google Gemini, Cohere, Azure OpenAI, Google Vertex AI, and Amazon Bedrock.

### Chat APIs routed through the tested gateway (gateway_only)

OpenAI, Baidu Qianfan, Alibaba Cloud Model Studio, OpenRouter, Mistral AI, DeepSeek, Cerebras, DeepInfra, MiniMax, SiliconFlow, Moonshot AI (Kimi), Sarvam AI, Groq, Together AI, Fireworks AI, xAI, Perplexity Router, Novita AI, SambaNova, Hugging Face Inference Providers, vLLM, and LocalAI.

## Image and Video are native products, not provider catalogue entries

Klyvaron Image and Klyvaron Video use the first-party procedural HSG engines in Core. They do not connect to ComfyUI, Diffusers, OpenAI Images, Gemini Images, Stability, Recraft, Ideogram, FLUX, fal.ai, Replicate, Firefly, Veo, Runway or Luma. Those generation adapters and provider registrations have been removed from the active code path and catalogue.

HSG currently builds bounded procedural scenes and animated clips. It is not unrestricted photorealistic generation. The six engine IDs are Lite/Pro/Max Image and Lite/Pro/Max Video; tier-specific benchmarks are recorded separately.

## Free-use limitation

RAGAM does not charge for the open-source application, but it cannot make a remote Chat API free. Vendor pricing, free credits, rate limits and eligibility change and may depend on model, region, account and date. Confirm the provider's current terms before sending a billable Chat request.

The catalogue is not an exhaustive inventory of every provider worldwide. New Chat adapters require a public documented API, a provider-specific wire implementation, mocked contract tests, safe endpoint/credential handling, and an explicit capability statement. No API keys are committed or requested by this document; tests use local fixtures and make no vendor calls.
