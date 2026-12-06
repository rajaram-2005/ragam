# Pure policy regressions: no Docker calls and no volume/file modifications.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Ragam-Volume.ps1"
Assert-RagamArchiveEntries -Names @('./', './online/history.sqlite') -Modes @('drwx------ 1000/1000 0 date ./', '-rw------- 1000/1000 1 date ./online/history.sqlite')
foreach ($unsafe in @('/absolute', '../escape', './online/../../escape', 'C:/absolute', '.\escape', '')) {
  $rejected = $false
  try { Assert-RagamArchiveEntries -Names @($unsafe) -Modes @('-rw------- 1000/1000 1 date file') } catch { $rejected = $true }
  if (!$rejected) { throw "Unsafe archive path was accepted: $unsafe" }
}
foreach ($mode in @('lrwx------ 1000/1000 0 date link -> /etc', 'hrw------- 1000/1000 0 date hardlink', 'crw------- 0/0 0 date device')) {
  $rejected = $false
  try { Assert-RagamArchiveEntries -Names @('./entry') -Modes @($mode) } catch { $rejected = $true }
  if (!$rejected) { throw "Unsafe archive entry was accepted: $mode" }
}
Write-Output 'Recovery archive policy: safe files accepted; traversal, links and devices rejected.'
