# Setup guide: running the project on a clean machine

This guide takes a computer with nothing installed to a working `npm run ask`.

## 1. What you need

| Tool                                    | Version     | Why                                                              |
| --------------------------------------- | ----------- | ---------------------------------------------------------------- |
| Git                                     | any         | Clone the repo                                                   |
| Node.js + npm                           | 20 or newer | Runs the TypeScript code (via `tsx`)                             |
| Docker (Desktop or Engine + Compose v2) | any recent  | Runs Postgres with the `pgvector` extension                      |
| Claude Code CLI                         | latest      | All LLM calls go through `claude -p`. No API key or SDK is used. |

Other requirements:

- Internet access on first run. The embedding model (`Xenova/multilingual-e5-small`) and reranker (`Xenova/bge-reranker-base`) are downloaded from Hugging Face once, then cached on disk (a few hundred MB).
- A Claude account that Claude Code can sign in with.
- About 2 GB free disk space (node_modules, models, Postgres volume).

No Python, poppler or other native PDF tools are needed.

## 2. Install prerequisites

### macOS

```bash
# Homebrew: https://brew.sh
brew install git node
brew install --cask docker        # then start Docker Desktop once
npm install -g @anthropic-ai/claude-code
```

### Ubuntu / Debian

```bash
sudo apt update && sudo apt install -y git curl
# Node 20+ (via NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
# Docker Engine + Compose plugin: https://docs.docker.com/engine/install/ubuntu/
sudo usermod -aG docker "$USER"   # log out and back in afterwards
npm install -g @anthropic-ai/claude-code
```

### Windows

Use WSL2 with Ubuntu and follow the Ubuntu steps. Enable Docker Desktop's WSL integration.

### Verify

```bash
node -v            # v20.x or higher
docker --version
docker compose version
claude --version
```

## 3. Sign in to Claude Code (once)

```bash
claude
```

Follow the login prompt, confirm it works, then exit. The project reuses this login. Check that a headless call works:

```bash
claude -p "say ok"
```

## 4. Get the code and install dependencies

```bash
git clone https://github.com/Alex-Kostenko/rag.git rag
cd rag
npm install
```

## 5. Configure

```bash
cp .env.example .env
```

Defaults work out of the box. Edit `.env` only if needed:

- `DB_PORT` (default `5544`) is the host port for Postgres. If you change it, change the port in `DATABASE_URL` too.
- `QA_MODEL` / `ENRICH_MODEL` set the Claude models. Aliases such as `sonnet` work.
- `PDF_DIR` is the folder to index (default `pdfs`).

The full variable list is in the [README](../README.md#configuration).

## 6. Start the database

```bash
docker compose up -d
docker compose ps        # service "db" should be running
```

This starts `pgvector/pgvector:pg17` with user `postgres`, password `postgres`, database `pdfqa`. Data lives in the `pgdata` Docker volume. The schema and the `vector` extension are created automatically on first ingest.

## 7. Add PDFs

The repo already ships sample PDFs in `pdfs/`. To use your own, copy them there:

```bash
cp /path/to/your/*.pdf pdfs/
```

## 8. Ingest

```bash
npm run ingest -- --vision all --force
```

This is the recommended command. It runs vision extraction on every page and re-indexes everything, which gives the most accurate results, including scanned pages with no text layer. Plain `npm run ingest` only sends flagged pages to vision and can miss tables or scanned pages.

First run is slow:

- Downloads the embedding and reranker models (one time).
- Calls `claude` to read tables and drawings page by page (vision extraction). Results are cached in `.cache/` by file hash, so reruns are fast.
- Plain `npm run ingest` skips unchanged PDFs; `--force` re-indexes them (vision results still come from the `.cache/`).

Quick, offline alternative (text layer only, no `claude` calls, misses drawings):

```bash
npm run ingest -- --vision none
```

## 9. Ask a question

```bash
npm run ask -- "What rough opening is required for window model RAL-905?"
```

Useful flags:

```bash
npm run ask -- --evidence "question"   # also print retrieved blocks and scores
npm run ask -- --json "question"       # machine-readable output
```

## 10. Optional: evaluation and tests

```bash
cp eval/questions.template.json eval/questions.json   # only if questions.json is missing
npm run eval                  # writes results/answers.md and results/eval-report.md
npm run typecheck
npm test                      # unit tests, no DB or API needed
npm run test:integration      # needs the DB container running
```

Integration tests use a separate `<name>_test` database on the same server and never touch the application database. Override with `TEST_DATABASE_URL`.

## Troubleshooting

| Symptom                                                | Fix                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `ECONNREFUSED 127.0.0.1:5544`                          | Database is not up. Run `docker compose up -d` and check `docker compose ps`.                    |
| Port already in use                                    | Set another `DB_PORT` in `.env`, update `DATABASE_URL`, rerun `docker compose up -d`.            |
| `spawn claude ENOENT`                                  | Claude Code is not on `PATH`. Reinstall it or set `CLAUDE_BIN` to the full path.                 |
| Claude calls fail or ask for login                     | Run `claude` interactively and sign in again.                                                    |
| Timeout during ingest                                  | Raise `CLAUDE_TIMEOUT_MS` in `.env`, or use `--vision none`.                                     |
| Model download fails                                   | Check internet or proxy access to huggingface.co. The first ingest needs it.                     |
| Embedding dimension error after changing `EMBED_MODEL` | The project expects 384-dim models. Keep the default or update the dimension in `src/config.ts`. |
| Node version error                                     | Upgrade to Node 20 or newer.                                                                     |
| Start from scratch                                     | `docker compose down -v` (deletes the DB volume), `rm -rf .cache`, then run ingest again.        |

## Stop

```bash
docker compose down        # stop, keep data
docker compose down -v     # stop and delete data
```
