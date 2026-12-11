import { mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import pg from 'pg'

const { Pool } = pg

const toIso = (val) => {
  if (!val) return ''
  return val instanceof Date ? val.toISOString() : String(val)
}

export class BotStore {
  constructor({ databaseUrl, pgClient = null, workspacesDir, defaultModel = '', defaultEffort = 'medium', defaultMode = 'accept-edits' } = {}) {
    this.databaseUrl = databaseUrl
    this.workspacesDir = workspacesDir
    this.defaultModel = defaultModel
    this.defaultEffort = defaultEffort
    this.defaultMode = defaultMode

    if (pgClient) {
      this.pool = pgClient
      this.ownsPool = false
    } else {
      this.pool = new Pool({ connectionString: databaseUrl, max: 10 })
      this.ownsPool = true
    }
  }

  async query(sql, params = []) {
    return this.pool.query(sql, params)
  }

  async init() {
    await this._migrate()
    await this._ensureChief()
  }

  async close() {
    if (typeof this.pool.end === 'function') {
      await this.pool.end()
    } else if (typeof this.pool.close === 'function' && this.ownsPool) {
      await this.pool.close()
    }
  }

  async _migrate() {
    const ddl = `
      CREATE TABLE IF NOT EXISTS bots (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT '',
        is_main BOOLEAN NOT NULL DEFAULT FALSE,
        avatar TEXT NOT NULL DEFAULT '🤖',
        persona TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        effort TEXT NOT NULL DEFAULT 'medium',
        mode TEXT NOT NULL DEFAULT 'accept-edits',
        workspace_dir TEXT NOT NULL,
        profile_dir TEXT NOT NULL DEFAULT '',
        browser_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        is_private BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        avatar TEXT NOT NULL DEFAULT '💬',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS group_members (
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (group_id, bot_id)
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        channel_type TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        acp_session_id TEXT NOT NULL DEFAULT '',
        cwd TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT '',
        effort TEXT NOT NULL DEFAULT 'medium',
        status TEXT NOT NULL DEFAULT 'idle',
        last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(channel_type, channel_id, bot_id)
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        channel_type TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        sender_type TEXT NOT NULL,
        sender_id TEXT NOT NULL DEFAULT '',
        sender_name TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        thoughts TEXT NOT NULL DEFAULT '',
        tool_calls JSONB NOT NULL DEFAULT '[]'::jsonb,
        attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'done',
        im_source JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_type, channel_id, created_at);

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(scope, updated_at DESC);

      CREATE TABLE IF NOT EXISTS routines (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        cron_expr TEXT NOT NULL,
        timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
        prompt TEXT NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        last_run_at TIMESTAMPTZ,
        last_status TEXT NOT NULL DEFAULT '',
        last_error TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        channel_type TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        detail JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        resolved_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS im_channels (
        id TEXT PRIMARY KEY,
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        config JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'disconnected',
        status_detail TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS im_bindings (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        chat_name TEXT NOT NULL DEFAULT '',
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(platform, chat_id)
      );

      CREATE TABLE IF NOT EXISTS kv_settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `
    if (typeof this.pool.exec === 'function') {
      await this.pool.exec(ddl)
    } else {
      await this.pool.query(ddl)
    }
  }

  async _ensureChief() {
    const existing = await this.query('SELECT id FROM bots WHERE is_main = TRUE LIMIT 1')
    if (existing.rows.length > 0) return
    const dir = resolve(this.workspacesDir, 'chief')
    mkdirSync(dir, { recursive: true })
    await this.query(`
      INSERT INTO bots (id, name, role, is_main, avatar, persona, model, effort, mode, workspace_dir, profile_dir, browser_enabled, is_private)
      VALUES ($1, $2, $3, TRUE, $4, $5, $6, $7, $8, $9, '', TRUE, FALSE)
      ON CONFLICT (id) DO NOTHING
    `, [
      'chief',
      'Chief',
      'Team Coordinator & Personal Assistant',
      '✨',
      "You are Chief, the user's persistent main assistant and team coordinator. You can directly solve tasks, browse the web, manage files, create specialist teammates and group chats, delegate work via team tools, maintain long-term memory, and schedule recurring routines.",
      this.defaultModel,
      this.defaultEffort,
      this.defaultMode,
      dir,
    ])
  }

  // ---- KV Settings ----
  async getSetting(key, fallback = null) {
    const { rows } = await this.query('SELECT value FROM kv_settings WHERE key = $1', [key])
    return rows.length ? rows[0].value : fallback
  }

  async setSetting(key, value) {
    await this.query(`
      INSERT INTO kv_settings (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    `, [key, JSON.stringify(value)])
    return value
  }

  // ---- Bots ----
  _mapBot(row) {
    if (!row) return null
    return {
      id: row.id,
      name: row.name,
      role: row.role,
      isMain: Boolean(row.is_main),
      avatar: row.avatar,
      persona: row.persona,
      model: row.model,
      effort: row.effort,
      mode: row.mode,
      workspaceDir: row.workspace_dir,
      profileDir: row.profile_dir,
      browserEnabled: Boolean(row.browser_enabled),
      isPrivate: Boolean(row.is_private),
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    }
  }

  async listBots() {
    const { rows } = await this.query('SELECT * FROM bots ORDER BY is_main DESC, created_at ASC')
    return rows.map(r => this._mapBot(r))
  }

  async getBot(id) {
    const { rows } = await this.query('SELECT * FROM bots WHERE id = $1', [id])
    return this._mapBot(rows[0])
  }

  async getBotByName(name) {
    const { rows } = await this.query('SELECT * FROM bots WHERE lower(name) = lower($1) OR lower(id) = lower($1) LIMIT 1', [name])
    return this._mapBot(rows[0])
  }

  async getMainBot() {
    const { rows } = await this.query('SELECT * FROM bots WHERE is_main = TRUE LIMIT 1')
    return this._mapBot(rows[0])
  }

  async createBot({ id, name, role = '', avatar = '🤖', persona = '', model, effort, mode, workspaceDir, profileDir = '', browserEnabled = true, isPrivate = false }) {
    const slug = (id || name || 'bot').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || `bot-${randomUUID().slice(0, 6)}`
    let finalId = slug
    let n = 2
    while (await this.getBot(finalId)) {
      finalId = `${slug}-${n++}`
    }
    const dir = resolve(workspaceDir || resolve(this.workspacesDir, finalId))
    mkdirSync(dir, { recursive: true })
    const { rows } = await this.query(`
      INSERT INTO bots (id, name, role, is_main, avatar, persona, model, effort, mode, workspace_dir, profile_dir, browser_enabled, is_private)
      VALUES ($1, $2, $3, FALSE, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *
    `, [
      finalId,
      name || finalId,
      role,
      avatar,
      persona,
      model ?? this.defaultModel,
      effort || this.defaultEffort,
      mode || this.defaultMode,
      dir,
      profileDir,
      Boolean(browserEnabled),
      Boolean(isPrivate),
    ])
    return this._mapBot(rows[0])
  }

  async updateBot(id, patch = {}) {
    const cur = await this.getBot(id)
    if (!cur) return null
    const next = {
      name: patch.name ?? cur.name,
      role: patch.role ?? cur.role,
      avatar: patch.avatar ?? cur.avatar,
      persona: patch.persona ?? cur.persona,
      model: patch.model ?? cur.model,
      effort: patch.effort ?? cur.effort,
      mode: patch.mode ?? cur.mode,
      workspaceDir: patch.workspaceDir ? resolve(patch.workspaceDir) : cur.workspaceDir,
      profileDir: patch.profileDir ?? cur.profileDir,
      browserEnabled: patch.browserEnabled ?? cur.browserEnabled,
      isPrivate: cur.isMain ? false : (patch.isPrivate ?? cur.isPrivate),
    }
    mkdirSync(next.workspaceDir, { recursive: true })
    const { rows } = await this.query(`
      UPDATE bots SET name=$1, role=$2, avatar=$3, persona=$4, model=$5, effort=$6, mode=$7, workspace_dir=$8, profile_dir=$9, browser_enabled=$10, is_private=$11, updated_at=NOW()
      WHERE id=$12
      RETURNING *
    `, [
      next.name, next.role, next.avatar, next.persona, next.model, next.effort, next.mode,
      next.workspaceDir, next.profileDir, Boolean(next.browserEnabled), Boolean(next.isPrivate), id,
    ])
    return this._mapBot(rows[0])
  }

  async deleteBot(id) {
    const bot = await this.getBot(id)
    if (!bot || bot.isMain) return false
    await this.query('DELETE FROM bots WHERE id = $1', [id])
    await this.query('DELETE FROM messages WHERE channel_type = $1 AND channel_id = $2', ['dm', id])
    return true
  }

  // ---- Groups ----
  async _mapGroup(row) {
    if (!row) return null
    const { rows: mRows } = await this.query('SELECT bot_id FROM group_members WHERE group_id = $1 ORDER BY added_at ASC', [row.id])
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      avatar: row.avatar,
      memberIds: mRows.map(r => r.bot_id),
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    }
  }

  async listGroups() {
    const { rows } = await this.query('SELECT * FROM groups ORDER BY created_at ASC')
    return Promise.all(rows.map(r => this._mapGroup(r)))
  }

  async getGroup(id) {
    const { rows } = await this.query('SELECT * FROM groups WHERE id = $1', [id])
    return this._mapGroup(rows[0])
  }

  async createGroup({ id, name, description = '', avatar = '💬', memberIds = [] }) {
    const slug = (id || name || 'group').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || `group-${randomUUID().slice(0, 6)}`
    let finalId = slug
    let n = 2
    while (await this.getGroup(finalId)) {
      finalId = `${slug}-${n++}`
    }
    await this.query('INSERT INTO groups (id, name, description, avatar) VALUES ($1, $2, $3, $4)', [
      finalId, name || finalId, description, avatar,
    ])
    for (const botId of memberIds) {
      const bot = await this.getBot(botId)
      if (bot && !bot.isPrivate) {
        await this.query('INSERT INTO group_members (group_id, bot_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [finalId, bot.id])
      }
    }
    return this.getGroup(finalId)
  }

  async updateGroup(id, patch = {}) {
    const cur = await this.getGroup(id)
    if (!cur) return null
    await this.query('UPDATE groups SET name=$1, description=$2, avatar=$3, updated_at=NOW() WHERE id=$4', [
      patch.name ?? cur.name,
      patch.description ?? cur.description,
      patch.avatar ?? cur.avatar,
      id,
    ])
    if (Array.isArray(patch.memberIds)) {
      await this.query('DELETE FROM group_members WHERE group_id = $1', [id])
      for (const botId of patch.memberIds) {
        const bot = await this.getBot(botId)
        if (bot && !bot.isPrivate) {
          await this.query('INSERT INTO group_members (group_id, bot_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, bot.id])
        }
      }
    }
    return this.getGroup(id)
  }

  async deleteGroup(id) {
    const res = await this.query('DELETE FROM groups WHERE id = $1', [id])
    await this.query('DELETE FROM messages WHERE channel_type = $1 AND channel_id = $2', ['group', id])
    return (res.rowCount ?? res.affectedRows ?? 0) > 0
  }

  // ---- Sessions ----
  _mapSession(row) {
    if (!row) return null
    return {
      id: row.id,
      channelType: row.channel_type,
      channelId: row.channel_id,
      botId: row.bot_id,
      acpSessionId: row.acp_session_id,
      cwd: row.cwd,
      model: row.model,
      effort: row.effort,
      status: row.status,
      lastActiveAt: toIso(row.last_active_at),
      createdAt: toIso(row.created_at),
    }
  }

  async getOrCreateSession(channelType, channelId, bot) {
    const existing = await this.query(
      'SELECT * FROM sessions WHERE channel_type = $1 AND channel_id = $2 AND bot_id = $3',
      [channelType, channelId, bot.id],
    )
    if (existing.rows.length) return this._mapSession(existing.rows[0])
    const id = randomUUID()
    const { rows } = await this.query(`
      INSERT INTO sessions (id, channel_type, channel_id, bot_id, acp_session_id, cwd, model, effort, status)
      VALUES ($1, $2, $3, $4, '', $5, $6, $7, 'idle')
      ON CONFLICT (channel_type, channel_id, bot_id) DO UPDATE SET last_active_at = NOW()
      RETURNING *
    `, [id, channelType, channelId, bot.id, bot.workspaceDir, bot.model, bot.effort])
    return this._mapSession(rows[0])
  }

  async updateSession(id, patch = {}) {
    const existing = await this.query('SELECT * FROM sessions WHERE id = $1', [id])
    if (!existing.rows.length) return null
    const row = existing.rows[0]
    const { rows } = await this.query(`
      UPDATE sessions SET acp_session_id=$1, cwd=$2, model=$3, effort=$4, status=$5, last_active_at=NOW()
      WHERE id=$6
      RETURNING *
    `, [
      patch.acpSessionId ?? row.acp_session_id,
      patch.cwd ?? row.cwd,
      patch.model ?? row.model,
      patch.effort ?? row.effort,
      patch.status ?? row.status,
      id,
    ])
    return this._mapSession(rows[0])
  }

  async resetChannelSessions(channelType, channelId) {
    await this.query(
      "UPDATE sessions SET acp_session_id = '', status = 'idle', last_active_at = NOW() WHERE channel_type = $1 AND channel_id = $2",
      [channelType, channelId],
    )
  }

  // ---- Messages ----
  _mapMessage(row) {
    if (!row) return null
    return {
      id: row.id,
      channelType: row.channel_type,
      channelId: row.channel_id,
      senderType: row.sender_type,
      senderId: row.sender_id,
      senderName: row.sender_name,
      content: row.content,
      thoughts: row.thoughts,
      toolCalls: Array.isArray(row.tool_calls) ? row.tool_calls : [],
      attachments: Array.isArray(row.attachments) ? row.attachments : [],
      status: row.status,
      imSource: row.im_source ?? null,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    }
  }

  async addMessage({ id, channelType, channelId, senderType, senderId = '', senderName = '', content = '', thoughts = '', toolCalls = [], attachments = [], status = 'done', imSource = null }) {
    const msgId = id || randomUUID()
    const { rows } = await this.query(`
      INSERT INTO messages (id, channel_type, channel_id, sender_type, sender_id, sender_name, content, thoughts, tool_calls, attachments, status, im_source)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12::jsonb)
      RETURNING *
    `, [
      msgId, channelType, channelId, senderType, senderId, senderName,
      content, thoughts, JSON.stringify(toolCalls), JSON.stringify(attachments),
      status, imSource ? JSON.stringify(imSource) : null,
    ])
    return this._mapMessage(rows[0])
  }

  async updateMessage(id, patch = {}) {
    const existing = await this.query('SELECT * FROM messages WHERE id = $1', [id])
    if (!existing.rows.length) return null
    const row = existing.rows[0]
    const { rows } = await this.query(`
      UPDATE messages SET content=$1, thoughts=$2, tool_calls=$3::jsonb, attachments=$4::jsonb, status=$5, updated_at=NOW()
      WHERE id=$6
      RETURNING *
    `, [
      patch.content ?? row.content,
      patch.thoughts ?? row.thoughts,
      JSON.stringify(patch.toolCalls !== undefined ? patch.toolCalls : row.tool_calls),
      JSON.stringify(patch.attachments !== undefined ? patch.attachments : row.attachments),
      patch.status ?? row.status,
      id,
    ])
    return this._mapMessage(rows[0])
  }

  async listMessages(channelType, channelId, { limit = 100, before = '' } = {}) {
    let res
    if (before) {
      res = await this.query(`
        SELECT * FROM messages WHERE channel_type = $1 AND channel_id = $2 AND created_at < $3::timestamptz
        ORDER BY created_at DESC LIMIT $4
      `, [channelType, channelId, before, limit])
    } else {
      res = await this.query(`
        SELECT * FROM messages WHERE channel_type = $1 AND channel_id = $2
        ORDER BY created_at DESC LIMIT $3
      `, [channelType, channelId, limit])
    }
    return res.rows.reverse().map(r => this._mapMessage(r))
  }

  async clearMessages(channelType, channelId) {
    await this.query('DELETE FROM messages WHERE channel_type = $1 AND channel_id = $2', [channelType, channelId])
    await this.resetChannelSessions(channelType, channelId)
  }

  // ---- Memories ----
  _mapMemory(row) {
    if (!row) return null
    return {
      id: row.id,
      scope: row.scope,
      title: row.title,
      content: row.content,
      tags: Array.isArray(row.tags) ? row.tags : [],
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    }
  }

  async listMemories(scope = '') {
    const res = scope
      ? await this.query('SELECT * FROM memories WHERE scope = $1 ORDER BY updated_at DESC', [scope])
      : await this.query('SELECT * FROM memories ORDER BY updated_at DESC')
    return res.rows.map(r => this._mapMemory(r))
  }

  async upsertMemory({ id, scope = 'shared', title, content, tags = [] }) {
    const memId = id || randomUUID()
    const { rows } = await this.query(`
      INSERT INTO memories (id, scope, title, content, tags)
      VALUES ($1, $2, $3, $4, $5::jsonb)
      ON CONFLICT (id) DO UPDATE SET scope=EXCLUDED.scope, title=EXCLUDED.title, content=EXCLUDED.content, tags=EXCLUDED.tags, updated_at=NOW()
      RETURNING *
    `, [memId, scope, title, content, JSON.stringify(tags)])
    return this._mapMemory(rows[0])
  }

  async deleteMemory(id) {
    const res = await this.query('DELETE FROM memories WHERE id = $1', [id])
    return (res.rowCount ?? res.affectedRows ?? 0) > 0
  }

  // ---- Routines ----
  _mapRoutine(row) {
    if (!row) return null
    return {
      id: row.id,
      name: row.name,
      targetType: row.target_type,
      targetId: row.target_id,
      cronExpr: row.cron_expr,
      timezone: row.timezone,
      prompt: row.prompt,
      enabled: Boolean(row.enabled),
      lastRunAt: toIso(row.last_run_at),
      lastStatus: row.last_status,
      lastError: row.last_error,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    }
  }

  async listRoutines() {
    const { rows } = await this.query('SELECT * FROM routines ORDER BY created_at ASC')
    return rows.map(r => this._mapRoutine(r))
  }

  async getRoutine(id) {
    const { rows } = await this.query('SELECT * FROM routines WHERE id = $1', [id])
    return this._mapRoutine(rows[0])
  }

  async createRoutine({ name, targetType = 'dm', targetId = 'chief', cronExpr, timezone = 'Asia/Shanghai', prompt, enabled = true }) {
    const id = randomUUID()
    const { rows } = await this.query(`
      INSERT INTO routines (id, name, target_type, target_id, cron_expr, timezone, prompt, enabled)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `, [id, name, targetType, targetId, cronExpr, timezone, prompt, Boolean(enabled)])
    return this._mapRoutine(rows[0])
  }

  async updateRoutine(id, patch = {}) {
    const cur = await this.getRoutine(id)
    if (!cur) return null
    const lastRunAt = patch.lastRunAt !== undefined ? (patch.lastRunAt || null) : (cur.lastRunAt || null)
    const { rows } = await this.query(`
      UPDATE routines SET name=$1, target_type=$2, target_id=$3, cron_expr=$4, timezone=$5, prompt=$6, enabled=$7, last_run_at=$8::timestamptz, last_status=$9, last_error=$10, updated_at=NOW()
      WHERE id=$11
      RETURNING *
    `, [
      patch.name ?? cur.name,
      patch.targetType ?? cur.targetType,
      patch.targetId ?? cur.targetId,
      patch.cronExpr ?? cur.cronExpr,
      patch.timezone ?? cur.timezone,
      patch.prompt ?? cur.prompt,
      Boolean(patch.enabled ?? cur.enabled),
      lastRunAt,
      patch.lastStatus ?? cur.lastStatus,
      patch.lastError ?? cur.lastError,
      id,
    ])
    return this._mapRoutine(rows[0])
  }

  async deleteRoutine(id) {
    const res = await this.query('DELETE FROM routines WHERE id = $1', [id])
    return (res.rowCount ?? res.affectedRows ?? 0) > 0
  }

  // ---- Approvals ----
  _mapApproval(row) {
    if (!row) return null
    return {
      id: row.id,
      botId: row.bot_id,
      channelType: row.channel_type,
      channelId: row.channel_id,
      kind: row.kind,
      title: row.title,
      detail: row.detail || {},
      status: row.status,
      createdAt: toIso(row.created_at),
      resolvedAt: toIso(row.resolved_at),
    }
  }

  async createApproval({ id, botId, channelType, channelId, kind, title, detail = {} }) {
    const approvalId = id || randomUUID()
    const { rows } = await this.query(`
      INSERT INTO approvals (id, bot_id, channel_type, channel_id, kind, title, detail, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'pending')
      RETURNING *
    `, [approvalId, botId, channelType, channelId, kind, title, JSON.stringify(detail)])
    return this._mapApproval(rows[0])
  }

  async resolveApproval(id, status) {
    const { rows } = await this.query(
      'UPDATE approvals SET status = $1, resolved_at = NOW() WHERE id = $2 RETURNING *',
      [status, id],
    )
    return this._mapApproval(rows[0])
  }

  async listPendingApprovals() {
    const { rows } = await this.query("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at ASC")
    return rows.map(r => this._mapApproval(r))
  }

  // ---- IM Channels & Bindings ----
  async listImChannels() {
    const defaults = ['telegram', 'feishu']
    const { rows } = await this.query('SELECT * FROM im_channels')
    const map = new Map(rows.map(r => [r.id, {
      id: r.id,
      enabled: Boolean(r.enabled),
      config: r.config || {},
      status: r.status,
      statusDetail: r.status_detail,
      updatedAt: toIso(r.updated_at),
    }]))
    for (const id of defaults) {
      if (!map.has(id)) {
        map.set(id, { id, enabled: false, config: {}, status: 'disconnected', statusDetail: '', updatedAt: '' })
      }
    }
    return Array.from(map.values())
  }

  async getImChannel(id) {
    const list = await this.listImChannels()
    return list.find(c => c.id === id) || null
  }

  async saveImChannel(id, { enabled, config, status, statusDetail }) {
    const cur = (await this.getImChannel(id)) || { enabled: false, config: {}, status: 'disconnected', statusDetail: '' }
    await this.query(`
      INSERT INTO im_channels (id, enabled, config, status, status_detail, updated_at)
      VALUES ($1, $2, $3::jsonb, $4, $5, NOW())
      ON CONFLICT(id) DO UPDATE SET enabled=EXCLUDED.enabled, config=EXCLUDED.config, status=EXCLUDED.status, status_detail=EXCLUDED.status_detail, updated_at=NOW()
    `, [
      id,
      Boolean(enabled ?? cur.enabled),
      JSON.stringify(config ?? cur.config),
      status ?? cur.status,
      statusDetail ?? cur.statusDetail,
    ])
    return this.getImChannel(id)
  }

  async listImBindings(platform = '') {
    const res = platform
      ? await this.query('SELECT * FROM im_bindings WHERE platform = $1 ORDER BY created_at DESC', [platform])
      : await this.query('SELECT * FROM im_bindings ORDER BY created_at DESC')
    return res.rows.map(r => ({
      id: r.id,
      platform: r.platform,
      chatId: r.chat_id,
      chatName: r.chat_name,
      targetType: r.target_type,
      targetId: r.target_id,
      createdAt: toIso(r.created_at),
    }))
  }

  async upsertImBinding({ platform, chatId, chatName = '', targetType = 'dm', targetId = 'chief' }) {
    const id = randomUUID()
    await this.query(`
      INSERT INTO im_bindings (id, platform, chat_id, chat_name, target_type, target_id)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT(platform, chat_id) DO UPDATE SET chat_name=EXCLUDED.chat_name, target_type=EXCLUDED.target_type, target_id=EXCLUDED.target_id
    `, [id, platform, String(chatId), chatName, targetType, targetId])
    return this.findImBinding(platform, chatId)
  }

  async findImBinding(platform, chatId) {
    const { rows } = await this.query('SELECT * FROM im_bindings WHERE platform = $1 AND chat_id = $2', [platform, String(chatId)])
    const r = rows[0]
    if (!r) return null
    return {
      id: r.id,
      platform: r.platform,
      chatId: r.chat_id,
      chatName: r.chat_name,
      targetType: r.target_type,
      targetId: r.target_id,
      createdAt: toIso(r.created_at),
    }
  }

  async findBindingsForTarget(targetType, targetId) {
    const { rows } = await this.query('SELECT * FROM im_bindings WHERE target_type = $1 AND target_id = $2', [targetType, targetId])
    return rows.map(r => ({
      id: r.id,
      platform: r.platform,
      chatId: r.chat_id,
      chatName: r.chat_name,
      targetType: r.target_type,
      targetId: r.target_id,
      createdAt: toIso(r.created_at),
    }))
  }

  async deleteImBinding(id) {
    const res = await this.query('DELETE FROM im_bindings WHERE id = $1', [id])
    return (res.rowCount ?? res.affectedRows ?? 0) > 0
  }
}
