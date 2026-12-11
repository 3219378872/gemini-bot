import { createServer } from 'node:http'
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, extname, join, resolve } from 'node:path'
import { createVncProxy } from '../browser/vnc-proxy.js'

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}

async function readBody(req, maxBytes = 25 * 1024 * 1024) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) {
      throw Object.assign(new Error('Payload too large'), { status: 413 })
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(req) {
  const buf = await readBody(req)
  if (!buf.length) return {}
  try {
    return JSON.parse(buf.toString('utf8'))
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { status: 400 })
  }
}

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  })
  res.end(body)
}

function serveFile(res, filePath) {
  const ext = extname(filePath).toLowerCase()
  const contentType = MIME_TYPES[ext] || 'application/octet-stream'
  const stat = statSync(filePath)
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': filePath.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  createReadStream(filePath).pipe(res)
}

export function createHttpServer({
  config,
  store,
  bus,
  auth,
  agyRuntime,
  orchestrator,
  memory,
  routines,
  browserManager,
  imManager,
  log = console.log,
}) {
  const vncProxy = createVncProxy({ browserManager, auth, log })

  const server = createServer(async (req, res) => {
    try {
      if (!auth.isTrustedHost(req)) {
        return sendJson(res, 403, { error: 'Untrusted Host header' })
      }

      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
      const path = url.pathname
      const method = req.method || 'GET'

      if (method === 'GET' && path === '/' && url.searchParams.has('token')) {
        const token = url.searchParams.get('token') || ''
        if (auth.verifyCredentials({ token })) {
          res.writeHead(302, {
            'Set-Cookie': auth.issueSessionCookie(req),
            Location: '/',
          })
          res.end()
          return
        }
      }

      if (method === 'GET' && path === '/api/health') {
        return sendJson(res, 200, { ok: true, bootId: bus.bootId })
      }

      if (method === 'GET' && path === '/api/auth/me') {
        const authenticated = auth.isAuthenticatedRequest(req)
        return sendJson(res, 200, {
          authenticated,
          authMode: auth.getAuthMode(),
          needsLogin: !authenticated,
        })
      }

      if (method === 'POST' && path === '/api/auth/login') {
        const body = await readJson(req)
        if (!auth.verifyCredentials(body)) {
          return sendJson(res, 401, { error: 'Invalid access token or password' })
        }
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.issueSessionCookie(req) })
      }

      if (method === 'POST' && path === '/api/auth/logout') {
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.clearSessionCookie() })
      }

      if (path.startsWith('/api/')) {
        if (!auth.isAuthenticatedRequest(req)) {
          return sendJson(res, 401, { error: 'Authentication required' })
        }
        await handleApi({ req, res, url, path, method })
        return
      }

      serveStaticWeb(res, path, config.webDistDir)
    } catch (err) {
      const status = err.status || 500
      if (status >= 500) log(`[http] ${req.method} ${req.url} -> ${status}: ${err.message}`)
      if (!res.headersSent) {
        sendJson(res, status, { error: err.message || 'Internal server error' })
      }
    }
  })

  server.on('upgrade', (req, socket, head) => {
    if (!auth.isTrustedHost(req)) {
      socket.destroy()
      return
    }
    if (!vncProxy.handleUpgrade(req, socket, head)) {
      socket.destroy()
    }
  })

  async function handleApi({ req, res, url, path, method }) {
    if (method === 'GET' && path === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      const afterSeq = Number(url.searchParams.get('after') || req.headers['last-event-id'] || 0)
      const bootId = String(url.searchParams.get('boot') || '')

      const writeEvent = (ev) => {
        res.write(`id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`)
      }
      writeEvent({ seq: bus.seq, bootId: bus.bootId, type: 'hello', ts: Date.now(), payload: { bootId: bus.bootId, seq: bus.seq } })

      const unsub = bus.subscribe(writeEvent, { afterSeq, bootId })
      const ping = setInterval(() => {
        try { res.write(': ping\n\n') } catch {}
      }, 15_000)
      ping.unref?.()

      req.on('close', () => {
        clearInterval(ping)
        unsub()
      })
      return
    }

    if (method === 'GET' && path === '/api/state') {
      const [bots, groups, routineList, memories, approvals, imChannels, imBindings, agy] = await Promise.all([
        store.listBots(),
        store.listGroups(),
        routines.list(),
        memory.list(),
        store.listPendingApprovals(),
        imManager.listChannels(),
        store.listImBindings(),
        agyRuntime.getStatus(),
      ])
      return sendJson(res, 200, {
        bots,
        groups,
        routines: routineList,
        memories,
        approvals,
        imChannels,
        imBindings,
        agy,
        browsers: browserManager.listStatuses(bots.map(b => b.id)),
      })
    }

    if (method === 'POST' && path === '/api/bots') {
      const body = await readJson(req)
      const bot = await orchestrator.createBot(body)
      return sendJson(res, 201, { bot })
    }
    const botMatch = path.match(/^\/api\/bots\/([^/]+)$/)
    if (botMatch) {
      const botId = decodeURIComponent(botMatch[1])
      if (method === 'PATCH') {
        const body = await readJson(req)
        const bot = await orchestrator.updateBot(botId, body)
        if (!bot) return sendJson(res, 404, { error: 'Bot not found' })
        return sendJson(res, 200, { bot })
      }
      if (method === 'DELETE') {
        const ok = await orchestrator.deleteBot(botId)
        if (!ok) return sendJson(res, 400, { error: 'Cannot delete bot (not found or main bot)' })
        return sendJson(res, 200, { ok: true })
      }
    }

    if (method === 'POST' && path === '/api/groups') {
      const body = await readJson(req)
      const group = await orchestrator.createGroup(body)
      return sendJson(res, 201, { group })
    }
    const groupMatch = path.match(/^\/api\/groups\/([^/]+)$/)
    if (groupMatch) {
      const groupId = decodeURIComponent(groupMatch[1])
      if (method === 'PATCH') {
        const body = await readJson(req)
        const group = await orchestrator.updateGroup(groupId, body)
        if (!group) return sendJson(res, 404, { error: 'Group not found' })
        return sendJson(res, 200, { group })
      }
      if (method === 'DELETE') {
        const ok = await orchestrator.deleteGroup(groupId)
        if (!ok) return sendJson(res, 404, { error: 'Group not found' })
        return sendJson(res, 200, { ok: true })
      }
    }

    const msgMatch = path.match(/^\/api\/channels\/(dm|group)\/([^/]+)\/(messages|cancel|reset)$/)
    if (msgMatch) {
      const [, channelType, rawId, action] = msgMatch
      const channelId = decodeURIComponent(rawId)
      if (action === 'messages' && method === 'GET') {
        const limit = Math.min(Number(url.searchParams.get('limit') || 100), 500)
        const before = url.searchParams.get('before') || ''
        const messages = await store.listMessages(channelType, channelId, { limit, before })
        return sendJson(res, 200, { messages })
      }
      if (action === 'messages' && method === 'POST') {
        const body = await readJson(req)
        const content = String(body.content || '').trim()
        const attachments = Array.isArray(body.attachments) ? body.attachments : []
        if (!content && !attachments.length) {
          return sendJson(res, 400, { error: 'Empty message' })
        }
        const { userMessage } = await orchestrator.sendUserMessage({
          channelType,
          channelId,
          content,
          attachments,
        })
        return sendJson(res, 201, { message: userMessage })
      }
      if (action === 'messages' && method === 'DELETE') {
        await agyRuntime.resetChannel(channelType, channelId)
        await store.clearMessages(channelType, channelId)
        bus.publish('messages.cleared', { channelType, channelId })
        return sendJson(res, 200, { ok: true })
      }
      if (action === 'cancel' && method === 'POST') {
        const cancelled = await orchestrator.cancelChannel(channelType, channelId)
        return sendJson(res, 200, { cancelled })
      }
      if (action === 'reset' && method === 'POST') {
        await agyRuntime.resetChannel(channelType, channelId)
        await store.resetChannelSessions(channelType, channelId)
        return sendJson(res, 200, { ok: true })
      }
    }

    if (method === 'POST' && path === '/api/uploads') {
      mkdirSync(config.uploadsDir, { recursive: true })
      const contentType = String(req.headers['content-type'] || '')
      let bytes
      let name = 'upload.bin'
      let mimeType = 'application/octet-stream'
      if (contentType.includes('application/json')) {
        const body = await readJson(req)
        name = basename(String(body.name || 'upload.bin'))
        mimeType = String(body.mimeType || 'application/octet-stream')
        const rawB64 = String(body.dataBase64 || '').replace(/^data:[^;]+;base64,/, '')
        bytes = Buffer.from(rawB64, 'base64')
      } else {
        bytes = await readBody(req)
        name = basename(decodeURIComponent(String(req.headers['x-file-name'] || 'upload.bin')))
        mimeType = String(req.headers['x-mime-type'] || contentType || 'application/octet-stream')
      }
      const ext = extname(name) || '.bin'
      const filename = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
      const fullPath = resolve(config.uploadsDir, filename)
      writeFileSync(fullPath, bytes)
      return sendJson(res, 201, {
        attachment: {
          name,
          mimeType,
          path: fullPath,
          size: bytes.length,
          url: `/api/uploads/${encodeURIComponent(filename)}`,
        },
      })
    }
    const uploadMatch = path.match(/^\/api\/uploads\/([^/]+)$/)
    if (uploadMatch && method === 'GET') {
      const safeFile = basename(decodeURIComponent(uploadMatch[1]))
      const fullPath = resolve(config.uploadsDir, safeFile)
      if (!existsSync(fullPath)) return sendJson(res, 404, { error: 'File not found' })
      return serveFile(res, fullPath)
    }

    const approvalMatch = path.match(/^\/api\/approvals\/([^/]+)$/)
    if (approvalMatch && method === 'POST') {
      const approvalId = decodeURIComponent(approvalMatch[1])
      const body = await readJson(req)
      const approval = await orchestrator.resolveApproval(approvalId, body.decision || 'approve')
      return sendJson(res, 200, { approval })
    }

    if (path === '/api/memories' && method === 'GET') {
      const scope = url.searchParams.get('scope') || ''
      return sendJson(res, 200, { memories: await memory.list(scope) })
    }
    if (path === '/api/memories' && method === 'POST') {
      const body = await readJson(req)
      const saved = await memory.save(body)
      return sendJson(res, 201, { memory: saved })
    }
    if (path === '/api/memories/tidy' && method === 'POST') {
      const body = await readJson(req)
      const result = await memory.tidy(body.scope || 'shared')
      return sendJson(res, 200, { result })
    }
    const memMatch = path.match(/^\/api\/memories\/([^/]+)$/)
    if (memMatch && method === 'DELETE') {
      const ok = await memory.remove(decodeURIComponent(memMatch[1]))
      return sendJson(res, ok ? 200 : 404, { ok })
    }

    if (path === '/api/routines' && method === 'GET') {
      return sendJson(res, 200, { routines: await routines.list() })
    }
    if (path === '/api/routines' && method === 'POST') {
      const body = await readJson(req)
      const created = await routines.create(body)
      return sendJson(res, 201, { routine: created })
    }
    const routineRunMatch = path.match(/^\/api\/routines\/([^/]+)\/run$/)
    if (routineRunMatch && method === 'POST') {
      const routine = await routines.runNow(decodeURIComponent(routineRunMatch[1]))
      return sendJson(res, 200, { routine })
    }
    const routineMatch = path.match(/^\/api\/routines\/([^/]+)$/)
    if (routineMatch) {
      const id = decodeURIComponent(routineMatch[1])
      if (method === 'PATCH') {
        const body = await readJson(req)
        const updated = await routines.update(id, body)
        if (!updated) return sendJson(res, 404, { error: 'Routine not found' })
        return sendJson(res, 200, { routine: updated })
      }
      if (method === 'DELETE') {
        const ok = await routines.remove(id)
        return sendJson(res, ok ? 200 : 404, { ok })
      }
    }

    if (path === '/api/im/channels' && method === 'GET') {
      const [channels, bindings] = await Promise.all([imManager.listChannels(), store.listImBindings()])
      return sendJson(res, 200, { channels, bindings })
    }
    const imTestMatch = path.match(/^\/api\/im\/channels\/([^/]+)\/test$/)
    if (imTestMatch && method === 'POST') {
      const body = await readJson(req)
      const resTest = await imManager.testConnection(decodeURIComponent(imTestMatch[1]), body.config || body)
      return sendJson(res, 200, resTest)
    }
    const imSaveMatch = path.match(/^\/api\/im\/channels\/([^/]+)$/)
    if (imSaveMatch && method === 'PUT') {
      const body = await readJson(req)
      const channel = await imManager.saveAndApply(decodeURIComponent(imSaveMatch[1]), body)
      return sendJson(res, 200, { channel })
    }
    const imBindMatch = path.match(/^\/api\/im\/bindings\/([^/]+)$/)
    if (imBindMatch && method === 'DELETE') {
      const ok = await store.deleteImBinding(decodeURIComponent(imBindMatch[1]))
      bus.publish('im.changed', { deletedBindingId: decodeURIComponent(imBindMatch[1]) })
      return sendJson(res, ok ? 200 : 404, { ok })
    }

    if (path === '/api/agy/status' && method === 'GET') {
      return sendJson(res, 200, await agyRuntime.getStatus())
    }
    if (path === '/api/agy/refresh' && method === 'POST') {
      await Promise.allSettled([agyRuntime.refreshModels(), agyRuntime.refreshQuota()])
      return sendJson(res, 200, await agyRuntime.getStatus())
    }

    const browserMatch = path.match(/^\/api\/browser\/([^/]+)\/(status|start|stop|navigate|takeover|screenshot)$/)
    if (browserMatch) {
      const botId = decodeURIComponent(browserMatch[1])
      const action = browserMatch[2]
      if (action === 'status' && method === 'GET') {
        return sendJson(res, 200, { status: browserManager.getStatus(botId) })
      }
      if (action === 'start' && method === 'POST') {
        const body = await readJson(req)
        await browserManager.ensureStarted(botId, { startUrl: body.url || 'about:blank' })
        return sendJson(res, 200, { status: browserManager.getStatus(botId) })
      }
      if (action === 'stop' && method === 'POST') {
        const status = await browserManager.stop(botId)
        return sendJson(res, 200, { status })
      }
      if (action === 'navigate' && method === 'POST') {
        const body = await readJson(req)
        const snap = await browserManager.navigate(botId, String(body.url || ''))
        return sendJson(res, 200, { status: browserManager.getStatus(botId), ...snap })
      }
      if (action === 'takeover' && method === 'POST') {
        const body = await readJson(req)
        const status = browserManager.setTakeover(botId, Boolean(body.active), body.reason || '')
        return sendJson(res, 200, { status })
      }
      if (action === 'screenshot' && method === 'GET') {
        const shot = await browserManager.screenshot(botId)
        return sendJson(res, 200, shot)
      }
    }

    return sendJson(res, 404, { error: `Unknown API route: ${method} ${path}` })
  }

  function serveStaticWeb(res, urlPath, distDir) {
    const clean = urlPath === '/' ? '/index.html' : urlPath
    const candidate = resolve(distDir, '.' + clean)
    if (candidate.startsWith(distDir) && existsSync(candidate) && statSync(candidate).isFile()) {
      return serveFile(res, candidate)
    }
    const indexHtml = join(distDir, 'index.html')
    if (existsSync(indexHtml)) {
      return serveFile(res, indexHtml)
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end('<h1>Gemini Bot API is running</h1><p>Build the Web UI first with <code>pnpm build</code>.</p>')
  }

  return {
    server,
    async listen() {
      await new Promise((resolveListen, reject) => {
        server.once('error', reject)
        server.listen(config.port, config.host, () => resolveListen())
      })
      const addr = server.address()
      return { host: config.host, port: typeof addr === 'object' ? addr.port : config.port }
    },
    async close() {
      vncProxy.close()
      await new Promise(resolveClose => server.close(() => resolveClose()))
    },
  }
}
