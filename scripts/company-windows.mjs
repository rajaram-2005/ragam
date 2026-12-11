#!/usr/bin/env node
// Offline Windows/WireGuard bundle. No keys, installs, firewall changes or network calls.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function generateWindowsCompany({ out, vpnHost = '10.77.0.1', peers, repoPath = 'C:\\Ragam' }) {
  const parts = vpnHost.split('.').map(Number)
  if (!/^\d+\.\d+\.\d+\.1$/.test(vpnHost) || parts.some((n, i) => n > 255 || String(n) !== vpnHost.split('.')[i]) || !(parts[0] === 10 || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31 || parts[0] === 192 && parts[1] === 168)) throw new Error('Choose a private IPv4 /24 host ending in .1.')
  const prefix = vpnHost.slice(0, vpnHost.lastIndexOf('.') + 1)
  if (!Array.isArray(peers) || peers.length < 1 || peers.length > 50 || new Set(peers).size !== peers.length || peers.some(ip => typeof ip !== 'string' || !ip.startsWith(prefix) || !/^(?:[2-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-4])$/.test(ip.slice(prefix.length)))) throw new Error('Supply 1–50 distinct peer IPv4 addresses in the same /24, ending in .2–.254.')
  if (typeof repoPath !== 'string' || !/^[A-Za-z]:\\/.test(repoPath) || /["<>|?*\r\n\x00-\x1f]/.test(repoPath.slice(3)) || repoPath.slice(3).includes(':') || repoPath.split('\\').includes('..') || repoPath.endsWith('\\')) throw new Error('Use a local absolute Windows checkout path, e.g. C:\\Ragam, without traversal or a trailing slash.')
  if (!isAbsolute(out ?? '') || existsSync(out)) throw new Error('Use a new absolute output directory; existing bundles are never overwritten.')
  const files = {
    'settings.json': JSON.stringify({ RepoPath: repoPath, VpnHost: vpnHost, PeerAddresses: peers, Port: 8795, InterfaceAlias: 'RagamCompany' }, null, 2) + '\n',
    'Common.ps1': `# Run as the Windows account that owns the company workspace.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows is required.' }
$Settings = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'settings.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($Settings.VpnHost -notmatch '^(10\\.\\d{1,3}|172\\.(1[6-9]|2\\d|3[01])|192\\.168)\\.\\d{1,3}\\.1$') { throw 'Invalid private VPN host.' }
$HostIP = [System.Net.IPAddress]::Parse($Settings.VpnHost)
if ($HostIP.ToString() -ne $Settings.VpnHost) { throw 'Use canonical IPv4.' }
if ($Settings.Port -ne 8795 -or $Settings.InterfaceAlias -cne 'RagamCompany') { throw 'Unexpected service port/interface; regenerate the bundle.' }
$Peers = @($Settings.PeerAddresses)
if ($Peers.Count -lt 1 -or $Peers.Count -gt 50 -or @($Peers | Select-Object -Unique).Count -ne $Peers.Count) { throw 'Invalid peer list.' }
$Prefix = $Settings.VpnHost.Substring(0, $Settings.VpnHost.LastIndexOf('.') + 1)
foreach ($Peer in $Peers) {
    $IP = [System.Net.IPAddress]::Parse($Peer)
    if ($IP.ToString() -ne $Peer -or -not $Peer.StartsWith($Prefix) -or $IP.GetAddressBytes()[3] -lt 2 -or $IP.GetAddressBytes()[3] -gt 254) { throw 'Peers must be distinct .2-.254 addresses on the VPN /24.' }
}
$Node = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
$Version = & $Node -p 'process.versions.node'
if ($LASTEXITCODE -ne 0 -or [version]$Version -lt [version]'22.5.0') { throw 'Install a supported patched Node release, minimum 22.5.' }
$Repo = $Settings.RepoPath
if ($Repo -notmatch '^[A-Za-z]:\\\\' -or -not (Test-Path -LiteralPath (Join-Path $Repo 'scripts\\company-server.mjs') -PathType Leaf)) { throw 'Set RepoPath to the reviewed Windows Ragam checkout.' }
$Data = Join-Path $env:LOCALAPPDATA 'RagamCompany\\Data'
function Assert-Vpn {
    $Address = @(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Settings.VpnHost -ErrorAction Stop | Where-Object { $_.InterfaceAlias -ceq $Settings.InterfaceAlias -and $_.AddressState -eq 'Preferred' })
    if ($Address.Count -ne 1) { throw 'Activate the WireGuard tunnel named RagamCompany first. No wildcard/LAN fallback is allowed.' }
    if (@(Get-NetIPInterface -InterfaceAlias $Settings.InterfaceAlias -AddressFamily IPv4 -ErrorAction Stop | Where-Object { $_.Forwarding -ne 'Disabled' }).Count -ne 0) { throw 'Disable IP forwarding on the company VPN interface; this is not a LAN gateway.' }
}
function Protect-CompanyData {
    # Fail on reparse points before touching ACLs or writing company records.
    foreach ($Path in @((Join-Path $env:LOCALAPPDATA 'RagamCompany'), $Data)) {
        if (-not (Test-Path -LiteralPath $Path)) { New-Item -ItemType Directory -Path $Path | Out-Null }
        if ((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Company storage must not be a junction/symlink.' }
        $Identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
        $Acl = New-Object System.Security.AccessControl.DirectorySecurity
        $Acl.SetOwner($Identity)
        $Acl.SetAccessRuleProtection($true, $false)
        foreach ($Sid in @($Identity, [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
            $Rule = [System.Security.AccessControl.FileSystemAccessRule]::new($Sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
            $Acl.AddAccessRule($Rule)
        }
        Set-Acl -LiteralPath $Path -AclObject $Acl
    }
}
`,
    'Start-Company.ps1': `param([switch]$RecoverOwner)
. (Join-Path $PSScriptRoot 'Common.ps1')
Assert-Vpn
Protect-CompanyData
# Do not inherit personal/paid AI configuration from the interactive environment.
Get-ChildItem Env:RAGAM_COMPANY_* | Remove-Item
$env:RAGAM_COMPANY_NAME = 'Company workspace'
$env:RAGAM_COMPANY_DATA_DIR = $Data
$env:RAGAM_COMPANY_HOST = $Settings.VpnHost
$env:RAGAM_COMPANY_PORT = '8795'
$env:RAGAM_COMPANY_RECOVER_STALE_LOCK = 'true'
$Arguments = @((Join-Path $Repo 'scripts\\company-server.mjs'))
if ($RecoverOwner) { $Arguments += '--recover-owner' }
& $Node @Arguments
exit $LASTEXITCODE
`,
    'Enable-Firewall.ps1': `# Run elevated, but from the SAME Windows account used to run the company service.
# Creates only a VPN-interface / exact-peer / exact-program / exact-port allow rule.
. (Join-Path $PSScriptRoot 'Common.ps1')
Assert-Vpn
$Principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $Principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this script as administrator after reviewing it.' }
if (Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object { -not $_.Enabled -or $_.DefaultInboundAction -ne 'Block' }) { throw 'Enable Windows Firewall and default-deny inbound traffic first.' }
if (Get-NetFirewallRule -Name 'RagamCompany-VPN-8795' -ErrorAction SilentlyContinue) { throw 'Rule already exists. Review/remove it explicitly before replacing it.' }
New-NetFirewallRule -Name 'RagamCompany-VPN-8795' -DisplayName 'Ragam company chat - WireGuard peers only' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8795 -LocalAddress $Settings.VpnHost -RemoteAddress $Peers -InterfaceAlias $Settings.InterfaceAlias -Program $Node -Profile Any -EdgeTraversalPolicy Block | Out-Null
Write-Host 'Narrow company-chat rule created. Review/remove any older broad Node or port 8795 allow rules; this script does not alter them.'
`,
    'Register-AtLogon.ps1': `# Optional; normal (non-elevated) company-owner account, after a successful manual smoke test.
. (Join-Path $PSScriptRoot 'Common.ps1')
Assert-Vpn
$Name = 'Ragam Company Workspace'
if (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue) { throw 'Task exists; review/unregister it explicitly first.' }
$User = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$Shell = Join-Path $PSHOME 'powershell.exe'
if (-not (Test-Path -LiteralPath $Shell)) { throw 'Run using Windows PowerShell 5.1.' }
$Action = New-ScheduledTaskAction -Execute $Shell -Argument ('-NoProfile -NonInteractive -File "' + (Join-Path $PSScriptRoot 'Start-Company.ps1') + '"') -WorkingDirectory $PSScriptRoot
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $User
$Trigger.Delay = 'PT30S'
$Principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited
$TaskSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $Name -Action $Action -Trigger $Trigger -Principal $Principal -Settings $TaskSettings | Out-Null
Write-Host 'Registered for this user at logon, not boot. Activate WireGuard before starting. No password was requested or saved.'
`,
    'RagamCompany.conf.example': `# TEMPLATE ONLY. Do not import until completed locally. Never share private keys.
# Save the completed tunnel securely as RagamCompany.conf on the owner PC.
[Interface]
PrivateKey = REPLACE_WITH_OWNER_PRIVATE_KEY_GENERATED_ON_OWNER_PC
Address = ${vpnHost}/24
ListenPort = 51820
${peers.map((ip, i) => `\n# Employee ${i + 1}: only this device's VPN source address is authorized.\n[Peer]\nPublicKey = REPLACE_WITH_EMPLOYEE_${i + 1}_PUBLIC_KEY\nAllowedIPs = ${ip}/32\n`).join('')}`,
    ...Object.fromEntries(peers.map((ip, i) => [`employee-${i + 1}.conf.example`, `# TEMPLATE ONLY. Each employee generates their own private key on their own device.
[Interface]
PrivateKey = REPLACE_WITH_THIS_EMPLOYEE_PRIVATE_KEY_GENERATED_LOCALLY
Address = ${ip}/32

[Peer]
PublicKey = REPLACE_WITH_OWNER_PUBLIC_KEY
Endpoint = REPLACE_WITH_REACHABLE_OWNER_DNS_OR_IP:51820
AllowedIPs = ${vpnHost}/32
PersistentKeepalive = 25
`])),
    'READ-FIRST.txt': `GENERATED FILES ONLY - NOT INSTALLED OR DEPLOYED
Read docs/company-windows-deployment.md in the matching Ragam checkout first.
Host: ${vpnHost}; company origin: http://${vpnHost}:8795 (ONLY inside WireGuard).
AI is OFF. There are no provider charges from this bundle and no generated keys.
Windows execution, firewall behavior and two-device WireGuard must be verified on your PC.
Do not forward TCP 8795 or personal Core ports. Only WireGuard UDP 51820 may need forwarding.
If the ISP uses CGNAT / blocks inbound UDP, STOP: this direct-host plan needs different connectivity.
`,
  }
  mkdirSync(out, { recursive: true, mode: 0o700 })
  // UTF-8 BOM lets Windows PowerShell 5.1 handle non-ASCII checkout paths correctly.
  for (const [name, value] of Object.entries(files)) writeFileSync(join(out, name), (name.endsWith('.ps1') ? '\ufeff' : '') + value.replace(/\r?\n/g, '\r\n'), { flag: 'wx', mode: 0o600 })
  return { files: Object.keys(files), origin: `http://${vpnHost}:8795`, deployed: false, keysGenerated: false }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2), options = {}
    const names = { '--out': 'out', '--vpn-host': 'vpnHost', '--peers': 'peers', '--repo-path': 'repoPath' }
    for (let i = 0; i < args.length; i += 2) {
      const key = names[args[i]], value = args[i + 1]
      if (!key || !value || value.startsWith('--') || Object.hasOwn(options, key)) throw new Error('Invalid arguments.')
      options[key] = key === 'peers' ? value.split(',') : value
    }
    console.log(JSON.stringify(generateWindowsCompany(options)))
  } catch { console.error('No deployment performed. Use --out <new-absolute-directory> --peers 10.77.0.2,10.77.0.3 [--vpn-host 10.77.0.1] [--repo-path C:\\Ragam].'); process.exitCode = 1 }
}
