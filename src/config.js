import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

function parseList(value) {
  if (!value) return []
  return String(value)
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
}

export function loadConfig(overrides = {}) {
  const dataDir = resolve(overrides.dataDir || process.env.GEMINI_BOT_DATA_DIR || resolve(homedir(), '.gemini-bot'))
  const workspacesDir = resolve(overrides.workspacesDir || process.env.GEMINI_BOT_WORKSPACES_DIR || resolve(dataDir, 'workspaces'))
  const browserProfilesDir = resolve(overrides.browserProfilesDir || resolve(dataDir, 'browser-profiles'))
  const uploadsDir = resolve(overrides.uploadsDir || resolve(dataDir, 'uploads'))

  for (const dir of [dataDir, workspacesDir, browserProfilesDir, uploadsDir]) {
    mkdirSync(dir, { recursive: true })
  }

  return {
    host: overrides.host || process.env.GEMINI_BOT_HOST || '127.0.0.1',
    port: Number(overrides.port ?? process.env.GEMINI_BOT_PORT ?? 18780),
    trustedHosts: overrides.trustedHosts ?? parseList(process.env.GEMINI_BOT_TRUSTED_HOSTS),
    publicUrl: overrides.publicUrl || process.env.GEMINI_BOT_PUBLIC_URL || '',
    authPassword: overrides.authPassword ?? (process.env.GEMINI_BOT_PASSWORD || ''),
    cookieSecure: overrides.cookieSecure ?? (process.env.GEMINI_BOT_COOKIE_SECURE === '1'),
    databaseUrl: overrides.databaseUrl || process.env.DATABASE_URL || process.env.GEMINI_BOT_DATABASE_URL || 'postgresql://geminibot:geminibot@127.0.0.1:5432/geminibot',
    pgClient: overrides.pgClient || null,
    dataDir,
    workspacesDir,
    browserProfilesDir,
    uploadsDir,
    agyBin: overrides.agyBin || process.env.AGY_BIN || 'agy',
    defaultModel: overrides.defaultModel || process.env.GEMINI_BOT_DEFAULT_MODEL || '',
    defaultEffort: overrides.defaultEffort || process.env.GEMINI_BOT_DEFAULT_EFFORT || 'medium',
    defaultMode: overrides.defaultMode || process.env.GEMINI_BOT_DEFAULT_MODE || 'accept-edits',
    chromiumBin: overrides.chromiumBin || process.env.CHROMIUM_BIN || '',
    browserEnabled: overrides.browserEnabled ?? (process.env.GEMINI_BOT_BROWSER !== '0'),
    webDistDir: resolve(overrides.webDistDir || new URL('../web/dist', import.meta.url).pathname),
  }
}
