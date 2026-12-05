# Provider Connection Center

Implementation status: Chat-only provider catalogue. Native Klyvaron Image and Video generation do not use this Center.

## Scope

Provider Settings manages the 30 retained Chat/local provider entries. It no longer offers Image/Video provider selection, ComfyUI hardware inspection, Diffusers, hosted image/video generation APIs, or per-modality media preferences.

Klyvaron Image and Video are routed directly to the first-party HSG engines in Core. Their generation does not require API credentials, third-party model runtimes, hosted generation endpoints, model downloads or provider fallback.

## Connect a Chat provider

1. Open Provider Settings and select a provider from the Chat/local catalogue.
2. Review the official API documentation or developer console. A documentation link is not a live connection test.
3. Enter the Core-reachable base URL and provider credential, if required. Never paste website passwords, cookies or consumer-session tokens.
4. Save the connection. Credentials are encrypted by the self-hosted Core vault.
5. Run the provider-specific non-inference connection test where available. Model-list discovery is not proof of authenticated inference or account entitlement.
6. Explicitly select the Chat provider and model. No silent provider/model substitution occurs.
7. For a billable verification request, provide explicit authorization. Provider pricing, retention and rate limits remain the vendor's responsibility.
8. Disconnect removes the local encrypted credential. Revoke the vendor-side key separately in its official portal.

## Authentication boundary

The catalogue and authentication manifest are derived from `services/core/src/providers/catalog.mjs`, `providers/auth-manifest.mjs`, and the retained Chat wires. OpenRouter supports its documented PKCE key-authorization flow. Google Vertex service-account and AWS structured credentials remain provider-specific. These are not generic browser OIDC sign-ins.

## Native Image and Video

The Image and Video areas do not call `/api/providers` for generation. They submit jobs to the local HSG ImageStudio and VideoStudio, which return validated PNG and MP4 artifacts. External provider credentials and provider selection are not supported for these native generation routes.

The current HSG prompt compiler is bounded and the renderers are procedural. The product must not claim unrestricted photorealistic synthesis, model-weight training or frontier text-to-video quality.

## Security

- Provider credentials remain server-side and encrypted.
- Provider endpoint trust and SSRF protections remain active for Chat.
- No vendor call occurs from a catalogue read.
- Tests use synthetic credentials and local fixtures only.
- Native HSG generation has no external egress dependency.
