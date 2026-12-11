# Your Windows PC as the company host — free WireGuard software

**Prepared, not deployed.** This repository supplies an offline Windows bundle generator. It has not installed software on your PC, changed your router, generated VPN keys, opened a port or enrolled employees. Windows PowerShell 5.1 runtime, NTFS ACLs, Task Scheduler and two-device WireGuard connectivity must still be tested on Windows; Linux fixture tests validate generated files, not Windows execution.

## What runs where

- **Owner's Windows PC:** dedicated company workspace API plus WireGuard. Company messages, memberships, audit and SQLite storage belong here.
- **Each employee's PC:** their own local Ragam/Core and WireGuard. Their browser talks to their own Core; that Core connects through the VPN to your company API. Employees do not use your personal Ragam browser session.
- **AI is disabled in this Windows starter bundle.** No provider key or company AI Core is configured, and inherited company-AI environment variables are cleared. Human chat does not invoke AI. Local/private AI can be added separately after a security review; paid providers are not made free by using a VPN.

WireGuard software is free and this design requires no paid hosting, SaaS subscription or public web domain. It still uses electricity and your existing internet connection. **A reachable inbound UDP endpoint is required; there is no guarantee your ISP supplies that for free.** There is no relay, public HTTPS service or hosted account in this bundle. Your PC must stay awake/online; configure power/sleep settings consciously without weakening screen locking or disk protection.

## 1. Check the internet connection BEFORE opening anything

From your own router's administration screen, find its WAN/Internet IPv4. Privately compare it with the public IPv4 shown by a reputable IP-check service in your browser. Do not paste either address, router credentials or screenshots containing them into chat.

- A WAN address in `100.64.0.0–100.127.255.255` strongly suggests **CGNAT**.
- A WAN address in `10.0.0.0/8`, `172.16.0.0/12` or `192.168.0.0/16`, or a WAN/public mismatch, means there may be another upstream NAT. It might be your second router rather than the ISP; this is not a conclusive automatic diagnosis.
- Ask your ISP whether inbound UDP is allowed and whether they offer a public IPv4 at no extra cost. A public address alone does not prove reachability; test from a different network.

**Stop if CGNAT or upstream filtering prevents inbound connectivity.** Do not disable the firewall, use your router's DMZ mode or expose the company API to work around it. Direct WireGuard cannot magically cross CGNAT. You would need a reachable upstream router/public address, or a separately reviewed relay/overlay alternative; none is silently provisioned here. This bundle implements IPv4 only.

A changing public IP needs endpoint updates on employee devices or a separately arranged trusted dynamic-DNS name. No DNS subscription, registrar or DDNS credential is required/created by the scripts.

## 2. Prepare the owner's Windows PC

Use maintained Windows with NTFS storage, Windows Firewall enabled and default inbound blocking. Install a supported patched Node.js release, minimum **22.5**, and the official WireGuard Windows application from its publisher. Verify installer provenance using your normal trusted installation process. Use a reviewed Ragam checkout containing this change, for example `C:\Ragam`; an older checkout without these scripts will not work.

Open **Windows PowerShell 5.1** as your ordinary company-owner Windows user:

```powershell
node --version
Set-Location C:\Ragam
# Two employee DEVICES in this example; allocate a unique peer address per device.
$Bundle = Join-Path $env:LOCALAPPDATA 'RagamCompanySetup'
npm run company:windows:prepare -- --out "$Bundle" --peers 10.77.0.2,10.77.0.3 --repo-path 'C:\Ragam'
```

The output folder must be new; the generator refuses overwrites. Optional `--vpn-host 10.78.0.1` changes the private /24; peer addresses must match it. Choose a subnet that does **not** overlap your home/office networks or employees' networks. The default is owner `10.77.0.1`, employee devices `.2`, `.3`, etc. Addresses are examples, not discovered network settings.

Generated scripts use UTF-8 BOM for PowerShell 5.1. They contain no private keys. Review them before execution. If downloaded scripts are blocked, follow Windows' trusted-file unblocking/signing process or your organization's execution policy. The bundle does not disable execution policy or bypass corporate restrictions. Keep both the bundle and checkout in locations untrusted local users cannot modify; Task Scheduler runs the reviewed scripts from that path.

## 3. Create WireGuard keys ON EACH device

In the owner's WireGuard app choose **Add empty tunnel**, name it exactly **RagamCompany**, and let that app generate the owner's keypair. Keep its **private key only on the owner's PC**. Share only its public key with employees through an approved channel.

Use `RagamCompany.conf.example` as the structure for that tunnel, preserving the locally generated private key. Replace each employee public-key placeholder with that particular device's public key. Remove unused peer sections. Do not import unresolved templates; placeholder text is intentionally not a valid key.

Each employee separately generates their own tunnel/keypair on their own PC and uses their numbered `employee-N.conf.example` structure:

- Their own locally generated private key; never send it to the owner or chat.
- The owner's **public** key.
- Owner's reachable public IP or trusted DNS name as `Endpoint`, UDP port `51820`.
- Their assigned private VPN address (`.2/32`, `.3/32`, etc.).

On the owner, each peer has exactly that device's VPN address `/32` in `AllowedIPs`. On employees, `AllowedIPs` is only the owner's VPN address `/32`, not `0.0.0.0/0`. This does not route their internet traffic or other employees' traffic through the owner. Do not enable Internet Connection Sharing, Routing and Remote Access or IP forwarding: your PC is a company-chat host, **not a gateway into your LAN**. The startup script refuses an enabled IPv4 forwarding setting on the tunnel.

The same employee on two devices needs two distinct WireGuard keys/addresses. VPN authorization and Ragam membership are separate: possession of a VPN key is not a company invitation. Removing an employee requires both Ragam revocation **and** removal of their WireGuard peer(s).

Completed tunnel files contain private keys. Keep them in WireGuard's protected storage, not the source checkout, cloud-shared folders, screenshots or messages. Generated `.example` templates are not completed tunnel files.

## 4. Router and firewall — one VPN endpoint, not a public API

Reserve a stable **LAN address** for the owner's PC on the router, then forward only **UDP 51820** to that LAN address. This is different from the PC's `10.77.0.1` VPN address. Use your router's reviewed procedure; do not enable UPnP/DMZ or forward broad port ranges.

**Never forward TCP 8795, the personal Core port or an AI gateway port.** No public HTTPS endpoint is required for this VPN-only design. Inspect WireGuard's installed firewall rules and ensure its encrypted UDP listener is allowed; if your managed firewall needs an explicit UDP rule, ask its administrator to scope that to the WireGuard program/port. The generated chat-firewall script does not open UDP or change your router automatically.

Activate the owner's `RagamCompany` tunnel. Open an elevated Windows PowerShell 5.1 window as the **same account** used above, review the script, then run:

```powershell
& "$env:LOCALAPPDATA\RagamCompanySetup\Enable-Firewall.ps1"
```

This adds one inbound rule for **TCP 8795 + exact owner VPN IP + exact employee VPN IPs + WireGuard interface + resolved Node executable**. It refuses to replace an existing named rule. It requires active Windows Firewall profiles with effective default inbound blocking. It does not remove or override other firewall rules.

**Important:** audit pre-existing broad Node/TCP 8795, file sharing, RDP and other inbound allow rules. Do not grant Node blanket Private/Public-network access if Windows prompts. This new narrow rule cannot restrict an older broader allow rule or protect unrelated services with their own broad rules. Only the company API is intended to be reachable by VPN peers; verify that policy explicitly. Don't expose your personal Core or AI Core. If Node's executable path changes during upgrades, review/update the firewall rule.

## 5. Start the company workspace, enrol owner and employees

Return to your **ordinary, non-elevated** PowerShell window:

```powershell
& "$env:LOCALAPPDATA\RagamCompanySetup\Start-Company.ps1"
```

The script requires the named VPN interface/IP to be active; it never falls back to `0.0.0.0`, your LAN interface or your public IP. Storage is `%LOCALAPPDATA%\RagamCompany\Data`, separate from personal Ragam storage. It applies protected directory ACLs for the current user and SYSTEM and refuses junction/symlink directory roots. Use a fresh dedicated folder; imported data/files with explicit permissive ACLs still require an administrator's ACL review. Local administrators can take ownership; this is not protection from a compromised Windows account or PC. Protect the whole disk and backups appropriately.

First startup creates `owner.invitation` in that private data directory. Open it locally and use the token in **your local Ragam → Chat → Company workspace**:

- Company server: `http://10.77.0.1:8795` (or your configured VPN host).
- Expand **Private-network development** and explicitly allow HTTP **only because this traffic is inside the protected WireGuard tunnel**. The UI retains that generic label; no automatic HTTP approval is added.
- Confirm the company-sharing notice and redeem the one-use invitation. Delete the consumed invitation file afterward.

Employees activate their VPN tunnel, open their **own local Ragam**, enter the same company VPN origin, acknowledge protected-network HTTP, and redeem the individual invitations you issue. Share invitations securely, never in a URL or public screenshot. Their personal chats/files/keys are not automatically uploaded. Company owners can access company DMs; this is not E2EE.

The Windows starter intentionally clears all inherited `RAGAM_COMPANY_*` configuration before launching, including AI credentials. It does not start or publish your personal Core. Do not modify it to point at a personal implicit-owner Core. A paid AI provider is optional and is not configured by this free setup.

## 6. Two-network acceptance check

Use an employee PC on a genuinely different network (e.g. a phone hotspot), not only the owner's Wi-Fi:

1. Activate both tunnels and confirm a recent WireGuard handshake.
2. On the employee PC, run `Test-NetConnection 10.77.0.1 -Port 8795`. If it fails, check endpoint, UDP forwarding/CGNAT, tunnel keys and narrow firewall rules; do not broaden the listener.
3. `Invoke-RestMethod http://10.77.0.1:8795/health` must return `ragam-company-team`. An unauthenticated `/v1/workspace` request must fail with 401. `/api/auth` must not expose a personal owner session. Browser calls to the company API are intentionally rejected; connect via the employee's local Ragam Core instead.
4. Enrol two independent installations; exchange human messages and confirm live updates. Verify private-channel exclusion, viewer read-only behavior and owner revocation. Company AI remains unavailable without an explicitly configured gateway.
5. Verify `8795` is **not publicly reachable**, no personal Core/AI Core is reachable through the VPN, and a device without a VPN key cannot reach the API. Turning off the employee VPN should break the company connection, not personal Ragam.

Record Windows/Node/WireGuard versions, router/firewall review and two-device results. Repository tests do not establish this network evidence. Keep the owner PC patched and monitor storage; this is a bounded single-host small-team service, not high availability.

## 7. Optional start at user logon

After a successful manual test, stop the foreground server with **Ctrl+C**, then optionally run as your ordinary account:

```powershell
& "$env:LOCALAPPDATA\RagamCompanySetup\Register-AtLogon.ps1"
```

This registers `Ragam Company Workspace` for the current user's logon, with limited privileges, no saved password, no parallel instances and three failure retries. It is **not a boot service** and does not start the VPN; configure/activate the WireGuard tunnel first. Signing out shuts down availability; locking the screen is different from signing out. A delayed VPN may require manually starting the task again. It does not disable sleep or BitLocker.

Review it in Task Scheduler. Do not run the foreground launcher and the scheduled task concurrently. To remove this optional task, stop it through Task Scheduler, verify the company Node process exited, then run `Unregister-ScheduledTask -TaskName 'Ragam Company Workspace'` and confirm. Forced task termination may leave a lock; automatic startup recovers only a positively dead PID, never a live/ambiguous process.

## 8. Backup, recovery and removal

Before backup, stop the foreground server gracefully with Ctrl+C and stop/disable the optional logon task. Verify no company server process remains. A remaining `.ragam-company.lock` is not permission to delete it blindly: confirm the recorded PID is absent before resolving a stale lock. Never remove a live process lock.

Use a protected backup directory outside the checkout, with NTFS ACLs restricted to your user/SYSTEM and company-managed encryption; Unix mode 0600 alone is not a Windows ACL guarantee. With the matching reviewed checkout:

```powershell
node C:\Ragam\scripts\company-storage.mjs backup --data-dir "$env:LOCALAPPDATA\RagamCompany\Data" --output 'D:\PrivateCompanyBackups\team-YYYYMMDD.sqlite'
```

The example destination must exist on your PC and be privately protected first. Store **both** snapshot and adjacent `.json` manifest off-machine securely. SHA-256 detects corruption, not an attacker replacing both files. Test recovery before relying on backups.

Restore follows the [offline storage procedure](company-linux-deployment.md#6-offline-backup-and-restore), but use Windows absolute paths and NTFS ACLs instead of Linux commands. Restore into a fresh protected directory while the server/task is stopped. Preserve the old directory for rollback, place the restored data at the launcher's fixed `%LOCALAPPDATA%\RagamCompany\Data` location, review inherited/explicit ACLs, then run `Start-Company.ps1 -RecoverOwner`. That revokes old credentials and writes a fresh one-use owner invitation; enrol the owner securely and reissue member invitations. Never run recovery concurrently with the ordinary server.

To withdraw remote access: revoke Ragam memberships, remove affected WireGuard peers, disable the scheduled task, stop the company process/tunnel, remove the router's UDP forwarding rule, and remove only the named chat rule with elevated `Remove-NetFirewallRule -Name 'RagamCompany-VPN-8795'`. Company history remains on disk; retain/delete it under your company's policy. This repository does not remotely erase employee copies or backups.
