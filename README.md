# Gemini Bot

Self-hosted, **Grok-Bot-style** multi-agent assistant team powered **100% by Google Antigravity CLI (`agy`)** and **PostgreSQL** — zero DeepSeek Harness (DSH) dependency, zero external LLM API keys required.

## Highlights

- **Pure `agy` Runtime (`agy acp` + `agy -p`)**:
  - Dedicated per-session `agy acp` worker processes with streaming thoughts, tool calls, session resume, cancellation, model discovery, and quota probing.
  - Built-in loopback Streamable HTTP + stdio MCP bridge (with 13.5 KiB schema budget tailored for `agy`) exposing Team Tools (`create_bot`, `create_group`, `send_to_bot`, `post_to_group`, `read_memory`, `write_memory`, `create_routine`, `browser_*`).
- **PostgreSQL-First Storage (`pg`)**:
  - Native PostgreSQL schema (`JSONB`, `TIMESTAMPTZ`, `BOOLEAN`, foreign keys & indexes) configured via `DATABASE_URL`.
  - Automated E2E tests run against real PostgreSQL dialect via embedded `@electric-sql/pglite`.
- **Grok-Bot Team Workflow**:
  - Persistent **Chief** (Main Bot) + unlimited specialist teammates, each with isolated workspace directories and persistent Chromium browser profiles.
  - **Group Chats** with `@mention` routing and bot-to-bot handoffs.
  - **Persistent Memory** (PostgreSQL + Markdown mirror) with `agy`-powered memory consolidation (`/api/memories/tidy`).
  - **Routines**: timezone-aware 5-field cron scheduler waking target Bots or Groups automatically.
- **Persistent Live VPS Browser (noVNC + Playwright CDP)**:
  - Each Bot runs its own persistent Chromium (`--user-data-dir`) inside Xvfb + `x11vnc`, exposed right inside the Web UI via embedded **noVNC** (`/api/browser/:botId/vnc`).
  - Playwright attaches via `connectOverCDP()` so Bot automation and Human **Take Over / Give Back** share the exact same live browser and login cookies.
- **IM + Web**:
  - **Web UI**: React 19 + Vite + Tailwind dark workspace served directly by Node behind Caddy HTTPS, with 30-day HMAC-SHA256 `HttpOnly` cookie auth.
  - **IM**: Outbound long-poll / WebSocket adapters for **Telegram** and **Feishu / Lark** (zero public webhook required), with `/team`, `/use`, `/new`, `/stop`, media upload, streaming edits, and interactive Approval / Browser Handoff buttons.

## Quick Start (Local / Bare-Metal VPS)

Requires **Node.js >= 22.13**, **PostgreSQL**, and an authenticated `agy` CLI (`agy acp --login`).

```bash
pnpm install
pnpm --dir web install
pnpm build
DATABASE_URL="postgresql://geminibot:password@127.0.0.1:5432/geminibot" pnpm start
```

Open the printed one-click login URL (`http://127.0.0.1:18780/?token=...`) or configure Caddy + `systemd` using the files in `deploy/`.

## Tests

```bash
pnpm test
```

## Bare-Metal VPS Deployment

See `deploy/install-vps.sh`, `deploy/gemini-bot.service`, and `deploy/Caddyfile.example`.
