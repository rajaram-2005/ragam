# Personal self-host: one installation per person

Ragam runs on each person's own supported computer. It does not require a central Ragam server, Ragam account, Vercel project, Supabase database, shared developer API key or hosted subscription. Cloud vendors still charge for their services under the user's own account.

**There is no product offline mode.** The desktop and direct Core launch the same connector-enabled single-user workspace. Choose a cloud provider or optionally connect a local service running models you have downloaded. Nothing silently downloads models, switches providers or approves data transfers. The built-in deterministic Chat processor and native procedural HSG media remain separate from model inference.

## Choose an installation

- **Desktop:** Windows, macOS and Linux packaging exists. Use the correct package for the OS/architecture. Packages from CI are unsigned development artifacts unless a release explicitly records signing/notarization; passing packaging tests is not proof of a signed production release. From source: `npm run desktop:install`, then `npm run desktop`.
- **Browser on the same computer, without Docker:** install Node.js 22.12+ (22.x recommended), then use the personal launcher below. A browser alone cannot host Core or execute a local model.
- **Docker:** use the existing [Docker guide](22-self-hosted-deployment.md), including Windows launchers. It remains a single private workspace on that Docker daemon, not a separate identity for every browser visitor.

Native Android/iOS hosting, mobile installers and arbitrary hardware support are not implemented or qualified. A laptop without a GPU can run the application and bounded native processing, but large optional models may exceed its RAM/storage or need GPU hardware. Never represent an unavailable model as working.

## Cross-platform personal launcher

From the repository root on Windows PowerShell, macOS or Linux:

```sh
npm ci --prefix apps/web
npm run self-host
```

The first command installs locked Web dependencies; the second builds the UI and starts Core plus a same-origin browser server. Open the `http://127.0.0.1:PORT` URL printed by the launcher. Both listeners are always loopback-only and select available ports automatically. Do not publish them through a reverse proxy, port forward or public preview.

On subsequent starts, if the Web build has not changed:

```sh
npm run self-host:start
```

Press **Ctrl+C** to stop. Both servers and SQLite stores close; private data remains. A missing build fails before creating a workspace. A workspace lock refuses a second simultaneous launch. If the process crashes, confirm its Ragam process has stopped before removing only `.ragam-self-host.lock` from the private directory; never reset/delete databases to clear a lock.

### Private data locations

| Installation | Data location |
|---|---|
| Personal launcher, Windows | `%LOCALAPPDATA%\Ragam\self-host\connectors` (fallback: the user's `AppData\Local`) |
| Personal launcher, macOS | `~/Library/Application Support/Ragam/self-host/connectors` |
| Personal launcher, Linux | `${XDG_DATA_HOME:-~/.local/share}/Ragam/self-host/connectors` |
| Existing desktop installation | The OS-managed Ragam application-data directory, `online` subdirectory; unchanged |
| Existing Docker installation | Existing `ragam-data` named volume; unchanged |

The launcher accepts an explicit **absolute** `RAGAM_SELF_HOST_DATA_DIR` override. Set it only to a private directory you control. Existing desktop, direct-Core and Docker data are not moved, reset or deleted. Different launch methods normally have different workspace directories. Do not point multiple running methods at the same directory. Separate OS accounts have distinct launcher defaults; users sharing a Docker daemon or the same OS account do not gain automatic data isolation from each other.

Stop the instance before backing up the complete private directory/volume, including encryption keys, databases and artifacts. Encrypt backups and protect them like credentials. Restore into a private directory while the instance is stopped, retaining the original backup. The launcher does not perform an automatic migration or overwrite an existing backup.

## Cloud and downloaded local models use the same settings

Open **Provider Settings / Provider Connection Center**:

1. Choose the Chat connector and **Save connection** (or **Save changes**). Saving encrypts the credential on Core; it does not test, run inference or download models.
2. Choose **Test connection** deliberately. This contacts the configured endpoint for discovery/authentication where supported. Review provider pricing first. Curated lists are labelled and do not establish account access.
3. Choose **Use for chat**, then select an exact listed **Chat model** and press **Select Chat model**. Selection is bound to the provider/revision you reviewed. A stale tab is refused; refresh and review it instead of selecting a fallback.
4. Optional: **Verify text inference** sends the disclosed minimal prompt only after separate possibly-billable consent. A previous success for a different model never verifies this selection.

The checklist provides bounded recovery advice for expired credentials, quota, rate limiting, endpoints, timeouts and invalid responses without displaying raw provider errors. Chat transfers continue to require their own approvals.

Configure your own provider and choose an exact returned model ID. Chat, Image and Video have separate connections. Discovery and inference verification are distinct actions; remote checks/inference may cost money.

For optional downloaded local language models:

1. Install and run Ollama (or another supported local inference server) on the Core host. Download a model explicitly, for example: ollama pull qwen3:8b, if that tag is available for your Ollama version and hardware. Model names/tags are examples; Ragam never assumes that a model is installed.
2. Point Ragam's Ollama connector at that service. Ollama's OpenAI-compatible /v1 API is used for discovery and inference. Ragam reads the exact model IDs returned by the running Ollama server; select that exact ID in Chat. The model weights remain managed by Ollama and inference runs on the local host.
3. Permit only the service's **exact origin** through `AETHERIS_TRUSTED_ORIGINS` before starting Ragam. For example, for a host-local Ollama service on its usual port:

   macOS/Linux:
   ```sh
   AETHERIS_TRUSTED_ORIGINS=http://127.0.0.1:11434 npm run self-host:start
   ```

   Windows PowerShell:
   ```powershell
   $env:AETHERIS_TRUSTED_ORIGINS = 'http://127.0.0.1:11434'
   npm run self-host:start
   ```

   Enter `http://127.0.0.1:11434/v1` as the Ollama base URL. This is an example endpoint, not a promise the service is installed or reachable. Docker has a different network namespace: its `127.0.0.1` is the container, not the host laptop.
4. Test discovery and select an installed model. Ragam does not pull weights, start services or fall back to a cloud model if the chosen runtime fails. Downloading in the external runtime remains the user's deliberate action.

A downloaded local model is an optional on-device inference backend inside the online-capable Ragam application, not a separate offline product mode. A self-hosted provider can itself call external services; check its configuration. The legacy request field `localOnly: true` is still honored conservatively for older API clients, but the current UI neither exposes nor persists a Local-only switch. Omitted requests use the selected connector and still require approval.

## Security and migration

No sign-up or email is required. The OS user is the owner of the local workspace, including provider settings, pricing/drafts and optional WhatsApp contact configuration. Loopback-only access is not a sandbox against another malicious process running under your OS account; protect that account and the device.

External request consent, revision-bound provider approval, sensitive-context approval, private-address/redirect checks, key encryption, API-key scopes, workspace-write receipts and cost notices remain enforced. Removing offline mode does **not** authorize automatic messages, payments, tool execution or cloud fallback.

`AETHERIS_MODE=self_hosted` is the default direct-Core entry. An explicit old `AETHERIS_MODE=local` now fails with migration guidance rather than silently changing an old offline deployment. Remove that old setting and configure optional local runtimes through Provider Settings. Old `AETHERIS_LOCAL_RUNTIME*` variables and saved browser Local-only preferences no longer select a product mode. Existing model files and encrypted connector settings are retained.

The active Web app always opens the full personal workspace; `VITE_HOSTED_BYOK` no longer selects the old central edition. Historical serverless modules and database migrations remain in the repository without deploying, changing or deleting remote resources. `hosted` remains an internal legacy transport name for existing Compose/account tests; it does not make the personal launcher public or require hosted infrastructure.

## Evidence boundary

Automated tests exercise launcher lifecycle, per-person persistence/isolation, all three OS path conventions, Host/Origin/CSRF rejection, missing builds, private SQLite permissions, startup cleanup and an optional local-model wire using a synthetic loopback fixture. Cross-platform CI packaging must also pass. These are not live-vendor qualification, a useful trained-model release, signed installer approval or certification of every laptop/phone. See [implementation status](api/implementation-status.md) for unfinished adapters and qualification boundaries.


### Sending and recovering Chat requests

The optional provider engine requires a one-request review in the composer: verify
the recipient, endpoint, exact model and included context, then approve possible
provider charges and press Send. Changes to the draft or request options invalidate
approval. The built-in deterministic processor still uses no provider. Binary media,
search, tool schemas and sensitive transfers keep their independent approvals.

Stopping retains your draft and partial output, but cannot guarantee that the vendor
has not processed or billed the request. If a connection drops, check saved history
before resending. **Restore draft** never sends: it restores text only and keeps the
failed output visible. Reattach files if needed, review and approve a new request.
There is no automatic retry or fallback. See [feature phases](feature-phases.md).


### Image, Video and local voice

Choose an exact media model; a missing selected route is an error, not permission to
fall back to native or another provider. External approvals apply once to the current
prompt/model/options/referenced context, including storyboard shots and timelines.
Changes require a fresh approval. Image/Video job cancellation requests do not promise
that a vendor has not already processed or billed the request. Partial artifacts are
not displayed as completed output.

Completed Chat replies offer **Read aloud with a local OS voice** only when the
browser speech API exists. Choose a browser-reported local voice explicitly. Remote
voices are excluded; if no local voice exists, nothing is played. This is browser/OS
playback, not a Ragam trained voice service, recording or audio-file export. No mic,
model download, API key or provider fee is involved; speech may be audible nearby.
Browser/OS voice behavior still needs verification on each installation.
