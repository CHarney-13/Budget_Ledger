# Pulls the SmolLM3 GGUF model into Docker Model Runner for Budget Ledger's AI features.
$ErrorActionPreference = 'Stop'

$model = if ($env:MODEL_RUNNER_MODEL) { $env:MODEL_RUNNER_MODEL } else { 'hf.co/ggml-org/SmolLM3-3B-GGUF' }

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Error 'Docker is not installed or not on PATH.'
}

docker model version *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Error 'Docker Model Runner is unavailable. Enable it in Docker Desktop (Settings > AI).'
}

Write-Host "Pulling $model ..."
docker model pull $model
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Done. If the app can't reach the runner, enable host TCP access:"
Write-Host '  docker desktop enable model-runner --tcp 12434'
