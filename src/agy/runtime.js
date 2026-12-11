import { AgyAcpSession, detectAgyAuth, probeAgyModels, probeAgyQuota, runAgyCommand, runAgyEphemeralPrompt } from './acp-client.js'

export class AgyRuntime {
  constructor({ config, log = console.log }) {
    this.config = config
    this.log = log
    this.sessions = new Map() // key: `${channelType}:${channelId}:${botId}` -> AgyAcpSession
    this.cachedModels = []
    this.cachedVersion = ''
    this.cachedQuota = null
  }

  _key(channelType, channelId, botId) {
    return `${channelType}:${channelId}:${botId}`
  }

  async getStatus() {
    const auth = detectAgyAuth()
    let version = this.cachedVersion
    if (!version) {
      try {
        const { stdout } = await runAgyCommand(this.config.agyBin, ['--version'], { timeoutMs: 5000 })
        version = stdout.trim()
        this.cachedVersion = version
      } catch {
        version = ''
      }
    }
    return {
      agyBin: this.config.agyBin,
      installed: Boolean(version),
      version,
      signedIn: auth.signedIn,
      tokenFile: auth.tokenFile,
      activeSessions: this.sessions.size,
      models: this.cachedModels,
      quota: this.cachedQuota,
    }
  }

  async refreshModels() {
    const models = await probeAgyModels(this.config.agyBin)
    if (models.length) this.cachedModels = models
    return this.cachedModels
  }

  async refreshQuota() {
    this.cachedQuota = await probeAgyQuota(this.config.agyBin)
    return this.cachedQuota
  }

  async ensureSession({ channelType, channelId, bot, dbSession, tools, onToolCall, onPermissionRequest }) {
    const key = this._key(channelType, channelId, bot.id)
    const existing = this.sessions.get(key)
    if (existing && existing.isAlive()) {
      // Restart if model/mode/effort/cwd changed
      if (existing.model === bot.model && existing.effort === bot.effort && existing.mode === bot.mode && existing.cwd === bot.workspaceDir) {
        return existing
      }
      await existing.close()
      this.sessions.delete(key)
    }

    const client = new AgyAcpSession({
      agyBin: this.config.agyBin,
      cwd: bot.workspaceDir,
      profileDir: bot.profileDir || '',
      model: bot.model || this.config.defaultModel,
      effort: bot.effort || this.config.defaultEffort,
      mode: bot.mode || this.config.defaultMode,
      tools,
      onToolCall,
      onPermissionRequest,
      log: (msg) => this.log(`[agy:${bot.id}] ${msg}`),
    })

    await client.start({ resumeSessionId: dbSession?.acpSessionId || '' })
    if (client.availableModels.length && !this.cachedModels.length) {
      this.cachedModels = client.availableModels.map(m => (typeof m === 'string' ? m : m.modelId || m.id)).filter(Boolean)
    }
    this.sessions.set(key, client)
    return client
  }

  cancel(channelType, channelId, botId) {
    const key = this._key(channelType, channelId, botId)
    const session = this.sessions.get(key)
    if (session) {
      session.cancel()
      return true
    }
    return false
  }

  async resetChannel(channelType, channelId) {
    const prefix = `${channelType}:${channelId}:`
    for (const [key, session] of this.sessions.entries()) {
      if (key.startsWith(prefix)) {
        await session.close()
        this.sessions.delete(key)
      }
    }
  }

  async askEphemeral(prompt, { model = '' } = {}) {
    return runAgyEphemeralPrompt(this.config.agyBin, prompt, { model: model || this.config.defaultModel })
  }

  async shutdown() {
    const all = Array.from(this.sessions.values())
    this.sessions.clear()
    await Promise.allSettled(all.map(s => s.close()))
  }
}
