import { useCallback, useEffect, useRef, useState } from 'react'
import RFB from '@novnc/novnc'
import {
  Globe,
  X,
  Play,
  Square,
  ArrowRight,
  Hand,
  Bot,
  Camera,
  Loader2,
  Monitor,
  MousePointerClick,
  Eye,
  AlertTriangle,
  Check,
  RefreshCw,
} from 'lucide-react'
import { api, getBrowserVncWsUrl } from '../api.js'

export default function BrowserPane({
  bot,
  status,
  handoffApproval = null,
  onStatusChange,
  onResolveApproval,
  onClose,
  onNotify,
}) {
  const botId = bot?.id || ''
  const [urlInput, setUrlInput] = useState(status?.url || 'https://')
  const [busy, setBusy] = useState('')
  const [vncState, setVncState] = useState('idle') // idle | connecting | connected | error
  const [vncError, setVncError] = useState('')
  const [manualInteractive, setManualInteractive] = useState(false)
  const [forceScreenshot, setForceScreenshot] = useState(false)
  const [screenshot, setScreenshot] = useState(null) // { mimeType, data, url, title, ts }
  const [shotLoading, setShotLoading] = useState(false)

  const vncHostRef = useRef(null)
  const rfbRef = useRef(null)

  const running = Boolean(status?.running)
  const vncReady = Boolean(status?.vncReady)
  const takeover = Boolean(status?.takeover)
  const interactive = takeover || manualInteractive
  const useVnc = running && vncReady && !forceScreenshot && vncState !== 'error'

  // Keep URL bar synced with backend status when not actively editing
  useEffect(() => {
    if (status?.url) {
      setUrlInput(status.url)
    }
  }, [status?.url])

  // Refresh status on mount / bot switch
  useEffect(() => {
    if (!botId) return
    setVncState('idle')
    setVncError('')
    setScreenshot(null)
    api
      .getBrowserStatus(botId)
      .then((res) => onStatusChange?.(botId, res.status || res))
      .catch(() => {})
  }, [botId])

  // Mount & manage noVNC RFB connection when running & vncReady
  useEffect(() => {
    if (!botId || !running || !vncReady || forceScreenshot) {
      if (rfbRef.current) {
        try {
          rfbRef.current.disconnect()
        } catch {}
        rfbRef.current = null
      }
      if (!running) setVncState('idle')
      return
    }

    const host = vncHostRef.current
    if (!host) return

    host.innerHTML = ''
    setVncState('connecting')
    setVncError('')

    let disposed = false
    let rfb = null
    try {
      const wsUrl = getBrowserVncWsUrl(botId)
      rfb = new RFB(host, wsUrl)
      rfb.scaleViewport = true
      rfb.resizeSession = false
      rfb.clipViewport = false
      rfb.background = '#09090b'
      rfb.viewOnly = !interactive

      rfb.addEventListener('connect', () => {
        if (!disposed) {
          setVncState('connected')
          setVncError('')
        }
      })
      rfb.addEventListener('disconnect', (ev) => {
        if (!disposed) {
          const clean = ev?.detail?.clean
          setVncState(clean ? 'idle' : 'error')
          if (!clean) setVncError('VNC stream disconnected — switched to CDP screenshot preview.')
        }
      })
      rfb.addEventListener('securityfailure', (ev) => {
        if (!disposed) {
          setVncState('error')
          setVncError(ev?.detail?.reason || 'VNC security failure')
        }
      })
      rfbRef.current = rfb
    } catch (err) {
      setVncState('error')
      setVncError(err.message || 'Failed to initialize noVNC')
    }

    return () => {
      disposed = true
      if (rfbRef.current) {
        try {
          rfbRef.current.disconnect()
        } catch {}
        rfbRef.current = null
      }
    }
  }, [botId, running, vncReady, forceScreenshot])

  // Dynamically toggle viewOnly when takeover or manualInteractive changes
  useEffect(() => {
    if (rfbRef.current) {
      try {
        rfbRef.current.viewOnly = !interactive
        if (interactive) rfbRef.current.focus?.()
      } catch {}
    }
  }, [interactive])

  const fetchScreenshot = useCallback(async () => {
    if (!botId) return
    setShotLoading(true)
    try {
      const shot = await api.getBrowserScreenshot(botId)
      if (shot?.data) {
        setScreenshot({ ...shot, ts: Date.now() })
      }
    } catch {
      // ignore transient errors while page navigates
    } finally {
      setShotLoading(false)
    }
  }, [botId])

  // Periodic CDP screenshot fallback whenever running without live noVNC
  useEffect(() => {
    if (!botId || !running) return
    const needsFallback = !vncReady || forceScreenshot || vncState === 'error'
    if (!needsFallback) return
    fetchScreenshot()
    const timer = setInterval(fetchScreenshot, 2500)
    return () => clearInterval(timer)
  }, [botId, running, vncReady, forceScreenshot, vncState, fetchScreenshot])

  async function handleStart() {
    setBusy('start')
    setVncError('')
    setForceScreenshot(false)
    try {
      const target = urlInput && urlInput !== 'https://' && urlInput !== 'about:blank' ? urlInput : undefined
      const res = await api.startBrowser(botId, target)
      onStatusChange?.(botId, res.status || res)
    } catch (err) {
      onNotify?.(`Failed to start browser: ${err.message}`, 'error')
    } finally {
      setBusy('')
    }
  }

  async function handleStop() {
    setBusy('stop')
    try {
      const res = await api.stopBrowser(botId)
      onStatusChange?.(botId, res.status || res)
      setScreenshot(null)
    } catch (err) {
      onNotify?.(`Failed to stop browser: ${err.message}`, 'error')
    } finally {
      setBusy('')
    }
  }

  async function handleNavigate(e) {
    e?.preventDefault()
    const target = urlInput.trim()
    if (!target) return
    setBusy('nav')
    try {
      const res = await api.navigateBrowser(botId, target)
      if (res?.status) onStatusChange?.(botId, res.status)
      if (!useVnc) fetchScreenshot()
    } catch (err) {
      onNotify?.(`Navigate failed: ${err.message}`, 'error')
    } finally {
      setBusy('')
    }
  }

  async function handleToggleTakeover() {
    setBusy('takeover')
    try {
      const next = !takeover
      const res = await api.setBrowserTakeover(
        botId,
        next,
        next ? 'Manual human takeover from Web UI' : '',
      )
      onStatusChange?.(botId, res.status || res)
      if (next) setManualInteractive(true)
    } catch (err) {
      onNotify?.(`Takeover toggle failed: ${err.message}`, 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <aside className="fixed inset-0 z-40 md:static md:z-auto flex flex-col w-full md:w-[46%] lg:w-[48%] xl:w-[50%] max-w-none md:max-w-[820px] h-full bg-zinc-950 border-l border-zinc-800/85 shrink-0">
      {/* Top Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-zinc-800/80 bg-zinc-900/60 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-4 h-4 text-indigo-400 shrink-0" />
          <span className="text-xs font-semibold text-zinc-100 truncate">
            {bot?.avatar} {bot?.name} Browser
          </span>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${
              takeover
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                : running
                  ? vncReady && !forceScreenshot && vncState === 'connected'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300'
                  : 'bg-zinc-800 border-zinc-700 text-zinc-400'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                takeover
                  ? 'bg-amber-400 animate-pulse'
                  : running
                    ? 'bg-emerald-400'
                    : 'bg-zinc-500'
              }`}
            />
            <span>
              {takeover
                ? 'Human Takeover'
                : running
                  ? useVnc
                    ? vncState === 'connected'
                      ? 'noVNC Live'
                      : 'Connecting VNC…'
                    : 'CDP Preview'
                  : 'Stopped'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {running && vncReady && (
            <button
              type="button"
              onClick={() => {
                setForceScreenshot((f) => !f)
                setVncState('idle')
                setVncError('')
              }}
              className="px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-[11px] text-zinc-300 transition cursor-pointer"
              title={forceScreenshot ? 'Switch to live noVNC stream' : 'Switch to screenshot preview'}
            >
              {forceScreenshot ? 'Use noVNC' : 'Snapshot'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
            aria-label="Close browser pane"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Browser Toolbar: URL + Start/Stop + Takeover + Screenshot */}
      <div className="px-3 py-2 border-b border-zinc-800/80 bg-zinc-950 space-y-2 shrink-0">
        <form onSubmit={handleNavigate} className="flex items-center gap-1.5">
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://example.com"
            className="flex-1 min-w-0 rounded-lg bg-zinc-900 border border-zinc-800 focus:border-indigo-500/70 outline-none px-2.5 py-1.5 text-xs font-mono text-zinc-200 placeholder:text-zinc-600"
          />
          <button
            type="submit"
            disabled={busy === 'nav' || !urlInput.trim()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 transition cursor-pointer shrink-0"
          >
            {busy === 'nav' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
            <span>Go</span>
          </button>
        </form>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            {running ? (
              <button
                type="button"
                disabled={busy === 'stop'}
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-rose-500/15 border border-zinc-800 hover:border-rose-500/40 text-xs text-zinc-300 hover:text-rose-200 transition cursor-pointer"
              >
                {busy === 'stop' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3 h-3 fill-current" />}
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy === 'start'}
                onClick={handleStart}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-xs font-medium text-white transition cursor-pointer"
              >
                {busy === 'start' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                <span>Start Browser</span>
              </button>
            )}

            <button
              type="button"
              disabled={busy === 'takeover' || !running}
              onClick={handleToggleTakeover}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer disabled:opacity-45 ${
                takeover
                  ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/50 text-amber-200 shadow-sm shadow-amber-500/10'
                  : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-200'
              }`}
            >
              {busy === 'takeover' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : takeover ? (
                <Bot className="w-3.5 h-3.5 text-amber-300" />
              ) : (
                <Hand className="w-3.5 h-3.5 text-indigo-400" />
              )}
              <span>{takeover ? 'Hand Back to Bot' : 'Take Over'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {useVnc && !takeover && (
              <button
                type="button"
                onClick={() => setManualInteractive((m) => !m)}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] border transition cursor-pointer ${
                  manualInteractive
                    ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
                title="Toggle mouse & keyboard input while observing"
              >
                {manualInteractive ? (
                  <>
                    <MousePointerClick className="w-3.5 h-3.5" />
                    <span>Interactive</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    <span>View Only</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              disabled={!running || shotLoading}
              onClick={fetchScreenshot}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 disabled:opacity-40 text-[11px] text-zinc-300 transition cursor-pointer"
              title="Refresh CDP Screenshot"
            >
              {shotLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
      </div>

      {/* Pending Handoff Banner inside Browser Pane */}
      {handoffApproval && (
        <div className="px-3.5 py-2.5 bg-amber-500/15 border-b border-amber-500/35 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-amber-200">Bot waiting for you</div>
            <p className="text-[11px] text-amber-200/80 truncate">
              {handoffApproval.detail?.reason || handoffApproval.title}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onResolveApproval?.(handoffApproval.id, 'approve')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium shrink-0 transition cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Resume Bot</span>
          </button>
        </div>
      )}

      {/* Error Notice */}
      {(status?.error || vncError) && (
        <div className="px-3.5 py-2 bg-rose-500/10 border-b border-rose-500/25 flex items-center gap-2 text-xs text-rose-300 shrink-0">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
          <span className="truncate">{status?.error || vncError}</span>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 relative bg-black/85 overflow-hidden flex items-center justify-center">
        {!running ? (
          <div className="text-center max-w-xs px-6">
            <div className="w-12 h-12 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto mb-3">
              <Monitor className="w-6 h-6 text-indigo-400" />
            </div>
            <h3 className="text-sm font-semibold text-zinc-200">Live Shared Browser</h3>
            <p className="text-xs text-zinc-500 mt-1.5 leading-relaxed">
              Launch a persistent Chromium profile for <span className="text-zinc-300">{bot?.name}</span>.
              Cookies and sessions are shared seamlessly between you and the agent.
            </p>
            <button
              type="button"
              disabled={busy === 'start'}
              onClick={handleStart}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-400 hover:to-violet-500 text-white text-xs font-medium shadow-md shadow-indigo-500/20 transition cursor-pointer"
            >
              {busy === 'start' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              <span>Start Live Browser</span>
            </button>
          </div>
        ) : useVnc ? (
          <div className="w-full h-full relative">
            <div ref={vncHostRef} className="novnc-host w-full h-full" />
            {vncState === 'connecting' && (
              <div className="absolute inset-0 bg-zinc-950/80 flex items-center justify-center gap-2 text-xs text-zinc-300 pointer-events-none">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                <span>Connecting to live noVNC display…</span>
              </div>
            )}
          </div>
        ) : (
          /* CDP JPEG Screenshot Fallback */
          <div className="w-full h-full flex flex-col items-center justify-center p-3 overflow-auto">
            {screenshot?.data ? (
              <div className="relative max-w-full max-h-full flex flex-col items-center">
                <img
                  src={`data:${screenshot.mimeType || 'image/jpeg'};base64,${screenshot.data}`}
                  alt={screenshot.title || 'Browser preview'}
                  className="max-w-full max-h-[calc(100vh-220px)] rounded-lg border border-zinc-800 shadow-2xl object-contain"
                />
                <div className="mt-2 flex items-center gap-2 text-[11px] text-zinc-500">
                  <span>CDP Snapshot Preview (auto-refreshing every 2.5s)</span>
                  {vncReady && (
                    <button
                      type="button"
                      onClick={() => {
                        setForceScreenshot(false)
                        setVncState('idle')
                        setVncError('')
                      }}
                      className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Retry noVNC</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                <span>Capturing browser screenshot…</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer status bar */}
      <div className="px-3.5 py-1.5 border-t border-zinc-800/80 bg-zinc-950 flex items-center justify-between text-[11px] text-zinc-500 shrink-0">
        <span className="truncate">{status?.title || status?.url || 'Idle'}</span>
        <span className="font-mono shrink-0 ml-2">{status?.mode || 'stopped'}</span>
      </div>
    </aside>
  )
}
