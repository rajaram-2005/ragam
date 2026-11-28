# Provider OAuth, cloud identity and authentication deployment

## Scope and invariants

The Provider Connection Center reads all 46 entries from the existing provider registry. The 45 existing adapter-backed providers retain their wire adapters and normal connection workflows. Diffusers remains visible but pending; it cannot be saved, activated or used until its adapter is implemented and qualified.

Existing API-key/structured-credential storage continues to use Ragam's AES-256-GCM vault and schema-v4 provider-account records. Multiple providers and multiple isolated accounts for one provider remain supported. Generic OAuth identity grants are held in the existing encrypted identity-grant store. They do not implicitly grant access to an inference API.

The primary authentication classes remain sourced from the authoritative provider catalogue. Additional cloud identity modes are exposed only for providers whose adapters already implement them:
- Vertex AI: Core-host Google ADC / workload identity.
- Azure OpenAI: Core-host Microsoft Entra Azure CLI credential chain.
- Amazon Bedrock: Core-host AWS IAM Identity Center profile.

The identity panel also surfaces operator-configured OAuth 2.0 / OIDC accounts, GitHub App installation probes, and Cloudflare Access status. OAuth grants and API credentials remain separate.

## Optional Compose provider-auth overlay

The default `compose.yaml` deployment remains unchanged and localhost-only. To enable the optional Core-host OAuth/cloud identity configuration, start the stack with the provider-auth overlay:

```sh
docker compose -f compose.yaml -f compose.provider-auth.yaml up -d --build
```

Set values in a protected environment file or secret-injection mechanism. Do not commit vendor client secrets, private keys, AWS session tokens, or API keys.

`compose.provider-auth.yaml` passes operator-owned OAuth, GitHub App, Cloudflare Access, trusted-web-origin and cloud-identity variables to Core. It also mounts `AETHERIS_AWS_CONFIG_DIR` (default `./.aws`) at `/var/lib/ragam-aws-home/.aws` for the AWS CLI config and SSO cache. The stock minimal Core image does not install the cloud CLIs. Build a controlled Core image containing only the CLI binaries needed by enabled modes. Keep host profile directories outside source control and restrict operator/backup access.

## Generic OAuth 2.0 / OIDC

The Center lists configured Core OAuth providers and their encrypted identity grants. It uses the existing Core-generated callback route `/api/provider-auth/{providerId}/callback`, authorization-code exchange, PKCE where configured, state and browser/session binding, and pinned OIDC validation. The Center supports identity probe, token refresh, and vendor revocation where the configured provider contract supports it. Microsoft Entra's organization-wide revoke-all-sessions flow is separate and requires explicit confirmation.

The generic OAuth callback returns to `#provider-identity-grant-saved`. OpenRouter's separate PKCE authorization returns to `#provider-authorization-saved` and saves an inference API key. The Center does not treat these as equivalent. Provider-site passwords and browser cookies are not accepted.

Register the exact Core-generated callback URI in each vendor's official developer console. Set the provider client's client ID, client secret, auth method, exact trusted authorization/token/JWKS endpoints, allowed origins and scopes in `AETHERIS_OAUTH_PROVIDERS`. Client secrets remain server-side and must never be entered into the browser UI. OIDC issuer, audience and signing-key validation remain Core responsibilities.

Cloudflare Access uses its dedicated signed-assertion flow, not generic authorization-code OAuth. GitHub App installation-token lifecycle is distinct from user OAuth; installation tokens are not returned to the browser.

## Google ADC and Microsoft Entra CLI

Google ADC and Azure CLI credentials are acquired by the Core process from its host environment. The Center can check whether the CLI source is configured without returning a bearer token. The corresponding Vertex/Azure connection form offers the cloud mode only when the operator feature flag is enabled.

For a container:
1. Build a controlled Core image with the required `gcloud` and/or `az` CLI binary.
2. Provision a least-privileged identity using the vendor's supported method on the Core host.
3. Set the corresponding feature flag in the provider-auth overlay and the exact binary path if it differs from the default.
4. Configure the Vertex project/location or Azure tenant/resource endpoint in the Center.
5. Save and run adapter-backed discovery. Inference is a separate, explicit verification action.

CLI-source proof is not model API proof. Vertex and Azure inference run only through their existing adapters.

## AWS IAM Identity Center for Bedrock

AWS CLI v2 is not installed in the stock Core image. Enable this option only in a custom Core image containing AWS CLI v2 and with the optional overlay mounted.

1. Configure a named SSO profile on the host using `aws configure sso`.
2. Authenticate it using `aws sso login --profile <profile>`.
3. Ensure the host `.aws` directory is mounted at `/var/lib/ragam-aws-home/.aws` through the overlay. The container's `node` user must be able to read the config and write the SSO cache; restrict this directory to the service operator (commonly owner-only permissions such as mode 0700 for directories and 0600 for files).
4. Set `AETHERIS_AWS_IAM_IDENTITY_CENTER_ENABLED=true` and `AETHERIS_AWS_CLI_BIN` if required.
5. In the Center's Bedrock form, select **AWS IAM Identity Center CLI profile**, enter the named SSO profile and Bedrock region, then save and test.

Core requires an actual SSO profile (session/start URL, 12-digit account ID and permission-set role). It runs fixed AWS CLI arguments without a shell, removes inherited environment credential and endpoint overrides, pins the config file to Core's home, disables the shared credentials file, and requests short-lived credentials with `aws configure export-credentials --profile <name> --format process`. It rejects non-temporary key IDs, absent session tokens and expired or implausible expiration times.

The exported credentials are used transiently in memory by the existing Bedrock SigV4 adapter. They are not returned to the browser or written into Ragam's AES-256-GCM vault. AWS CLI SSO tokens remain in the CLI-managed cache under the protected host `.aws` directory, not in application data. The AWS CLI owns its SSO cache refresh; when the SSO session itself expires, an operator runs `aws sso login --profile <name>` again.

The probe only verifies that the Core host can obtain temporary credentials. Actual Bedrock model discovery uses the Bedrock control plane; inference remains a separate, explicit and potentially billable check.

## Verification-state semantics

The Center distinguishes (1) provider credential/source configured, (2) authentication or signed endpoint probe accepted, (3) model catalogue discovered through the provider adapter—not a static curated list—and (4) explicit inference verified for the selected provider account and model.

A successful OAuth identity probe, CLI credential-source probe, static model list, or endpoint health check must never be presented as live model inference. User consent is required before a potentially billable inference request.

## Klyvaron independence

Provider authentication is independent from Klyvaron's adaptive-learning architecture. Lite/Pro/Max remain runtime processing profiles; this integration does not add separate Lite/Pro/Max weight files, training jobs or GPU dependencies.
