import { readFileSync } from 'node:fs'
import { createTeamTools } from './team-tools.js'

const MAX_BOT_HANDOFF_DEPTH = 4

export class TeamOrchestrator {
  constructor({ store, bus, agyRuntime, memory, browser = null, routines = null, log = console.log }) {
    this.store = store
    this.bus = bus
    this.agyRuntime = agyRuntime
    this.memory = memory
    this.browser = browser
    this.routines = routines
    this.imManager = null
    this.log = log

    this.channelQueues = new Map()
    this.pendingApprovals = new Map()
  }

  attachRoutines(routines) {
    this.routines = routines
  }

  attachImManager(imManager) {
    this.imManager = imManager
  }

  // ---- Team Mutations ----
  async createBot(data) {
    const bot = await this.store.createBot(data)
    this.bus.publish('team.changed', { kind: 'bot.created', bot })
    return bot
  }

  async updateBot(id, patch) {
    const bot = await this.store.updateBot(id, patch)
    if (bot) this.bus.publish('team.changed', { kind: 'bot.updated', bot })
    return bot
  }

  async deleteBot(id) {
    const ok = await this.store.deleteBot(id)
    if (ok) {
      this.agyRuntime.resetChannel('dm', id).catch(() => {})
      this.browser?.stop(id).catch(() => {})
      this.bus.publish('team.changed', { kind: 'bot.deleted', botId: id })
    }
    return ok
  }

  async createGroup(data) {
    const group = await this.store.createGroup(data)
    this.bus.publish('team.changed', { kind: 'group.created', group })
    return group
  }

  async updateGroup(id, patch) {
    const group = await this.store.updateGroup(id, patch)
    if (group) this.bus.publish('team.changed', { kind: 'group.updated', group })
    return group
  }

  async deleteGroup(id) {
    const ok = await this.store.deleteGroup(id)
    if (ok) {
      this.agyRuntime.resetChannel('group', id).catch(() => {})
      this.bus.publish('team.changed', { kind: 'group.deleted', groupId: id })
    }
    return ok
  }

  // ---- Approvals & Browser Handoffs ----
  async requestApproval({ bot, channelType, channelId, kind = 'permission', title, detail = {} }) {
    const record = await this.store.createApproval({
      botId: bot.id,
      channelType,
      channelId,
      kind,
      title,
      detail,
    })
    this.bus.publish('approval.created', { approval: record })
    this.imManager?.notifyApproval(record).catch(() => {})
    return new Promise((resolve) => {
      this.pendingApprovals.set(record.id, { resolve, record })
    })
  }

  async requestBrowserHandoff({ bot, channelType, channelId, reason }) {
    this.browser?.setTakeover(bot.id, true, reason)
    const record = await this.store.createApproval({
      botId: bot.id,
      channelType,
      channelId,
      kind: 'browser_handoff',
      title: `Browser takeover requested by ${bot.name}`,
      detail: { reason, botId: bot.id },
    })
    this.bus.publish('approval.created', { approval: record })
    this.bus.publish('browser.status', { botId: bot.id, status: this.browser?.getStatus(bot.id) })
    this.imManager?.notifyApproval(record).catch(() => {})

    const decision = await new Promise((resolve) => {
      this.pendingApprovals.set(record.id, { resolve, record })
    })
    this.browser?.setTakeover(bot.id, false, '')
    this.bus.publish('browser.status', { botId: bot.id, status: this.browser?.getStatus(bot.id) })
    return { handedBack: decision === 'approved', decision, reason }
  }

  async resolveApproval(approvalId, decision) {
    const normalized = decision === 'approve' || decision === 'approved' || decision === 'resume' ? 'approved' : 'rejected'
    const record = await this.store.resolveApproval(approvalId, normalized)
    const pending = this.pendingApprovals.get(approvalId)
    if (pending) {
      this.pendingApprovals.delete(approvalId)
      pending.resolve(normalized)
    }
    if (record) {
      this.bus.publish('approval.resolved', { approval: record })
    }
    return record
  }

  // ---- Messaging & Turn Dispatch ----
  async sendUserMessage({ channelType, channelId, content, attachments = [], senderName = 'You', imSource = null }) {
    const userMsg = await this.store.addMessage({
      channelType,
      channelId,
      senderType: 'user',
      senderId: 'user',
      senderName,
      content,
      attachments,
      status: 'done',
      imSource,
    })
    this.bus.publish('message.created', { message: userMsg })

    const targets = await this._resolveResponders(channelType, channelId, content)
    const promises = targets.map(bot => this._enqueueTurn(channelType, channelId, bot, {
      triggerMessage: userMsg,
      depth: 0,
      imSource,
    }))
    return { userMessage: userMsg, runs: Promise.all(promises) }
  }

  async sendRoutineTrigger({ routine }) {
    const sysMsg = await this.store.addMessage({
      channelType: routine.targetType,
      channelId: routine.targetId,
      senderType: 'routine',
      senderId: routine.id,
      senderName: `Routine: ${routine.name}`,
      content: routine.prompt,
      status: 'done',
    })
    this.bus.publish('message.created', { message: sysMsg })

    const targets = await this._resolveResponders(routine.targetType, routine.targetId, routine.prompt)
    const results = []
    for (const bot of targets) {
      results.push(await this._enqueueTurn(routine.targetType, routine.targetId, bot, {
        triggerMessage: sysMsg,
        depth: 0,
        isRoutine: true,
      }))
    }
    return results
  }

  async enqueueBotHandoff({ fromBot, targetType, targetId, content, depth = 1 }) {
    if (depth > MAX_BOT_HANDOFF_DEPTH) {
      this.log(`[orchestrator] Handoff depth limit reached from ${fromBot.id}`)
      return
    }
    const msg = await this.store.addMessage({
      channelType: targetType,
      channelId: targetId,
      senderType: 'bot',
      senderId: fromBot.id,
      senderName: fromBot.name,
      content,
      status: 'done',
    })
    this.bus.publish('message.created', { message: msg })

    const targets = await this._resolveResponders(targetType, targetId, content, { excludeBotId: fromBot.id })
    for (const bot of targets) {
      this._enqueueTurn(targetType, targetId, bot, {
        triggerMessage: msg,
        depth,
      }).catch(err => this.log(`[orchestrator] Handoff turn error: ${err.message}`))
    }
  }

  async cancelChannel(channelType, channelId) {
    let cancelled = 0
    if (channelType === 'dm') {
      if (this.agyRuntime.cancel(channelType, channelId, channelId)) cancelled += 1
    } else {
      const group = await this.store.getGroup(channelId)
      for (const botId of group?.memberIds || []) {
        if (this.agyRuntime.cancel(channelType, channelId, botId)) cancelled += 1
      }
    }
    return cancelled
  }

  async _resolveResponders(channelType, channelId, content, { excludeBotId = '' } = {}) {
    if (channelType === 'dm') {
      const bot = await this.store.getBot(channelId)
      return bot && bot.id !== excludeBotId ? [bot] : []
    }
    const group = await this.store.getGroup(channelId)
    if (!group) return []
    const members = (await Promise.all(group.memberIds.map(id => this.store.getBot(id))))
      .filter(b => b && b.id !== excludeBotId)
    if (!members.length) return []

    const mentioned = []
    for (const bot of members) {
      const escapedName = bot.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const escapedId = bot.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(`@(?:${escapedName}|${escapedId})(?:\\b|$|\\s|[,:：])`, 'i')
      if (re.test(content)) mentioned.push(bot)
    }
    if (mentioned.length) return mentioned

    const main = members.find(b => b.isMain)
    return [main || members[0]]
  }

  _enqueueTurn(channelType, channelId, bot, ctx) {
    const qKey = `${channelType}:${channelId}:${bot.id}`
    const prev = this.channelQueues.get(qKey) || Promise.resolve()
    const next = prev.then(() => this._runTurn(channelType, channelId, bot, ctx))
    this.channelQueues.set(qKey, next.catch(() => {}))
    return next
  }

  async _runTurn(channelType, channelId, bot, { triggerMessage, depth = 0, imSource = null, isRoutine = false }) {
    const dbSession = await this.store.getOrCreateSession(channelType, channelId, bot)
    const isFreshSession = !dbSession.acpSessionId

    const botMsg = await this.store.addMessage({
      channelType,
      channelId,
      senderType: 'bot',
      senderId: bot.id,
      senderName: bot.name,
      content: '',
      thoughts: '',
      toolCalls: [],
      status: 'streaming',
      imSource,
    })
    this.bus.publish('message.created', { message: botMsg })
    await this.store.updateSession(dbSession.id, { status: 'running' })
    this.bus.publish('session.status', { channelType, channelId, botId: bot.id, status: 'running' })

    const { tools, execute } = createTeamTools({
      bot,
      channelType,
      channelId,
      store: this.store,
      memory: this.memory,
      orchestrator: this,
      routines: this.routines,
      browser: this.browser,
    })

    let lastBroadcast = 0
    let writeChain = Promise.resolve()
    const broadcastDelta = (patch, force = false) => {
      const now = Date.now()
      if (!force && now - lastBroadcast < 80) return
      lastBroadcast = now
      writeChain = writeChain.then(async () => {
        const updated = await this.store.updateMessage(botMsg.id, patch)
        if (!updated) return
        this.bus.publish('message.updated', { message: updated })
        this.imManager?.onStreamUpdate(channelType, channelId, updated, { imSource }).catch(() => {})
      }).catch(() => {})
    }

    try {
      const acpSession = await this.agyRuntime.ensureSession({
        channelType,
        channelId,
        bot,
        dbSession,
        tools,
        onToolCall: (name, args) => execute(name, args),
        onPermissionRequest: async ({ toolCall }) => {
          return this.requestApproval({
            bot,
            channelType,
            channelId,
            kind: 'permission',
            title: toolCall?.title || toolCall?.name || 'Tool permission request',
            detail: toolCall || {},
          })
        },
      })

      if (acpSession.acpSessionId && acpSession.acpSessionId !== dbSession.acpSessionId) {
        await this.store.updateSession(dbSession.id, { acpSessionId: acpSession.acpSessionId })
      }

      const promptBlocks = await this._buildPromptBlocks({
        bot,
        channelType,
        channelId,
        triggerMessage,
        isFreshSession,
        isRoutine,
      })

      const result = await acpSession.prompt(promptBlocks, {
        onText: (_delta, fullText) => broadcastDelta({ content: fullText }),
        onThought: (_delta, fullThoughts) => broadcastDelta({ thoughts: fullThoughts }),
        onToolCall: (_call, allCalls) => broadcastDelta({ toolCalls: allCalls }, true),
      })

      await writeChain
      const finalMsg = await this.store.updateMessage(botMsg.id, {
        content: result.text || '(No response)',
        thoughts: result.thoughts || '',
        toolCalls: result.toolCalls || [],
        status: result.stopReason === 'cancelled' ? 'cancelled' : 'done',
      })
      this.bus.publish('message.updated', { message: finalMsg })
      await this.store.updateSession(dbSession.id, { status: 'idle', acpSessionId: acpSession.acpSessionId })
      this.bus.publish('session.status', { channelType, channelId, botId: bot.id, status: 'idle' })

      await this.imManager?.onMessageFinal(channelType, channelId, finalMsg, { imSource })

      if (channelType === 'group' && finalMsg.content && depth < MAX_BOT_HANDOFF_DEPTH) {
        const mentioned = await this._resolveResponders('group', channelId, finalMsg.content, { excludeBotId: bot.id })
        const group = await this.store.getGroup(channelId)
        const explicit = mentioned.filter((b) => {
          const re = new RegExp(`@(?:${b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${b.id})`, 'i')
          return re.test(finalMsg.content)
        })
        if (group && explicit.length) {
          for (const nextBot of explicit) {
            this._enqueueTurn('group', channelId, nextBot, {
              triggerMessage: finalMsg,
              depth: depth + 1,
            }).catch(err => this.log(`[orchestrator] Group @mention follow-up error: ${err.message}`))
          }
        }
      }

      return finalMsg
    } catch (err) {
      await writeChain
      const errMsg = await this.store.updateMessage(botMsg.id, {
        content: `Error: ${err.message}`,
        status: 'error',
      })
      this.bus.publish('message.updated', { message: errMsg })
      await this.store.updateSession(dbSession.id, { status: 'error' })
      this.bus.publish('session.status', { channelType, channelId, botId: bot.id, status: 'error', error: err.message })
      await this.imManager?.onMessageFinal(channelType, channelId, errMsg, { imSource })
      return errMsg
    }
  }

  async _buildPromptBlocks({ bot, channelType, channelId, triggerMessage, isFreshSession, isRoutine }) {
    const parts = []
    if (isFreshSession) {
      parts.push('[System Context — Gemini Bot Identity]')
      parts.push(`Name: ${bot.name} (id: ${bot.id})`)
      if (bot.role) parts.push(`Role: ${bot.role}`)
      if (bot.persona) parts.push(`Persona:\n${bot.persona}`)
      parts.push(`Workspace directory: ${bot.workspaceDir}`)
      const memText = await this.memory.getContextForBot(bot)
      if (memText) parts.push(memText)
      if (channelType === 'group') {
        const group = await this.store.getGroup(channelId)
        const members = (await Promise.all((group?.memberIds || []).map(id => this.store.getBot(id)))).filter(Boolean)
        parts.push(`You are participating in group chat "${group?.name || channelId}" (id: ${channelId}).`)
        parts.push(`Group members: ${members.map(m => `${m.name} (@${m.id})`).join(', ')}.`)
        parts.push('To hand off work to another bot in this group, @mention them or use team MCP tools.')
      }
      parts.push('---')
    }

    if (isRoutine) {
      parts.push(`[Scheduled Routine Trigger — ${triggerMessage.senderName}]`)
    } else if (triggerMessage.senderType === 'bot') {
      parts.push(`[Message from teammate ${triggerMessage.senderName} (@${triggerMessage.senderId})]`)
    } else if (channelType === 'group') {
      parts.push(`[${triggerMessage.senderName}]`)
    }
    parts.push(triggerMessage.content || '')

    const blocks = [{ type: 'text', text: parts.join('\n') }]

    for (const att of triggerMessage.attachments || []) {
      if (att.path && att.mimeType?.startsWith('image/')) {
        try {
          const data = readFileSync(att.path).toString('base64')
          blocks.push({ type: 'image', mimeType: att.mimeType, data })
        } catch {}
      } else if (att.path) {
        blocks.push({ type: 'text', text: `[Attached file: ${att.name || att.path} at ${att.path}]` })
      }
    }

    return blocks
  }
}
