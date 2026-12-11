#!/usr/bin/env bash
set -euo pipefail

# Bare-metal Debian/Ubuntu VPS installer for Gemini Bot
# Installs PostgreSQL, Chromium, Xvfb, x11vnc, builds Web UI, and sets up a dedicated system user.

APP_DIR="${APP_DIR:-/opt/gemini-bot}"
BOT_USER="${BOT_USER:-geminibot}"
PG_DB="${PG_DB:-geminibot}"
PG_USER="${PG_USER:-geminibot}"
PG_PASS="${PG_PASS:-$(openssl rand -hex 18)}"

echo "==> Checking Node.js (>= 22.13 required)"
node -v

echo "==> Installing PostgreSQL, Chromium, Xvfb, x11vnc"
sudo apt-get update
sudo apt-get install -y postgresql postgresql-client chromium xvfb x11vnc fonts-noto-cjk ca-certificates curl

echo "==> Initializing PostgreSQL role & database ($PG_DB)"
sudo systemctl enable --now postgresql
sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='${PG_USER}'" | grep -q 1 || \
  sudo -u postgres psql -c "CREATE ROLE ${PG_USER} WITH LOGIN PASSWORD '${PG_PASS}';"
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='${PG_DB}'" | grep -q 1 || \
  sudo -u postgres psql -c "CREATE DATABASE ${PG_DB} OWNER ${PG_USER};"

if ! id -u "$BOT_USER" >/dev/null 2>&1; then
  echo "==> Creating dedicated user $BOT_USER"
  sudo useradd -m -s /bin/bash "$BOT_USER"
fi

echo "==> Syncing repository to $APP_DIR"
sudo mkdir -p "$APP_DIR"
sudo rsync -a --exclude node_modules --exclude web/node_modules --exclude data --exclude workspaces ./ "$APP_DIR/"
sudo chown -R "$BOT_USER:$BOT_USER" "$APP_DIR"

echo "==> Installing dependencies and building Web UI"
sudo -u "$BOT_USER" bash -lc "cd '$APP_DIR' && npm install && cd web && npm install && npm run build"

echo ""
echo "==> Done! Database URL (save into /etc/systemd/system/gemini-bot.service):"
echo "   DATABASE_URL=postgresql://${PG_USER}:${PG_PASS}@127.0.0.1:5432/${PG_DB}"
echo ""
echo "Next steps:"
echo "1. Sign in to Antigravity CLI as $BOT_USER:"
echo "   sudo -u $BOT_USER bash -lc 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 agy acp --login'"
echo "2. Copy deploy/gemini-bot.service to /etc/systemd/system/gemini-bot.service, set DATABASE_URL & your domain, and start:"
echo "   sudo systemctl daemon-reload && sudo systemctl enable --now gemini-bot"
echo "3. Reverse proxy 127.0.0.1:18780 in Caddy using deploy/Caddyfile.example"
echo "4. View one-click login URL:"
echo "   journalctl -u gemini-bot -n 30 --no-pager"
