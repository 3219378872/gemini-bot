import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Sparkles, CheckCircle2, AlertTriangle, Info, X } from 'lucide-react'
import { api } from './api.js'
import LoginGate from './components/LoginGate.jsx'
import Sidebar from './components/Sidebar.jsx'
import ChatView from './components/ChatView.jsx'
import BrowserPane from './components/BrowserPane.jsx'
import TeamModal from './components/TeamModal.jsx'
import RoutinesView from './components/RoutinesView.jsx'
import MemoryView from './components/MemoryView.jsx'
import SettingsView from './components/SettingsView.jsx'

const channelKey = (type, id) => `${type}:${id}`

function upsertById(list, item) {
  if (!item?.id) return list
  const idx = list.findIndex((x) => x.id === item.id)
  if (idx === -1) return [...list, item]
  const next = list.slice()
  next[idx] = item
  return next
}

export default function App() {
  // Auth state
  const [auth, setAuth] = useState({ checked: false, authenticated: false, authMode: 'token' })

  // Workspace state
  const [stateLoaded, setStateLoaded] = useState(false)
  const [bots, setBots] = useState([])
  const [groups, setGroups] = useState([])
  const [routines, setRoutines] = useState([])
  const [memories, setMemories] = useState([])
  const [approvals, setApprovals] = useState([])
  const [imChannels, setImChannels] = useState([])
  const [imBindings, setImBindings] = useState([])
  const [agy, setAgy] = useState(null)
  const [browsers, setBrowsers] = useState({})
  const [runningChannels, setRunningChannels] = useState({})

  // Messages cache per channel key (`dm:<id>` or `group:<id>`)
  const [messagesByChannel, setMessagesByChannel] = useState({})
  const [loadingChannelKey, setLoadingChannelKey] = useState('')

  // Navigation & UI state
  const [activeView, setActiveView] = useState({ kind: 'chat', channelType: 'dm', channelId: 'chief' })
  const [browserPaneBotId, setBrowserPaneBotId] = useState('')
  const [teamModal, setTeamModal] = useState(null) // { mode, initialItem }
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [toasts, setToasts] = useState([])

  // SSE tracking refs
  const lastSeqRef = useRef(0)
  const bootIdRef = useRef('')
  const activeViewRef = useRef(activeView)
  activeViewRef.current = activeView

  const notify = useCallback((text, tone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 4500)
  }, [])

  const checkAuth = useCallback(async () => {
    try {
      const me = await api.getAuthMe()
      setAuth({
        checked: true,
        authenticated: Boolean(me.authenticated),
        authMode: me.authMode || 'token',
      })
    } catch {
      setAuth({ checked: true, authenticated: false, authMode: 'token' })
    }
  }, [])

  useEffect(() => {
    checkAuth()
  }, [checkAuth])

  const loadState = useCallback(async () => {
    try {
      const s = await api.getState()
      const nextBots = s.bots || []
      setBots(nextBots)
      setGroups(s.groups || [])
      setRoutines(s.routines || [])
      setMemories(s.memories || [])
      setApprovals(s.approvals || [])
      setImChannels(s.imChannels || [])
      setImBindings(s.imBindings || [])
      setAgy(s.agy || null)
      setBrowsers(s.browsers || {})
      setStateLoaded(true)

      // Ensure active chat target still exists; fallback to Chief / first bot
      setActiveView((cur) => {
        if (cur.kind !== 'chat') return cur
        if (cur.channelType === 'dm') {
          if (nextBots.some((b) => b.id === cur.channelId)) return cur
          const main = nextBots.find((b) => b.isMain) || nextBots[0]
          return main ? { kind: 'chat', channelType: 'dm', channelId: main.id } : cur
        }
        if (cur.channelType === 'group') {
          if ((s.groups || []).some((g) => g.id === cur.channelId)) return cur
          const main = nextBots.find((b) => b.isMain) || nextBots[0]
          return main ? { kind: 'chat', channelType: 'dm', channelId: main.id } : cur
        }
        return cur
      })
    } catch (err) {
      if (err.status === 401) {
        setAuth((a) => ({ ...a, authenticated: false }))
      } else {
        notify(`Failed to load workspace state: ${err.message}`, 'error')
      }
    }
  }, [notify])

  const loadChannelMessages = useCallback(async (type, id) => {
    if (!type || !id) return
    const key = channelKey(type, id)
    setLoadingChannelKey(key)
    try {
      const res = await api.listMessages(type, id, 100)
      setMessagesByChannel((prev) => ({
        ...prev,
        [key]: res.messages || [],
      }))
    } catch (err) {
      if (err.status === 401) {
        setAuth((a) => ({ ...a, authenticated: false }))
      }
    } finally {
      setLoadingChannelKey((cur) => (cur === key ? '' : cur))
    }
  }, [])

  // Bootstrap full state once authenticated
  useEffect(() => {
    if (!auth.authenticated) return
    loadState()
  }, [auth.authenticated, loadState])

  // Load messages when active chat channel changes
  useEffect(() => {
    if (!auth.authenticated || activeView.kind !== 'chat') return
    loadChannelMessages(activeView.channelType, activeView.channelId)
  }, [auth.authenticated, activeView.kind, activeView.channelType, activeView.channelId, loadChannelMessages])

  // Live SSE Event Stream
  useEffect(() => {
    if (!auth.authenticated) return

    let es = null
    let reconnectTimer = null
    let closed = false

    const connect = () => {
      if (closed) return
      const params = new URLSearchParams()
      if (lastSeqRef.current > 0) params.set('after', String(lastSeqRef.current))
      if (bootIdRef.current) params.set('boot', bootIdRef.current)
      const qs = params.toString()
      const url = `/api/events${qs ? `?${qs}` : ''}`

      es = new EventSource(url)

      es.onmessage = (ev) => {
        let parsed
        try {
          parsed = JSON.parse(ev.data)
        } catch {
          return
        }
        if (typeof parsed.seq === 'number' && parsed.seq > lastSeqRef.current) {
          lastSeqRef.current = parsed.seq
        }
        const { type, payload = {}, bootId } = parsed

        if (type === 'hello') {
          const nextBoot = payload.bootId || bootId || ''
          if (bootIdRef.current && nextBoot && bootIdRef.current !== nextBoot) {
            bootIdRef.current = nextBoot
            lastSeqRef.current = payload.seq || 0
            loadState()
            const cur = activeViewRef.current
            if (cur.kind === 'chat') loadChannelMessages(cur.channelType, cur.channelId)
          } else if (nextBoot) {
            bootIdRef.current = nextBoot
          }
          return
        }

        if (type === 'message.created' || type === 'message.updated') {
          const msg = payload.message
          if (!msg) return
          const key = channelKey(msg.channelType, msg.channelId)
          setMessagesByChannel((prev) => ({
            ...prev,
            [key]: upsertById(prev[key] || [], msg),
          }))
          return
        }

        if (type === 'messages.cleared') {
          const key = channelKey(payload.channelType, payload.channelId)
          setMessagesByChannel((prev) => ({ ...prev, [key]: [] }))
          return
        }

        if (type === 'session.status') {
          const { channelType, channelId, botId, status } = payload
          const isRun = status === 'running'
          setRunningChannels((prev) => ({
            ...prev,
            [`${channelType}:${channelId}:${botId}`]: isRun,
            ...(channelType === 'dm' ? { [`dm:${channelId}`]: isRun } : {}),
          }))
          return
        }

        if (type === 'team.changed') {
          if (payload.bot) {
            setBots((prev) => upsertById(prev, payload.bot))
          } else if (payload.botId && payload.kind === 'bot.deleted') {
            setBots((prev) => prev.filter((b) => b.id !== payload.botId))
          } else if (payload.group) {
            setGroups((prev) => upsertById(prev, payload.group))
          } else if (payload.groupId && payload.kind === 'group.deleted') {
            setGroups((prev) => prev.filter((g) => g.id !== payload.groupId))
          } else {
            loadState()
          }
          return
        }

        if (type === 'approval.created') {
          const ap = payload.approval
          if (!ap) return
          setApprovals((prev) => upsertById(prev, ap))
          if (ap.kind === 'browser_handoff') {
            const targetBotId = ap.botId || ap.detail?.botId
            if (targetBotId) {
              setBrowserPaneBotId(targetBotId)
            }
            notify(`Browser handoff requested: ${ap.detail?.reason || ap.title}`, 'info')
          } else {
            notify(`Approval needed: ${ap.title}`, 'info')
          }
          return
        }

        if (type === 'approval.resolved') {
          const ap = payload.approval
          if (!ap) return
          setApprovals((prev) => prev.filter((x) => x.id !== ap.id))
          return
        }

        if (type === 'memory.changed') {
          api
            .listMemories()
            .then((res) => setMemories(res.memories || []))
            .catch(() => {})
          return
        }

        if (type === 'routines.changed') {
          if (payload.routine) {
            setRoutines((prev) => upsertById(prev, payload.routine))
          } else if (payload.deletedId) {
            setRoutines((prev) => prev.filter((r) => r.id !== payload.deletedId))
          } else {
            api
              .listRoutines()
              .then((res) => setRoutines(res.routines || []))
              .catch(() => {})
          }
          return
        }

        if (type === 'im.changed') {
          api
            .listImChannels()
            .then((res) => {
              if (res.channels) setImChannels(res.channels)
              if (res.bindings) setImBindings(res.bindings)
            })
            .catch(() => {})
          return
        }

        if (type === 'browser.status') {
          const { botId, status } = payload
          if (botId && status) {
            setBrowsers((prev) => ({ ...prev, [botId]: status }))
            if (status.takeover) {
              setBrowserPaneBotId(botId)
            }
          }
        }
      }

      es.onerror = () => {
        try {
          es?.close()
        } catch {}
        es = null
        if (!closed) {
          reconnectTimer = setTimeout(connect, 2500)
        }
      }
    }

    connect()

    return () => {
      closed = true
      clearTimeout(reconnectTimer)
      try {
        es?.close()
      } catch {}
    }
  }, [auth.authenticated, loadState, loadChannelMessages, notify])

  async function handleLogout() {
    try {
      await api.logout()
    } catch {}
    setAuth((a) => ({ ...a, authenticated: false }))
    setStateLoaded(false)
    setBrowserPaneBotId('')
  }

  async function handleResolveApproval(approvalId, decision) {
    try {
      await api.resolveApproval(approvalId, decision)
      setApprovals((prev) => prev.filter((a) => a.id !== approvalId))
      notify(decision === 'approve' ? 'Approved / Resumed' : 'Rejected', 'success')
    } catch (err) {
      notify(`Failed to resolve approval: ${err.message}`, 'error')
    }
  }

  async function handleResetSession(type, id) {
    try {
      await api.resetChannel(type, id)
      notify('Session reset — next message starts a fresh context.', 'success')
    } catch (err) {
      notify(`Reset failed: ${err.message}`, 'error')
    }
  }

  async function handleClearMessages(type, id) {
    try {
      await api.clearMessages(type, id)
      setMessagesByChannel((prev) => ({ ...prev, [channelKey(type, id)]: [] }))
      notify('Chat cleared', 'success')
    } catch (err) {
      notify(`Clear failed: ${err.message}`, 'error')
    }
  }

  // Auth loading screen
  if (!auth.checked) {
    return (
      <div className="h-screen w-screen bg-zinc-950 flex items-center justify-center">
        <div className="flex items-center gap-3 text-zinc-400 text-sm">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center">
            <Sparkles className="w-4 h-4 text-white animate-pulse" />
          </div>
          <span>Connecting to Gemini Bot…</span>
        </div>
      </div>
    )
  }

  if (!auth.authenticated) {
    return (
      <LoginGate
        authMode={auth.authMode}
        onAuthenticated={() => {
          setAuth((a) => ({ ...a, authenticated: true }))
        }}
      />
    )
  }

  if (!stateLoaded) {
    return (
      <div className="h-screen w-screen bg-zinc-950 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-zinc-400 text-sm">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
          <span>Loading workspace…</span>
        </div>
      </div>
    )
  }

  const botsById = Object.fromEntries(bots.map((b) => [b.id, b]))
  const groupsById = Object.fromEntries(groups.map((g) => [g.id, g]))

  const currentBot = activeView.kind === 'chat' && activeView.channelType === 'dm' ? botsById[activeView.channelId] : null
  const currentGroup = activeView.kind === 'chat' && activeView.channelType === 'group' ? groupsById[activeView.channelId] : null
  const currentChannelKey =
    activeView.kind === 'chat' ? channelKey(activeView.channelType, activeView.channelId) : ''
  const currentMessages = currentChannelKey ? messagesByChannel[currentChannelKey] || [] : []

  const isCurrentChannelRunning =
    activeView.kind === 'chat' &&
    Object.entries(runningChannels).some(
      ([k, v]) =>
        v &&
        (k === currentChannelKey || k.startsWith(`${activeView.channelType}:${activeView.channelId}:`)),
    )

  const browserPaneBot = browserPaneBotId ? botsById[browserPaneBotId] : null
  const browserHandoffForPane = browserPaneBotId
    ? approvals.find(
        (a) =>
          a.kind === 'browser_handoff' &&
          a.status === 'pending' &&
          (a.botId === browserPaneBotId || a.detail?.botId === browserPaneBotId),
      )
    : null

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-zinc-950 text-zinc-100">
      {/* Left Roster Sidebar */}
      <Sidebar
        bots={bots}
        groups={groups}
        routines={routines}
        memories={memories}
        approvals={approvals}
        imChannels={imChannels}
        agy={agy}
        browsers={browsers}
        runningChannels={runningChannels}
        activeView={activeView}
        onSelectChannel={(channelType, channelId) => {
          setActiveView({ kind: 'chat', channelType, channelId })
          if (browserPaneBotId && channelType === 'dm' && botsById[channelId]?.browserEnabled !== false) {
            setBrowserPaneBotId(channelId)
          }
        }}
        onSelectPage={(kind) => {
          setActiveView({ kind })
          setBrowserPaneBotId('')
        }}
        onCreateBot={() => setTeamModal({ mode: 'create-bot', initialItem: null })}
        onCreateGroup={() => setTeamModal({ mode: 'create-group', initialItem: null })}
        onLogout={handleLogout}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      {/* Main Content Area */}
      <main className="flex-1 flex min-w-0 h-full overflow-hidden relative">
        {activeView.kind === 'chat' && (
          <>
            <ChatView
              channelType={activeView.channelType}
              channelId={activeView.channelId}
              bot={currentBot}
              group={currentGroup}
              bots={bots}
              messages={currentMessages}
              loadingMessages={loadingChannelKey === currentChannelKey && currentMessages.length === 0}
              approvals={approvals}
              isRunning={isCurrentChannelRunning}
              browserOpen={Boolean(browserPaneBot && browserPaneBot.id === currentBot?.id)}
              browserStatus={currentBot ? browsers[currentBot.id] : null}
              onToggleBrowser={() => {
                if (!currentBot) return
                setBrowserPaneBotId((cur) => (cur === currentBot.id ? '' : currentBot.id))
              }}
              onOpenBrowserForBot={(botId) => {
                if (botId) setBrowserPaneBotId(botId)
              }}
              onEditTeamItem={(kind, item) => {
                if (!item) return
                setTeamModal({ mode: kind === 'bot' ? 'edit-bot' : 'edit-group', initialItem: item })
              }}
              onResolveApproval={handleResolveApproval}
              onResetSession={handleResetSession}
              onClearMessages={handleClearMessages}
              onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
              onNotify={notify}
            />

            {browserPaneBot && (
              <BrowserPane
                bot={browserPaneBot}
                status={browsers[browserPaneBot.id] || null}
                handoffApproval={browserHandoffForPane}
                onStatusChange={(botId, st) => {
                  setBrowsers((prev) => ({ ...prev, [botId]: st }))
                }}
                onResolveApproval={handleResolveApproval}
                onClose={() => setBrowserPaneBotId('')}
                onNotify={notify}
              />
            )}
          </>
        )}

        {activeView.kind === 'routines' && (
          <RoutinesView
            routines={routines}
            bots={bots}
            groups={groups}
            onRefresh={() => api.listRoutines().then((r) => setRoutines(r.routines || [])).catch(() => {})}
            onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
            onNotify={notify}
          />
        )}

        {activeView.kind === 'memory' && (
          <MemoryView
            memories={memories}
            bots={bots}
            onRefresh={() => api.listMemories().then((r) => setMemories(r.memories || [])).catch(() => {})}
            onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
            onNotify={notify}
          />
        )}

        {activeView.kind === 'settings' && (
          <SettingsView
            agy={agy}
            imChannels={imChannels}
            imBindings={imBindings}
            bots={bots}
            groups={groups}
            onAgyUpdate={(next) => setAgy(next)}
            onRefreshState={loadState}
            onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
            onNotify={notify}
          />
        )}
      </main>

      {/* Create / Edit Bot or Group Modal */}
      {teamModal && (
        <TeamModal
          mode={teamModal.mode}
          initialItem={teamModal.initialItem}
          bots={bots}
          agyModels={agy?.models || []}
          onClose={() => setTeamModal(null)}
          onSaved={(kind, item, isNew) => {
            if (kind === 'bot' && item) {
              setBots((prev) => upsertById(prev, item))
              if (isNew) setActiveView({ kind: 'chat', channelType: 'dm', channelId: item.id })
              notify(isNew ? `Created bot "${item.name}"` : `Updated bot "${item.name}"`, 'success')
            } else if (kind === 'group' && item) {
              setGroups((prev) => upsertById(prev, item))
              if (isNew) setActiveView({ kind: 'chat', channelType: 'group', channelId: item.id })
              notify(isNew ? `Created group "${item.name}"` : `Updated group "${item.name}"`, 'success')
            }
          }}
          onDeleted={(kind, deletedId) => {
            const main = bots.find((b) => b.isMain) || bots[0]
            if (kind === 'bot') {
              setBots((prev) => prev.filter((b) => b.id !== deletedId))
              if (browserPaneBotId === deletedId) setBrowserPaneBotId('')
              if (activeView.kind === 'chat' && activeView.channelType === 'dm' && activeView.channelId === deletedId && main) {
                setActiveView({ kind: 'chat', channelType: 'dm', channelId: main.id })
              }
              notify('Bot deleted', 'success')
            } else {
              setGroups((prev) => prev.filter((g) => g.id !== deletedId))
              if (activeView.kind === 'chat' && activeView.channelType === 'group' && activeView.channelId === deletedId && main) {
                setActiveView({ kind: 'chat', channelType: 'dm', channelId: main.id })
              }
              notify('Group deleted', 'success')
            }
          }}
          onNotify={notify}
        />
      )}

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-xl backdrop-blur-md text-xs ${
                t.tone === 'error'
                  ? 'bg-rose-950/90 border-rose-500/40 text-rose-200'
                  : t.tone === 'success'
                    ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                    : 'bg-zinc-900/95 border-zinc-700/80 text-zinc-200'
              }`}
            >
              {t.tone === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : t.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Info className="w-4 h-4 text-indigo-400 shrink-0" />
              )}
              <span className="flex-1">{t.text}</span>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
