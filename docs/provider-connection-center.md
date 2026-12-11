# Provider Connection Center

Implementation status: **44 entries** — 30 Chat/local Chat providers, 9 Image
connectors and 5 Video connectors. Catalogue/adapter evidence is not live account
access, current pricing, or successful inference.

## Scope

Provider Settings manages encrypted connections across Chat, Image and Video.
The active Chat destination is independent of the Image and Video generation routes.
Native HSG remains the default for Image and Video; optional hosted adapters are
used only when explicitly selected in their respective Studios. There is no
silent provider/model fallback.

The retired ComfyUI local diffusion/checkpoint adapter and the unimplemented
Diffusers entry are not selectable. Old ComfyUI credentials are inert migration
data and appear only in the removal-only retired-connections section.

## Connect a provider

1. Open Provider Settings, or use a provider card in the relevant Studio to open
   that connection's settings.
2. Review the official API documentation or developer console. A documentation
   link is not a live connection test.
3. Enter the Core-reachable API base URL and appropriate provider credential.
   Ollama/llama.cpp services and exact models must be installed separately; private
   endpoints require the operator's exact trusted origin. Do not paste website
   passwords, cookies or consumer-session tokens.
4. Save the connection. Credentials are encrypted by the self-hosted Core vault;
   saving alone does not test, discover or run inference.
5. Explicitly test/discover where supported. Model-list success is not proof of
   model capability, inference, account entitlement or free quota.
6. Choose the exact returned model and intended route: Chat in its model controls,
   Image/Video in their respective Studios. Saving a media connection does not
   switch Chat to that provider.
7. Review and authorize any potentially billable verification or generation request.
   Request changes invalidate the relevant approval. Vendor pricing and retention
   remain the provider's responsibility.
8. Removing a saved connection deletes the local credential. Revoke the vendor-side
   credential separately in the vendor's official portal.

## Authentication boundary

Catalogue and authentication manifests derive from
`services/core/src/providers/catalog.mjs`, `providers/auth-manifest.mjs` and the
implemented wires. Credential/API-key, OpenRouter PKCE key authorization and
provider-specific cloud identities are separate flows, not a universal promise of
browser OIDC sign-in for every vendor. Secrets remain server-side.

## Native Image and Video

Native selection runs first-party ImageStudio/VideoStudio in Core and creates
validated PNG/MP4 artifacts without an external provider, checkpoint download or
API credential. Explicit external selection instead uses that saved generation
adapter; analysis in the Studio uses a separately approved compatible Chat model.
Analysis and generation are separate user actions.

HSG is bounded procedural rendering, not unrestricted photorealistic synthesis,
model-weight training or frontier cinematic text-to-video.

## Security and evidence

- Exact provider/model selection, trusted-origin/SSRF checks and approval rules
  apply to external transfers; no implicit fallback is used.
- Catalogue browsing never initiates a vendor request.
- Tests use synthetic credentials and local protocol fixtures unless a result is
  explicitly recorded as owner-authorized live qualification.
- Native HSG generation has no external egress dependency.
- See [current implementation report](provider-connection-report.md) and
  [retirement audit](oss-media-runtime-retirement-audit.md) for evidence boundaries.
