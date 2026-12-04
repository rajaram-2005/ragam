# Pull Aetheris local models on a machine with an intentional internet connection.
# For air-gapped deployment, run this on a staging machine then transfer the entire Ollama model store.

[CmdletBinding()]
param(
    [switch]$IncludeCodingModel,
    [switch]$IncludeEmbeddings
)

$ErrorActionPreference = 'Stop'

$ollama = Get-Command ollama -ErrorAction SilentlyContinue
if (-not $ollama) {
    throw 'Ollama CLI not found. Install the official native Windows Ollama application first.'
}

$models = [System.Collections.Generic.List[string]]::new()
$models.Add('qwen3.5:4b-q4_K_M')

if ($IncludeCodingModel) {
    $models.Add('qwen2.5-coder:7b')
}
if ($IncludeEmbeddings) {
    $models.Add('bge-m3')
}

Write-Host 'Models selected for this explicit install action:'
$models | ForEach-Object { Write-Host "  $_" }
Write-Host ''
Write-Host 'This operation contacts the model registry and downloads model data.'
$confirmation = Read-Host 'Type PULL to continue'
if ($confirmation -cne 'PULL') {
    Write-Host 'Cancelled. No model was pulled.'
    exit 0
}

foreach ($model in $models) {
    Write-Host ''
    Write-Host "Pulling $model ..."
    & $ollama.Source pull $model
    if ($LASTEXITCODE -ne 0) {
        throw "Ollama failed to pull model '$model' (exit code $LASTEXITCODE)."
    }

    Write-Host "Inspecting $model ..."
    & $ollama.Source show $model
    if ($LASTEXITCODE -ne 0) {
        throw "Ollama could not inspect model '$model'."
    }
}

Write-Host ''
Write-Host 'Installed model inventory:'
& $ollama.Source list
if ($LASTEXITCODE -ne 0) {
    throw 'Could not list installed Ollama models.'
}

$modelStore = if ($env:OLLAMA_MODELS) {
    $env:OLLAMA_MODELS
} else {
    Join-Path $HOME '.ollama\models'
}
Write-Host ''
Write-Host "Model store: $modelStore"
Write-Host 'For offline transfer, stop Ollama and copy this complete directory, including manifests and blobs.'
