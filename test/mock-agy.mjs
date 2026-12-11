#!/usr/bin/env node
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)

if (args[0] === '--version') {
  console.log('agy 1.6.0-mock')
  process.exit(0)
}

if (args[0] === 'models') {
  console.log('gemini-4-neon\ngemini-4-flash\ngemini-3.5-pro')
  process.exit(0)
}

if (args[0] === 'usage') {
  console.log(JSON.stringify({ groups: [{ name: 'gemini-4', remaining_fraction: 0.92 }] }))
  process.exit(0)
}

if (args[0] === '-p') {
  const prompt = args[1] || ''
  let response = `Mock response to: ${prompt.slice(0, 80)}`
  if (prompt.includes('consolidating persistent assistant memory')) {
    response = JSON.stringify([
      { title: 'Consolidated Preferences', content: 'User prefers dark mode and Telegram alerts.', tags: ['prefs'] },
    ])
  }
  console.log(JSON.stringify({ conversation_id: 'ephem-1', status: 'SUCCESS', response, num_turns: 1 }))
  process.exit(0)
}

if (args[0] === 'acp') {
  let sessionCounter = 0
  let mcpConfig = null
  let nextReqId = 1000
  const pendingClientReqs = new Map()
  let cancelled = false

  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n')
  const notify = (method, params) => send({ jsonrpc: '2.0', method, params })
  const requestClient = (method, params) => new Promise((resolve, reject) => {
    const id = nextReqId++
    pendingClientReqs.set(id, { resolve, reject })
    send({ jsonrpc: '2.0', id, method, params })
  })

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', async (line) => {
    if (!line.trim()) return
    const msg = JSON.parse(line)

    if (msg.id !== undefined && !msg.method) {
      const pending = pendingClientReqs.get(msg.id)
      if (pending) {
        pendingClientReqs.delete(msg.id)
        if (msg.error) pending.reject(new Error(msg.error.message))
        else pending.resolve(msg.result)
      }
      return
    }

    if (msg.method === 'session/cancel') {
      cancelled = true
      return
    }

    try {
      if (msg.method === 'initialize') {
        return send({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: 1,
            agentCapabilities: {
              mcpCapabilities: { http: true },
              sessionCapabilities: { close: true },
              promptCapabilities: { image: true },
            },
          },
        })
      }

      if (msg.method === 'session/new' || msg.method === 'session/load') {
        const sid = msg.params?.sessionId || `mock-acp-${++sessionCounter}`
        const servers = msg.params?.mcpServers || []
        mcpConfig = servers.find(s => s.type === 'http') || null
        return send({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            sessionId: sid,
            models: { availableModels: ['gemini-4-neon', 'gemini-4-flash'] },
          },
        })
      }

      if (msg.method === 'session/set_config_option' || msg.method === 'session/set_mode' || msg.method === 'session/set_model' || msg.method === 'session/close') {
        return send({ jsonrpc: '2.0', id: msg.id, result: { ok: true } })
      }

      if (msg.method === 'session/prompt') {
        cancelled = false
        const sid = msg.params.sessionId
        const promptText = (msg.params.prompt || []).filter(b => b.type === 'text').map(b => b.text).join('\n')

        notify('session/update', {
          sessionId: sid,
          update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Analyzing user request...' } },
        })

        // Permission round-trip test hook
        if (promptText.includes('[ASK_PERM]')) {
          const perm = await requestClient('session/request_permission', {
            sessionId: sid,
            toolCall: { title: 'Run shell command: rm -rf /tmp/demo', name: 'bash' },
            options: [
              { optionId: 'allow_once', kind: 'allow_once', name: 'Allow' },
              { optionId: 'reject_once', kind: 'reject_once', name: 'Reject' },
            ],
          })
          const chosen = perm?.outcome?.optionId || 'unknown'
          notify('session/update', {
            sessionId: sid,
            update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Permission outcome: ${chosen}` } },
          })
          return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } })
        }

        // Loopback MCP call test hook: [CALL_TOOL:tool_name:{"arg":"val"}]
        const toolMatch = promptText.match(/\[CALL_TOOL:([^:\]]+):(\{.*?\})\]/)
        if (toolMatch && mcpConfig) {
          const [, toolName, rawArgs] = toolMatch
          const toolArgs = JSON.parse(rawArgs)
          notify('session/update', {
            sessionId: sid,
            update: { sessionUpdate: 'tool_call', toolCallId: 'tc-1', title: toolName, name: toolName, status: 'running', rawInput: toolArgs },
          })
          const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
          for (const h of mcpConfig.headers || []) headers[h.name] = h.value

          const initRes = await fetch(mcpConfig.url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'mock-agy', version: '1.0' } } }),
          })
          const mcpSid = initRes.headers.get('mcp-session-id')
          if (mcpSid) headers['Mcp-Session-Id'] = mcpSid

          const callRes = await fetch(mcpConfig.url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: toolName, arguments: toolArgs } }),
          })
          const bodyText = await callRes.text()
          notify('session/update', {
            sessionId: sid,
            update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', title: toolName, status: 'completed', rawOutput: bodyText.slice(0, 500) },
          })
          notify('session/update', {
            sessionId: sid,
            update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Executed ${toolName} via MCP.` } },
          })
          return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } })
        }

        // Group handoff test hook
        const mentionMatch = promptText.match(/\[HANDOFF:([a-z0-9_-]+)\]/i)
        let reply = `Hello from mock agy! Received: ${promptText.split('\n').pop()}`
        if (mentionMatch && !promptText.includes('[Message from teammate')) {
          reply = `Looping in @${mentionMatch[1]} to handle this.`
        }

        for (const chunk of [reply.slice(0, 12), reply.slice(12)]) {
          if (cancelled) break
          notify('session/update', {
            sessionId: sid,
            update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } },
          })
        }
        return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: cancelled ? 'cancelled' : 'end_turn' } })
      }

      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Unknown method ${msg.method}` } })
    } catch (err) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: err.message } })
    }
  })
}
