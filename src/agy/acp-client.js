import { spawn, execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { JsonRpcPeer } from './jsonrpc.js'
import { lineSplitter } from './lines.js'
import { LoopbackMcp } from './mcp.js'

const execFileAsync = promisify(execFile)
const MCP_STDIO_PATH = fileURLToPath(new URL('./mcp-stdio.js', import.meta.url))

const STRIP_ENV_KEYS = new Set([
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'DEEPSEEK_API_KEY',
  'ELECTRON_RUN_AS_NODE',
])

export function buildAgyEnv(extra = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    if (STRIP_ENV_KEYS.has(k)) continue
    env[k] = v
  }
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]']
  for (const key of ['NO_PROXY', 'no_proxy']) {
    const existing = (env[key] || '').split(',').map(s => s.trim()).filter(Boolean)
    for (const host of loopback) {
      if (!existing.includes(host)) existing.push(host)
    }
    env[key] = existing.join(',')
  }
  env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'
  env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true'
  return { ...env, ...extra }
}

export function detectAgyAuth(profileDir = '') {
  const root = profileDir || resolve(homedir(), '.gemini')
  const candidates = [
    resolve(root, 'antigravity-cli', 'antigravity-oauth-token'),
    resolve(root, 'antigravity-acp', 'acp_token.json'),
  ]
  for (const file of candidates) {
    if (existsSync(file)) {
      try {
        const text = readFileSync(file, 'utf8')
        if (text.includes('refresh_token') || text.includes('token')) {
          return { signedIn: true, tokenFile: file }
        }
      } catch {}
    }
  }
  return { signedIn: false, tokenFile: '' }
}

export function mapModeToAgy(mode) {
  switch (mode) {
    case 'read-only':
    case 'plan':
    case 'default':
      return 'default'
    case 'auto':
      return 'auto'
    case 'yolo':
    case 'danger-full-access':
    case 'workspace-write':
    case 'accept-edits':
    default:
      return 'accept-edits'
  }
}

function extractTextFromContent(block) {
  if (!block) return ''
  if (typeof block === 'string') return block
  if (typeof block.text === 'string') return block.text
  if (block.content) return extractTextFromContent(block.content)
  if (Array.isArray(block)) return block.map(extractTextFromContent).join('')
  return ''
}

export class AgyAcpSession {
  constructor({
    agyBin = 'agy',
    cwd,
    profileDir = '',
    model = '',
    effort = 'medium',
    mode = 'accept-edits',
    tools = [],
    onToolCall = null,
    onPermissionRequest = null,
    log = () => {},
  }) {
    this.agyBin = agyBin
    this.cwd = cwd
    this.profileDir = profileDir
    this.model = model
    this.effort = effort
    this.mode = mode
    this.tools = tools
    this.onToolCall = onToolCall
    this.onPermissionRequest = onPermissionRequest
    this.log = log

    this.proc = null
    this.peer = null
    this.mcp = null
    this.acpSessionId = ''
    this.capabilities = {}
    this.availableModels = []
    this.stderrTail = ''
    this.activeTurn = null
    this.closed = false
  }

  isAlive() {
    return Boolean(!this.closed && this.proc && this.proc.exitCode === null && !this.proc.killed)
  }

  async start({ resumeSessionId = '' } = {}) {
    if (this.isAlive() && this.acpSessionId) return this.acpSessionId
    mkdirSync(this.cwd, { recursive: true })

    if (this.tools.length > 0 && this.onToolCall) {
      const normalizedTools = this.tools.map(t => ({
        name: t.name,
        description: t.description || '',
        parameters: t.parameters || t.inputSchema || { type: 'object', properties: {} },
      }))
      this.mcp = new LoopbackMcp(
        normalizedTools,
        async ({ name, arguments: toolArgs }) => {
          const result = await this.onToolCall(name, toolArgs)
          if (typeof result === 'string') {
            return { text: result, isError: false }
          }
          if (result && typeof result === 'object' && ('text' in result || 'isError' in result)) {
            return result
          }
          return { text: JSON.stringify(result ?? { ok: true }, null, 2), isError: false }
        },
        { schemaBudget: 13_500 },
      )
      await this.mcp.listen()
    }

    const args = ['acp']
    if (this.profileDir) {
      args.push('--gemini-dir', this.profileDir, '--app-data-dir', 'antigravity-acp')
    }

    const proc = spawn(this.agyBin, args, {
      cwd: this.cwd,
      env: buildAgyEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.proc = proc
    this.stderrTail = ''

    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (chunk) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-8000)
    })

    const peer = new JsonRpcPeer((msg) => {
      if (proc.stdin.writable) proc.stdin.write(JSON.stringify(msg) + '\n')
    })
    peer.notificationHandler = (method, params) => this._handleNotification(method, params)
    peer.requestHandler = (method, params) => this._handleRequest(method, params)
    this.peer = peer

    const onChunk = lineSplitter(line => peer.handleLine(line))
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', onChunk)

    proc.once('exit', (code, signal) => {
      peer.close(new Error(`agy acp exited (code=${code}, signal=${signal})${this.stderrTail ? `: ${this.stderrTail.slice(-400)}` : ''}`))
      if (this.activeTurn) {
        const turn = this.activeTurn
        this.activeTurn = null
        turn.reject(new Error(`agy acp exited mid-turn (code=${code})`))
      }
    })

    const init = await peer.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        session: { compaction: {} },
      },
      clientInfo: { name: 'gemini-bot', version: '0.1.0' },
    }, { timeout: 30_000 })

    this.capabilities = init?.agentCapabilities || {}
    const mcpServers = this._buildMcpServers()

    let sessionResp = null
    if (resumeSessionId) {
      try {
        sessionResp = await peer.request('session/load', {
          sessionId: resumeSessionId,
          cwd: this.cwd,
          mcpServers,
        }, { timeout: 30_000 })
        this.acpSessionId = sessionResp?.sessionId || resumeSessionId
      } catch (err) {
        this.log(`session/load failed (${err.message}); creating new session`)
      }
    }

    if (!this.acpSessionId) {
      sessionResp = await peer.request('session/new', {
        cwd: this.cwd,
        mcpServers,
      }, { timeout: 30_000 })
      this.acpSessionId = sessionResp?.sessionId || ''
    }

    if (Array.isArray(sessionResp?.models?.availableModels)) {
      this.availableModels = sessionResp.models.availableModels
    }

    await this._applySessionConfig()
    return this.acpSessionId
  }

  _buildMcpServers() {
    if (!this.mcp) return []
    const mcpCaps = this.capabilities?.mcpCapabilities || {}
    if (mcpCaps.http) {
      return [{
        type: 'http',
        name: 'geminibot',
        url: this.mcp.url,
        headers: [{ name: 'Authorization', value: `Bearer ${this.mcp.token}` }],
      }]
    }
    return [{
      name: 'geminibot',
      command: process.execPath,
      args: [MCP_STDIO_PATH],
      env: [
        { name: 'DSBOT_MCP_URL', value: this.mcp.url },
        { name: 'DSBOT_MCP_TOKEN', value: this.mcp.token },
      ],
    }]
  }

  async _applySessionConfig() {
    if (!this.peer || !this.acpSessionId) return
    const agyMode = mapModeToAgy(this.mode)
    const setOpt = async (configId, value, legacyMethod, legacyParams) => {
      if (!value) return
      try {
        await this.peer.request('session/set_config_option', {
          sessionId: this.acpSessionId,
          configId,
          value,
        }, { timeout: 10_000 })
      } catch {
        if (legacyMethod) {
          try {
            await this.peer.request(legacyMethod, { sessionId: this.acpSessionId, ...legacyParams }, { timeout: 10_000 })
          } catch {}
        }
      }
    }
    await setOpt('mode', agyMode, 'session/set_mode', { modeId: agyMode })
    if (this.model) {
      await setOpt('model', this.model, 'session/set_model', { modelId: this.model })
    }
    if (this.effort) {
      await setOpt('thought_level', this.effort)
    }
  }

  async prompt(promptBlocks, { onText, onThought, onToolCall, onUsage } = {}) {
    if (!this.isAlive() || !this.acpSessionId) {
      throw new Error('ACP session is not running')
    }
    if (this.activeTurn) {
      throw new Error('A turn is already in progress on this session')
    }

    const blocks = typeof promptBlocks === 'string'
      ? [{ type: 'text', text: promptBlocks }]
      : promptBlocks

    let text = ''
    let thoughts = ''
    const toolCalls = new Map()
    let usage = null

    const turnPromise = new Promise((resolvePromise, rejectPromise) => {
      this.activeTurn = {
        resolve: resolvePromise,
        reject: rejectPromise,
        onUpdate: (update) => {
          const kind = update?.sessionUpdate || update?.type || ''
          if (kind === 'agent_message_chunk' || kind === 'message_chunk') {
            const delta = extractTextFromContent(update.content ?? update.text ?? update.delta)
            if (delta) {
              text += delta
              onText?.(delta, text)
            }
          } else if (kind === 'agent_thought_chunk' || kind === 'thought_chunk') {
            const delta = extractTextFromContent(update.content ?? update.text ?? update.delta)
            if (delta) {
              thoughts += delta
              onThought?.(delta, thoughts)
            }
          } else if (kind === 'tool_call' || kind === 'tool_call_update') {
            const callId = update.toolCallId || update.id || `tc-${toolCalls.size + 1}`
            const prev = toolCalls.get(callId) || { id: callId, name: '', title: '', status: 'running', input: null, output: '' }
            const next = {
              id: callId,
              name: update.name || update.title || prev.name || 'tool',
              title: update.title || update.name || prev.title || 'tool',
              status: update.status || prev.status,
              input: update.rawInput ?? update.input ?? prev.input,
              output: update.rawOutput !== undefined
                ? (typeof update.rawOutput === 'string' ? update.rawOutput : JSON.stringify(update.rawOutput))
                : (update.content ? extractTextFromContent(update.content) : prev.output),
            }
            toolCalls.set(callId, next)
            onToolCall?.(next, Array.from(toolCalls.values()))
          } else if (kind === 'usage_update') {
            usage = update.usage || update
            onUsage?.(usage)
          }
        },
      }
    })

    const rpcPromise = this.peer.request('session/prompt', {
      sessionId: this.acpSessionId,
      prompt: blocks,
    }, { timeout: 0 })

    rpcPromise.then((res) => {
      const turn = this.activeTurn
      this.activeTurn = null
      if (!text && res?.content) {
        text = extractTextFromContent(res.content)
      }
      turn?.resolve({
        text,
        thoughts,
        toolCalls: Array.from(toolCalls.values()),
        usage: res?.usage || usage,
        stopReason: res?.stopReason || 'end_turn',
      })
    }, (err) => {
      const turn = this.activeTurn
      this.activeTurn = null
      turn?.reject(err)
    })

    return turnPromise
  }

  cancel() {
    if (!this.peer || !this.acpSessionId) return
    try {
      this.peer.notify('session/cancel', { sessionId: this.acpSessionId })
    } catch {}
  }

  _handleNotification(method, params) {
    if (method === 'session/update' && this.activeTurn) {
      this.activeTurn.onUpdate(params?.update || params)
    }
  }

  async _handleRequest(method, params) {
    if (method === 'session/request_permission') {
      const options = Array.isArray(params?.options) ? params.options : []
      const allowOpt = options.find(o => o.kind === 'allow_once' || o.kind === 'allow_always') || options[0]
      const rejectOpt = options.find(o => o.kind === 'reject_once' || o.kind === 'reject_always') || options[options.length - 1]
      const toolTitle = String(params?.toolCall?.title || params?.toolCall?.name || '')
      const isOwnMcp = toolTitle.includes('geminibot') || this.tools.some(t => toolTitle.includes(t.name))

      // Auto-approve our own team MCP tools, or when running in yolo / danger-full-access / accept-edits mode
      if (isOwnMcp || this.mode === 'yolo' || this.mode === 'danger-full-access' || this.mode === 'auto') {
        return { outcome: { outcome: 'selected', optionId: allowOpt?.optionId || 'allow_once' } }
      }

      if (this.onPermissionRequest) {
        const decision = await this.onPermissionRequest({
          toolCall: params?.toolCall || {},
          options,
        })
        if (decision === 'approved') {
          return { outcome: { outcome: 'selected', optionId: allowOpt?.optionId || 'allow_once' } }
        }
        return { outcome: { outcome: 'selected', optionId: rejectOpt?.optionId || 'reject_once' } }
      }

      return { outcome: { outcome: 'selected', optionId: allowOpt?.optionId || 'allow_once' } }
    }
    throw new Error(`Unsupported client request: ${method}`)
  }

  async close() {
    this.closed = true
    if (this.peer && this.acpSessionId && this.capabilities?.sessionCapabilities?.close) {
      try {
        await this.peer.request('session/close', { sessionId: this.acpSessionId }, { timeout: 2000 })
      } catch {}
    }
    if (this.mcp) {
      try { this.mcp.close() } catch {}
      this.mcp = null
    }
    if (this.proc && this.proc.exitCode === null) {
      try { this.proc.kill('SIGTERM') } catch {}
      setTimeout(() => {
        if (this.proc && this.proc.exitCode === null) {
          try { this.proc.kill('SIGKILL') } catch {}
        }
      }, 2000).unref()
    }
    this.peer = null
    this.proc = null
  }
}

export async function runAgyCommand(agyBin, args, { timeoutMs = 15_000, cwd = process.cwd() } = {}) {
  const { stdout, stderr } = await execFileAsync(agyBin, args, {
    cwd,
    env: buildAgyEnv(),
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  })
  return { stdout: String(stdout || ''), stderr: String(stderr || '') }
}

export async function probeAgyModels(agyBin) {
  try {
    const { stdout } = await runAgyCommand(agyBin, ['models'], { timeoutMs: 12_000 })
    const models = []
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#') || line.startsWith('─') || /^(model|fetching)\b/i.test(line)) continue
      const token = line.split(/\s+/)[0].replace(/^[*•-]\s*/, '')
      if (/^[a-z0-9][a-z0-9._:/-]{2,}$/i.test(token) && token.includes('-')) {
        if (!models.includes(token)) models.push(token)
      }
    }
    return models
  } catch {
    return []
  }
}

export async function probeAgyQuota(agyBin) {
  try {
    const { stdout } = await runAgyCommand(agyBin, ['usage', '--json'], { timeoutMs: 15_000 })
    return { ok: true, data: JSON.parse(stdout) }
  } catch {
    try {
      const { stdout } = await runAgyCommand(agyBin, ['-p', '/usage', '--output-format', 'json'], { timeoutMs: 20_000 })
      return { ok: true, data: JSON.parse(stdout) }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  }
}

export async function runAgyEphemeralPrompt(agyBin, prompt, { model = '', timeoutMs = 90_000 } = {}) {
  const tempDir = resolve(tmpdir(), `geminibot-ephemeral-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
  mkdirSync(tempDir, { recursive: true })
  try {
    const args = ['-p', prompt, '--output-format', 'json', '--mode', 'plan']
    if (model) args.push('--model', model)
    const { stdout } = await runAgyCommand(agyBin, args, { timeoutMs, cwd: tempDir })
    try {
      const parsed = JSON.parse(stdout.trim())
      if (typeof parsed.response === 'string') return parsed.response
    } catch {}
    return stdout.trim()
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}
