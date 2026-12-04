# Configure a conservative per-user Ollama profile for Aetheris Omni.
# This script does not install Ollama, download models, change firewall rules, or bind the API to the LAN.

[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [ValidateSet(2048, 4096, 8192)]
    [int]$ContextLength = 4096,

    [string]$ModelsPath
)

$ErrorActionPreference = 'Stop'

if ($env:OS -ne 'Windows_NT') {
    throw 'This profile is for native Ollama on Windows 11.'
}

$settings = [ordered]@{
    OLLAMA_HOST = '127.0.0.1:11434'
    OLLAMA_NO_CLOUD = '1'
    OLLAMA_CONTEXT_LENGTH = [string]$ContextLength
    OLLAMA_NUM_PARALLEL = '1'
    OLLAMA_MAX_LOADED_MODELS = '1'
    OLLAMA_MAX_QUEUE = '8'
    OLLAMA_KEEP_ALIVE = '5m'
    OLLAMA_FLASH_ATTENTION = '1'
    OLLAMA_KV_CACHE_TYPE = 'q8_0'
}

if (-not [string]::IsNullOrWhiteSpace($ModelsPath)) {
    $resolvedModelsPath = [System.IO.Path]::GetFullPath($ModelsPath)
    if (-not (Test-Path -LiteralPath $resolvedModelsPath)) {
        if ($PSCmdlet.ShouldProcess($resolvedModelsPath, 'Create Ollama model directory')) {
            New-Item -ItemType Directory -Path $resolvedModelsPath -Force | Out-Null
        }
    }
    if (Test-Path -LiteralPath $resolvedModelsPath) {
        $settings.OLLAMA_MODELS = $resolvedModelsPath
    } elseif (-not $WhatIfPreference) {
        throw "Model directory was not created: $resolvedModelsPath"
    }
}

Write-Host 'Writing Ollama settings to the current Windows user environment.'
foreach ($entry in $settings.GetEnumerator()) {
    if ($PSCmdlet.ShouldProcess($entry.Key, "Set user environment variable to '$($entry.Value)'")) {
        [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'User')
    }
}

Write-Host ''
Write-Host 'Configured values:'
foreach ($entry in $settings.GetEnumerator()) {
    Write-Host ("  {0}={1}" -f $entry.Key, $entry.Value)
}

Write-Host ''
Write-Host 'Important: fully exit Ollama from the Windows system tray, then start it again.'
Write-Host 'The Ollama API remains loopback-only; do not change OLLAMA_HOST to 0.0.0.0.'
Write-Host 'Verify with: ollama ps'
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
    Write-Host ''
    Write-Host 'Detected NVIDIA device:'
    & nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader
    if ($LASTEXITCODE -ne 0) {
        Write-Warning 'nvidia-smi did not complete successfully. Check the installed NVIDIA driver.'
    }
} else {
    Write-Warning 'nvidia-smi was not found on PATH. GPU availability must be checked before model selection.'
}
