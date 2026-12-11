import { mkdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { extname, resolve } from 'node:path'
import telegramAdapter from './platforms/telegram.js'
import feishuAdapter from './platforms/feishu.js'

const DEFAULT_ADAPTERS = {
  telegram: telegramAdapter,
  feishu: feishuAdapter,
}

function parseAllowlist(raw) {
  if (!raw) return []
  return String(raw)
    .split(/[\s,;]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

export class ImManager {
  constructor({ store, bus, orchestrator, uploadsDir, adapters = DEFAULT_ADAPTERS, fetchImpl = globalThis.fetch, log = console.log }) {
    this.store = store
    this.bus = bus
    this.orchestrator = orchestrator
    this.uploadsDir = uploadsDir
    this.adapters = adapters
    this.fetchImpl = fetchImpl
    this.log = log

    this.live = new Map()
    this.streamMessages = new Map()
  }

  _env() {
    return {
      fetch: this.fetchImpl,
      log: {
        info: (...a) => this.log('[im]', ...a),
        warn: (...a) => this.log('[im:warn]', ...a),
        error: (...a) => this.log('[im:err]', ...a),
      },
    }
  }

  async startAll() {
    const channels = await this.store.listImChannels()
    for (const ch of channels) {
      if (ch.enabled) {
        await this.connect(ch.id, ch.config).catch(err => {
          this.log(`[im:${ch.id}] startup connect error: ${err.message}`)
        })
      }
    }
  }

  async stopAll() {
    for (const platform of Array.from(this.live.keys())) {
      await this.disconnect(platform)
    }
  }

  async listChannels() {
    const channels = await this.store.listImChannels()
    return channels.map((ch) => {
      const active = this.live.get(ch.id)
      return {
        ...ch,
        connected: active?.status === 'ready',
        account: active?.account || null,
      }
    })
  }

  async testConnection(platform, config) {
    const adapter = this.adapters[platform]
    if (!adapter) throw new Error(`Unsupported IM platform: ${platform}`)
    return adapter.check(config, this._env())
  }

  async saveAndApply(platform, { enabled, config }) {
    const adapter = this.adapters[platform]
    if (!adapter) throw new Error(`Unsupported IM platform: ${platform}`)

    await this.disconnect(platform)
    await this.store.saveImChannel(platform, {
      enabled: Boolean(enabled),
      config: config || {},
      status: enabled ? 'connecting' : 'disconnected',
      statusDetail: '',
    })

    if (enabled) {
      await this.connect(platform, config || {})
    }
    const list = await this.listChannels()
    const updated = list.find(c => c.id === platform)
    this.bus.publish('im.changed', { channel: updated })
    return updated
  }

  async connect(platform, config) {
    const adapter = this.adapters[platform]
    if (!adapter) throw new Error(`Unsupported IM platform: ${platform}`)
    await this.disconnect(platform)

    const entry = { conn: null, config, status: 'connecting', account: null }
    this.live.set(platform, entry)

    const conn = adapter.connect(config, this._env(), {
      onStatus: (st) => {
        entry.status = st.state || 'disconnected'
        if (st.account) entry.account = st.account
        const detail = st.error || st.account?.name || ''
        this.store.saveImChannel(platform, { status: entry.status, statusDetail: detail })
          .then(() => this.listChannels())
          .then(list => this.bus.publish('im.changed', { channel: list.find(c => c.id === platform) }))
          .catch(() => {})
      },
      onMessage: async (incoming) => {
        await this._handleIncomingMessage(platform, entry, incoming)
      },
      onAction: async (action) => {
        await this._handleIncomingAction(platform, entry, action)
      },
    })
    entry.conn = conn
  }

  async disconnect(platform) {
    const entry = this.live.get(platform)
    if (entry?.conn) {
      try { entry.conn.stop?.() } catch {}
    }
    this.live.delete(platform)
    await this.store.saveImChannel(platform, { status: 'disconnected', statusDetail: '' }).catch(() => {})
  }

  async _handleIncomingMessage(platform, entry, incoming) {
    const allowlist = parseAllowlist(entry.config?.allowedUserIds)
    const senderId = String(incoming.sender?.id || '')
    if (allowlist.length > 0 && !allowlist.includes(senderId)) {
      this.log(`[im:${platform}] ignored message from unauthorized sender ${senderId}`)
      return
    }

    const chat = incoming.chat
    const text = String(incoming.text || '').trim()

    if (chat.kind === 'group' && !incoming.mentioned && !text.startsWith('/')) {
      return
    }

    if (text.startsWith('/')) {
      const handled = await this._handleSlashCommand(platform, entry, chat, text)
      if (handled) return
    }

    let binding = await this.store.findImBinding(platform, chat.key)
    if (!binding) {
      const main = await this.store.getMainBot()
      binding = await this.store.upsertImBinding({
        platform,
        chatId: chat.key,
        chatName: chat.title || chat.key,
        targetType: 'dm',
        targetId: main.id,
      })
      this.bus.publish('im.changed', { binding })
    }

    const attachments = this._persistAttachments(incoming)
    entry.conn?.typing?.(chat)

    await this.orchestrator.sendUserMessage({
      channelType: binding.targetType,
      channelId: binding.targetId,
      content: text || (attachments.length ? '[Sent attachment]' : ''),
      attachments,
      senderName: `${incoming.sender?.name || senderId || 'User'} (${platform})`,
      imSource: { platform, chat, senderId, messageId: incoming.messageId },
    })
  }

  async _handleSlashCommand(platform, entry, chat, text) {
    const [rawCmd, ...rest] = text.split(/\s+/)
    const cmd = rawCmd.toLowerCase().replace(/@.*$/, '')
    const arg = rest.join(' ').trim()
    const reply = async (msg) => {
      await entry.conn?.send?.(chat, { text: msg })
    }

    if (cmd === '/team' || cmd === '/bots') {
      const bots = await this.store.listBots()
      const groups = await this.store.listGroups()
      const lines = [
        '**Bots:**',
        ...bots.map(b => `- \`${b.id}\` ${b.avatar} **${b.name}**${b.role ? ` — ${b.role}` : ''}`),
        '',
        '**Groups:**',
        ...(groups.length ? groups.map(g => `- \`group:${g.id}\` ${g.avatar} **${g.name}** (${g.memberIds.join(', ')})`) : ['- (none)']),
        '',
        'Switch target with `/use <bot_id>` or `/use group:<group_id>`.',
      ]
      await reply(lines.join('\n'))
      return true
    }

    if (cmd === '/use') {
      if (!arg) {
        await reply('Usage: `/use <bot_id>` or `/use group:<group_id>`')
        return true
      }
      if (arg.startsWith('group:')) {
        const gid = arg.slice('group:'.length).trim()
        const group = await this.store.getGroup(gid)
        if (!group) {
          await reply(`Group not found: \`${gid}\``)
          return true
        }
        await this.store.upsertImBinding({ platform, chatId: chat.key, chatName: chat.title || chat.key, targetType: 'group', targetId: group.id })
        await reply(`Bound this chat to group **${group.name}** (\`${group.id}\`).`)
        return true
      }
      const bot = (await this.store.getBot(arg)) || (await this.store.getBotByName(arg))
      if (!bot) {
        await reply(`Bot not found: \`${arg}\`. Run \`/team\` to list available bots.`)
        return true
      }
      await this.store.upsertImBinding({ platform, chatId: chat.key, chatName: chat.title || chat.key, targetType: 'dm', targetId: bot.id })
      await reply(`Bound this chat to **${bot.name}** (\`${bot.id}\`).`)
      return true
    }

    if (cmd === '/new' || cmd === '/reset') {
      const binding = await this.store.findImBinding(platform, chat.key)
      if (binding) {
        await this.store.resetChannelSessions(binding.targetType, binding.targetId)
        await this.orchestrator.agyRuntime.resetChannel(binding.targetType, binding.targetId)
      }
      await reply('Started a fresh session.')
      return true
    }

    if (cmd === '/stop' || cmd === '/cancel') {
      const binding = await this.store.findImBinding(platform, chat.key)
      if (binding) {
        await this.orchestrator.cancelChannel(binding.targetType, binding.targetId)
      }
      await reply('Cancelled active run.')
      return true
    }

    if (cmd === '/status') {
      const binding = await this.store.findImBinding(platform, chat.key)
      const target = binding ? `${binding.targetType}:${binding.targetId}` : 'dm:chief (default)'
      await reply(`Gemini Bot (${platform})\nTarget: \`${target}\`\nYour ID: \`${chat.key}\``)
      return true
    }

    return false
  }

  async _handleIncomingAction(platform, entry, action) {
    const allowlist = parseAllowlist(entry.config?.allowedUserIds)
    const senderId = String(action.sender?.id || '')
    if (allowlist.length > 0 && !allowlist.includes(senderId)) return

    const data = String(action.data || '')
    if (data.startsWith('approve:') || data.startsWith('reject:')) {
      const [verb, approvalId] = data.split(':')
      const resolved = await this.orchestrator.resolveApproval(approvalId, verb)
      const label = verb === 'approve' ? 'Approved / Resumed' : 'Rejected'
      await entry.conn?.send?.(action.chat, {
        text: resolved ? `${label}: ${resolved.title}` : `Action recorded (${label}).`,
      }).catch(() => {})
    }
  }

  async onStreamUpdate(channelType, channelId, message, { imSource } = {}) {
    if (!message.content || message.status !== 'streaming') return
    const target = await this._resolveDeliveryTarget(channelType, channelId, imSource)
    if (!target) return
    const { entry, chat, platform } = target
    if (!entry.conn?.edit) return

    const existing = this.streamMessages.get(message.id)
    const now = Date.now()
    const prefix = channelType === 'group' ? `**${message.senderName}:**\n` : ''
    const preview = `${prefix}${message.content}`.slice(0, 3800)

    if (!existing) {
      if (message.content.length < 20) return
      const state = { platform, chat, messageId: null, lastEditAt: now, lastText: preview, pending: true }
      this.streamMessages.set(message.id, state)
      try {
        const sent = await entry.conn.send(chat, { text: `${preview} ▍` })
        state.messageId = sent?.messageId || null
        state.pending = false
      } catch {
        this.streamMessages.delete(message.id)
      }
      return
    }

    if (existing.pending || !existing.messageId) return
    if (now - existing.lastEditAt < 1200 || preview === existing.lastText) return
    existing.lastEditAt = now
    existing.lastText = preview
    await entry.conn.edit(chat, existing.messageId, { text: `${preview} ▍`, sentLength: preview.length }).catch(() => {})
  }

  async onMessageFinal(channelType, channelId, message, { imSource } = {}) {
    const targets = await this._resolveAllDeliveryTargets(channelType, channelId, imSource)
    const prefix = channelType === 'group' ? `**${message.senderName}:**\n` : ''
    const finalText = `${prefix}${message.content || '(Empty response)'}`

    const streamed = this.streamMessages.get(message.id)
    this.streamMessages.delete(message.id)

    for (const { platform, entry, chat } of targets) {
      try {
        if (streamed && streamed.platform === platform && streamed.chat.key === chat.key && streamed.messageId && entry.conn?.edit && finalText.length <= 3900) {
          await entry.conn.edit(chat, streamed.messageId, { text: finalText, sentLength: finalText.length })
        } else {
          await entry.conn.send(chat, { text: finalText })
        }
      } catch (err) {
        this.log(`[im:${platform}] send failed: ${err.message}`)
      }
    }
  }

  async notifyApproval(approval) {
    const targets = await this._resolveAllDeliveryTargets(approval.channelType, approval.channelId, null)
    const buttons = approval.kind === 'browser_handoff'
      ? [
          { label: 'Done (Resume Bot)', data: `approve:${approval.id}` },
          { label: 'Cancel', data: `reject:${approval.id}` },
        ]
      : [
          { label: 'Approve', data: `approve:${approval.id}` },
          { label: 'Reject', data: `reject:${approval.id}` },
        ]
    const detailText = approval.detail?.reason || approval.detail?.title || ''
    const text = `**${approval.title}**${detailText ? `\n${detailText}` : ''}`
    for (const { entry, chat } of targets) {
      await entry.conn?.send?.(chat, { text, buttons }).catch(() => {})
    }
  }

  async _resolveDeliveryTarget(channelType, channelId, imSource) {
    if (imSource?.platform && imSource?.chat) {
      const entry = this.live.get(imSource.platform)
      if (entry?.conn) return { platform: imSource.platform, entry, chat: imSource.chat }
    }
    const all = await this._resolveAllDeliveryTargets(channelType, channelId, null)
    return all[0] || null
  }

  async _resolveAllDeliveryTargets(channelType, channelId, imSource) {
    const list = []
    const seen = new Set()
    if (imSource?.platform && imSource?.chat) {
      const entry = this.live.get(imSource.platform)
      if (entry?.conn) {
        const key = `${imSource.platform}:${imSource.chat.key}`
        seen.add(key)
        list.push({ platform: imSource.platform, entry, chat: imSource.chat })
      }
    }
    const bindings = await this.store.findBindingsForTarget(channelType, channelId)
    for (const b of bindings) {
      const key = `${b.platform}:${b.chatId}`
      if (seen.has(key)) continue
      const entry = this.live.get(b.platform)
      if (entry?.conn) {
        seen.add(key)
        list.push({ platform: b.platform, entry, chat: { key: b.chatId, kind: 'direct', title: b.chatName } })
      }
    }
    return list
  }

  _persistAttachments(incoming) {
    const results = []
    mkdirSync(this.uploadsDir, { recursive: true })
    for (const img of incoming.images || []) {
      const bytes = Buffer.isBuffer(img.data) ? img.data : Buffer.from(img.data || [])
      if (!bytes.length) continue
      const ext = extname(img.name || '') || '.png'
      const filename = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
      const fullPath = resolve(this.uploadsDir, filename)
      writeFileSync(fullPath, bytes)
      results.push({ name: img.name || filename, mimeType: img.mediaType || 'image/png', path: fullPath, size: bytes.length })
    }
    for (const f of incoming.files || []) {
      const bytes = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data || [])
      if (!bytes.length) continue
      const ext = extname(f.name || '') || '.bin'
      const filename = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
      const fullPath = resolve(this.uploadsDir, filename)
      writeFileSync(fullPath, bytes)
      results.push({ name: f.name || filename, mimeType: f.mediaType || 'application/octet-stream', path: fullPath, size: bytes.length })
    }
    return results
  }
}
