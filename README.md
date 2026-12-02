# Budget_Ledger
Budget ledger is a lightweight finace tracker that runs locally so that the user can rest assured that all information that is entered remains on the users machine and will not be misused in anyway.


## AI assistant (optional, fully local)

Budget Ledger can use a small language model served by [Docker Model Runner](https://docs.docker.com/ai/model-runner/) to
summarise upcoming payments and read uploaded invoices. Nothing leaves your machine.

1. Enable Docker Model Runner with host TCP access (Docker Desktop: Settings > AI, or `docker desktop enable model-runner --tcp 12434`).
2. Pull the model: `npm run ai:install` (runs `scripts/install-model.sh` or `.ps1` for your OS), or `docker model pull hf.co/ggml-org/SmolLM3-3B-GGUF`.
3. Start the app. In the **AI assistant** panel use **Analyse spending** for advice on upcoming payments, or **Upload invoice** (PDF or text) to add it to the month of its due date.

Override defaults with `MODEL_RUNNER_URL` (default `http://localhost:12434/engines/v1`) and `MODEL_RUNNER_MODEL` (default `hf.co/ggml-org/SmolLM3-3B-GGUF`).
Scanned/image-only invoices are not supported yet. Always check extracted amounts.
