import { connect as connectTcp } from 'node:net'
import { WebSocketServer } from 'ws'

export function createVncProxy({ browserManager, auth, log = console.log }) {
  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) => {
      if (protocols.has('binary')) return 'binary'
      return protocols.values().next().value || false
    },
  })

  function handleUpgrade(req, socket, head) {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const match = url.pathname.match(/^\/api\/browser\/([^/]+)\/vnc$/)
    if (!match) return false

    if (!auth.isAuthenticatedRequest(req)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return true
    }

    const botId = decodeURIComponent(match[1])
    const vncPort = browserManager.getVncPort(botId)
    if (!vncPort) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return true
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const tcp = connectTcp(vncPort, '127.0.0.1')

      tcp.on('data', (chunk) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(chunk, { binary: true })
        }
      })

      ws.on('message', (data) => {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
        if (!tcp.destroyed) tcp.write(buf)
      })

      const cleanup = () => {
        if (!tcp.destroyed) tcp.destroy()
        if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
          try { ws.close() } catch {}
        }
      }

      tcp.on('error', (err) => {
        log(`[vnc-proxy:${botId}] tcp error: ${err.message}`)
        cleanup()
      })
      tcp.on('close', cleanup)
      ws.on('close', cleanup)
      ws.on('error', cleanup)
    })

    return true
  }

  return {
    handleUpgrade,
    close: () => wss.close(),
  }
}
