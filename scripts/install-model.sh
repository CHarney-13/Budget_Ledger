#!/usr/bin/env sh
# Pulls the SmolLM3 GGUF model into Docker Model Runner for Budget Ledger's AI features.
set -eu

MODEL="${MODEL_RUNNER_MODEL:-hf.co/ggml-org/SmolLM3-3B-GGUF}"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not installed or not on PATH." >&2
  exit 1
fi

if ! docker model version >/dev/null 2>&1; then
  echo "Docker Model Runner is unavailable. Enable it in Docker Desktop (Settings > AI)" >&2
  echo "or install the docker-model-plugin package on Linux." >&2
  exit 1
fi

echo "Pulling $MODEL ..."
docker model pull "$MODEL"

echo "Done. If the app can't reach the runner, enable host TCP access:"
echo "  docker desktop enable model-runner --tcp 12434"
