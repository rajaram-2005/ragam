# Private device workspace and optional owner contact

## Current product meaning

Each user runs their own independent private Ragam workspace on their own device. “Company” does **not** mean a required central company server, employee enrollment, shared data store or VPN. Chats, files and provider credentials are not sent to the app owner by the owner-contact feature. Explicitly approved cloud inference and remote tools still have their own transfer boundaries.

The older shared-company collaboration connector remains available as an **advanced opt-in**, hidden by default. It is not required for Chat, Image, Video, Plugins, MCP or contacting the app owner. To show it: **Chat → Workspace preferences → Show optional shared-company connector (advanced) → Save workspace preferences**. Showing it does not connect, enroll or make company API requests. Actual connection still requires its separate setup and approval.

Hiding the connector unmounts its screen; it does not revoke an already saved session or delete its data. Disconnect inside that screen before hiding it if you want to remove a previous connection.

## Contact owner on Telegram

1. Obtain the app owner's **public Telegram username** (a personal username or bot username).
2. In **Chat → Workspace preferences**, enter that username, optionally prefixed by `@`.
3. Save workspace preferences. The **Contact owner on Telegram** button shows the exact username as its destination.
4. Click only when you want to open Telegram, then choose what message to send there.

Saving, previewing or loading the link sends nothing to Telegram. The link is exactly `https://t.me/<public_username>`: no message text, chat ID, account details, files, credentials, usage, referral or bot start payload is attached. The external tab uses `noopener noreferrer` and a no-referrer policy. Telegram may receive ordinary connection information and anything you choose to send there; its own privacy policies and the recipient's behavior apply. The app does not verify ownership or availability of the username.

**Never enter a Telegram bot token.** This feature needs only a public username; the contact link has no Telegram Bot API integration, background polling, automatic message forwarding or two-way in-app replies. Leave the username blank and save to remove the button. The owner-supplied default is **@ramkpraja05**, linking to `https://t.me/ramkpraja05`. This is a public contact address, not an automated enquiry bot. A bot must already exist and be operated separately to receive/respond to messages.

These preferences are stored only in that browser profile, not synced across devices or included in Core/desktop/Compose data backups. Browser storage failures are reported instead of pretending a save succeeded. Changing the username does not send anything or give the recipient access to the workspace.

### Optional public default for builds

A distributor can supply `VITE_RAGAM_OWNER_TELEGRAM_USERNAME` while building the Web UI. This is **public information embedded in the bundle**, never a token or secret. It accepts only a public username, not arbitrary URLs. Existing saved browser preferences override the build default, including explicitly saving an empty username. Rebuild the UI/packages to change the default for new browser profiles. The source/default build uses the owner-supplied public username `ramkpraja05`. An explicitly empty build variable disables that default.

## Verification boundary

- Unit tests validate usernames, reject URLs/tokens/query payloads, exercise default-private preferences, persistence/removal and storage failures.
- The real-launcher browser suite checks the default-hidden company connector, configuring/persisting/removing a synthetic public contact link, safe link attributes, no company API traffic while using contact/preferences, and no enrollment when showing advanced controls. It also reruns private Chat, native Image/Video and all-five-area mobile navigation.
- Browser egress is blocked during qualification. Tests inspect the generated link but do **not** click or send a live message. Actual Telegram delivery, bot ownership and replies remain unverified until tested by the address operator. Supplying a public username does not establish bot operation or delivery.

Run `npm run test:web` and the browser setup/commands in [workspace feature qualification](workspace-feature-qualification.md). No required hosting subscription, company host, VPN or new service dependency was added.


## Automatic enquiries

The **Help & enquiries** sidebar dialog now answers reviewed product FAQs locally and can offer this same public owner contact for unknown enquiries. It does not attach the enquiry transcript or access private workspace content. A separately configured [owner-side Telegram auto-reply service](telegram-enquiry-bot.md) is now implemented, but not started or live-qualified. See [enquiry assistant](enquiry-assistant.md).


## Public Telegram bot identity

The separately operated FAQ bot is **Ragam · @klyvaron_bot** (`https://t.me/klyvaron_bot`). Its optional button appears in Chat preferences/contact and Help & enquiries, separately from the human-owner button for @ramkpraja05. Neither link includes enquiry text, chat history, files, credentials, a start payload or other workspace data. Clicking is a deliberate external action. Hiding/removing the saved human contact does not remove the separately labelled public bot link. Actual replies require the owner bot process to be running; a configured link is not proof of availability or delivery.
