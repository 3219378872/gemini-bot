import { useEffect, useState } from 'react'
import {
  SlidersHorizontal,
  RefreshCw,
  Loader2,
  CheckCircle2,
  XCircle,
  Send,
  MessageSquare,
  Trash2,
  Menu,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronRight,
  Cpu,
  Link2,
} from 'lucide-react'
import { api, formatTime } from '../api.js'

function StatusPill({ status, connected, detail }) {
  const isReady = connected || status === 'ready'
  const isTrying = status === 'connecting' || status === 'retrying'
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
        isReady
          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
          : isTrying
            ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
            : 'bg-zinc-800/90 border-zinc-700 text-zinc-400'
      }`}
      title={detail || status}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          isReady ? 'bg-emerald-400' : isTrying ? 'bg-amber-400 animate-pulse' : 'bg-zinc-500'
        }`}
      />
      <span>{isReady ? 'Connected' : isTrying ? status : 'Disconnected'}</span>
    </span>
  )
}

export default function SettingsView({
  agy = null,
  imChannels = [],
  imBindings = [],
  bots = [],
  groups = [],
  onAgyUpdate,
  onRefreshState,
  onOpenMobileSidebar,
  onNotify,
}) {
  const tgChannel = imChannels.find((c) => c.id === 'telegram') || { enabled: false, config: {}, status: 'disconnected' }
  const fsChannel = imChannels.find((c) => c.id === 'feishu') || { enabled: false, config: {}, status: 'disconnected' }

  // Agy panel state
  const [refreshingAgy, setRefreshingAgy] = useState(false)
  const [showQuota, setShowQuota] = useState(false)

  // Telegram form state
  const [tgEnabled, setTgEnabled] = useState(Boolean(tgChannel.enabled))
  const [tgToken, setTgToken] = useState(tgChannel.config?.token || '')
  const [tgShowToken, setTgShowToken] = useState(false)
  const [tgAllow, setTgAllow] = useState(tgChannel.config?.allowedUserIds || '')
  const [tgBusy, setTgBusy] = useState('')
  const [tgFeedback, setTgFeedback] = useState(null)

  // Feishu form state
  const [fsEnabled, setFsEnabled] = useState(Boolean(fsChannel.enabled))
  const [fsAppId, setFsAppId] = useState(fsChannel.config?.appId || '')
  const [fsAppSecret, setFsAppSecret] = useState(fsChannel.config?.appSecret || '')
  const [fsShowSecret, setFsShowSecret] = useState(false)
  const [fsDomain, setFsDomain] = useState(fsChannel.config?.domain || 'feishu')
  const [fsAllow, setFsAllow] = useState(fsChannel.config?.allowedUserIds || '')
  const [fsBusy, setFsBusy] = useState('')
  const [fsFeedback, setFsFeedback] = useState(null)

  useEffect(() => {
    setTgEnabled(Boolean(tgChannel.enabled))
    setTgToken(tgChannel.config?.token || '')
    setTgAllow(tgChannel.config?.allowedUserIds || '')
  }, [tgChannel.updatedAt, tgChannel.enabled])

  useEffect(() => {
    setFsEnabled(Boolean(fsChannel.enabled))
    setFsAppId(fsChannel.config?.appId || '')
    setFsAppSecret(fsChannel.config?.appSecret || '')
    setFsDomain(fsChannel.config?.domain || 'feishu')
    setFsAllow(fsChannel.config?.allowedUserIds || '')
  }, [fsChannel.updatedAt, fsChannel.enabled])

  const botsById = Object.fromEntries(bots.map((b) => [b.id, b]))
  const groupsById = Object.fromEntries(groups.map((g) => [g.id, g]))

  async function handleRefreshAgy() {
    setRefreshingAgy(true)
    try {
      const next = await api.refreshAgy()
      onAgyUpdate?.(next)
      onNotify?.('Antigravity status, models & quota refreshed', 'success')
    } catch (err) {
      onNotify?.(`Refresh failed: ${err.message}`, 'error')
    } finally {
      setRefreshingAgy(false)
    }
  }

  async function handleTestTelegram() {
    setTgBusy('test')
    setTgFeedback(null)
    try {
      const res = await api.testImChannel('telegram', {
        token: tgToken.trim(),
        allowedUserIds: tgAllow.trim(),
      })
      setTgFeedback({
        ok: true,
        text: `Verified bot ${res?.account?.name || res?.account?.id || 'successfully'}!`,
      })
    } catch (err) {
      setTgFeedback({ ok: false, text: err.message || 'Connection test failed' })
    } finally {
      setTgBusy('')
    }
  }

  async function handleSaveTelegram(e) {
    e.preventDefault()
    setTgBusy('save')
    setTgFeedback(null)
    try {
      await api.saveImChannel('telegram', {
        enabled: tgEnabled,
        config: {
          token: tgToken.trim(),
          allowedUserIds: tgAllow.trim(),
        },
      })
      setTgFeedback({ ok: true, text: tgEnabled ? 'Telegram saved & connecting.' : 'Telegram saved (disabled).' })
      onRefreshState?.()
    } catch (err) {
      setTgFeedback({ ok: false, text: err.message || 'Save failed' })
    } finally {
      setTgBusy('')
    }
  }

  async function handleTestFeishu() {
    setFsBusy('test')
    setFsFeedback(null)
    try {
      const res = await api.testImChannel('feishu', {
        appId: fsAppId.trim(),
        appSecret: fsAppSecret.trim(),
        domain: fsDomain,
        allowedUserIds: fsAllow.trim(),
      })
      setFsFeedback({
        ok: true,
        text: `Verified app ${res?.account?.name || res?.account?.id || 'successfully'}!`,
      })
    } catch (err) {
      setFsFeedback({ ok: false, text: err.message || 'Connection test failed' })
    } finally {
      setFsBusy('')
    }
  }

  async function handleSaveFeishu(e) {
    e.preventDefault()
    setFsBusy('save')
    setFsFeedback(null)
    try {
      await api.saveImChannel('feishu', {
        enabled: fsEnabled,
        config: {
          appId: fsAppId.trim(),
          appSecret: fsAppSecret.trim(),
          domain: fsDomain,
          allowedUserIds: fsAllow.trim(),
        },
      })
      setFsFeedback({ ok: true, text: fsEnabled ? 'Feishu/Lark saved & connecting.' : 'Feishu/Lark saved (disabled).' })
      onRefreshState?.()
    } catch (err) {
      setFsFeedback({ ok: false, text: err.message || 'Save failed' })
    } finally {
      setFsBusy('')
    }
  }

  async function handleDeleteBinding(b) {
    if (!window.confirm(`Remove IM binding for ${b.platform} chat "${b.chatName || b.chatId}"?`)) return
    try {
      await api.deleteImBinding(b.id)
      onNotify?.('IM binding removed', 'success')
      onRefreshState?.()
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  function renderBindingTarget(b) {
    if (b.targetType === 'group') {
      const g = groupsById[b.targetId]
      return g ? `${g.avatar || '💬'} ${g.name}` : `group:${b.targetId}`
    }
    const bot = botsById[b.targetId]
    return bot ? `${bot.avatar || '🤖'} ${bot.name}` : `dm:${b.targetId}`
  }

  const agyModels = Array.isArray(agy?.models) ? agy.models : []

  return (
    <div className="flex flex-col h-full flex-1 bg-zinc-950 overflow-hidden">
      {/* Header */}
      <header className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-zinc-800/80 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="md:hidden p-1.5 -ml-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">IM Bridges & Antigravity Runtime</h2>
            <p className="text-xs text-zinc-500">Monitor your local Agy runtime and connect Telegram or Feishu / Lark bots.</p>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        <div className="max-w-5xl mx-auto space-y-6">
          {/* Antigravity (agy) Panel */}
          <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/90 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500/25 to-violet-500/25 border border-indigo-500/35 flex items-center justify-center text-indigo-300">
                  <Cpu className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">Antigravity CLI Runtime (`agy`)</h3>
                  <p className="text-[11px] text-zinc-500 font-mono">{agy?.agyBin || 'agy'}</p>
                </div>
              </div>

              <button
                type="button"
                disabled={refreshingAgy}
                onClick={handleRefreshAgy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingAgy ? 'animate-spin text-indigo-400' : ''}`} />
                <span>Refresh Models & Quota</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 p-3">
                <div className="text-[11px] text-zinc-500">CLI Version</div>
                <div className="text-sm font-semibold text-zinc-100 mt-0.5 truncate font-mono">
                  {agy?.installed ? agy.version : 'Not Found'}
                </div>
              </div>
              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 p-3">
                <div className="text-[11px] text-zinc-500">Auth Status</div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  {agy?.signedIn ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span className="text-sm font-semibold text-emerald-300">Signed In</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-sm font-semibold text-amber-300">Not Signed In</span>
                    </>
                  )}
                </div>
              </div>
              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 p-3">
                <div className="text-[11px] text-zinc-500">Active ACP Sessions</div>
                <div className="text-sm font-semibold text-zinc-100 mt-0.5">
                  {agy?.activeSessions ?? 0}
                </div>
              </div>
              <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 p-3">
                <div className="text-[11px] text-zinc-500">Discovered Models</div>
                <div className="text-sm font-semibold text-zinc-100 mt-0.5">
                  {agyModels.length}
                </div>
              </div>
            </div>

            {/* Models Chips */}
            {agyModels.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-zinc-400 mb-2">Available Models</div>
                <div className="flex flex-wrap gap-1.5">
                  {agyModels.map((m) => {
                    const id = typeof m === 'string' ? m : m.modelId || m.id
                    return (
                      <span
                        key={id}
                        className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] font-mono text-indigo-200"
                      >
                        {id}
                      </span>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Quota JSON Viewer */}
            <div>
              <button
                type="button"
                onClick={() => setShowQuota((s) => !s)}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
              >
                {showQuota ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                <span>Quota JSON Viewer</span>
              </button>
              {showQuota && (
                <pre className="mt-2 p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-64">
                  {agy?.quota ? JSON.stringify(agy.quota, null, 2) : 'No quota snapshot loaded yet. Click "Refresh Models & Quota".'}
                </pre>
              )}
            </div>
          </section>

          {/* IM Channel Cards */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Telegram Bot Card */}
            <form
              onSubmit={handleSaveTelegram}
              className="rounded-2xl bg-zinc-900/70 border border-zinc-800/90 p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
                      <Send className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-100">Telegram Bot</h3>
                      <p className="text-[11px] text-zinc-500">
                        {tgChannel.account?.name || tgChannel.statusDetail || 'Long-polling Bot API bridge'}
                      </p>
                    </div>
                  </div>
                  <StatusPill
                    status={tgChannel.status}
                    connected={tgChannel.connected}
                    detail={tgChannel.statusDetail}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Bot Token</label>
                  <div className="relative">
                    <input
                      type={tgShowToken ? 'text' : 'password'}
                      value={tgToken}
                      onChange={(e) => setTgToken(e.target.value)}
                      placeholder="123456789:AAH..."
                      className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none pl-3 pr-9 py-2 text-xs font-mono text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => setTgShowToken((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 cursor-pointer"
                    >
                      {tgShowToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Allowed User IDs <span className="text-zinc-500 font-normal">(comma-separated, optional)</span>
                  </label>
                  <input
                    type="text"
                    value={tgAllow}
                    onChange={(e) => setTgAllow(e.target.value)}
                    placeholder="Leave blank to allow any sender"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs font-mono text-zinc-100"
                  />
                </div>

                <label className="flex items-center justify-between p-3 rounded-xl bg-zinc-950 border border-zinc-800 cursor-pointer">
                  <span className="text-xs font-medium text-zinc-200">Enable Telegram Bridge</span>
                  <input
                    type="checkbox"
                    checked={tgEnabled}
                    onChange={(e) => setTgEnabled(e.target.checked)}
                    className="accent-indigo-500 w-4 h-4"
                  />
                </label>

                {tgFeedback && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs border ${
                      tgFeedback.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                    }`}
                  >
                    {tgFeedback.text}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800/70">
                <button
                  type="button"
                  disabled={Boolean(tgBusy) || !tgToken.trim()}
                  onClick={handleTestTelegram}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 transition cursor-pointer"
                >
                  {tgBusy === 'test' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Test Connection</span>
                </button>
                <button
                  type="submit"
                  disabled={Boolean(tgBusy)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-medium text-white transition cursor-pointer"
                >
                  {tgBusy === 'save' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{tgEnabled ? 'Save & Connect' : 'Save'}</span>
                </button>
              </div>
            </form>

            {/* Feishu / Lark Card */}
            <form
              onSubmit={handleSaveFeishu}
              className="rounded-2xl bg-zinc-900/70 border border-zinc-800/90 p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-400">
                      <MessageSquare className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-100">Feishu / Lark</h3>
                      <p className="text-[11px] text-zinc-500">
                        {fsChannel.account?.name || fsChannel.statusDetail || 'Long-connection WebSocket event bridge'}
                      </p>
                    </div>
                  </div>
                  <StatusPill
                    status={fsChannel.status}
                    connected={fsChannel.connected}
                    detail={fsChannel.statusDetail}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">App ID</label>
                    <input
                      type="text"
                      value={fsAppId}
                      onChange={(e) => setFsAppId(e.target.value)}
                      placeholder="cli_a1b2c3..."
                      className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">Domain</label>
                    <select
                      value={fsDomain}
                      onChange={(e) => setFsDomain(e.target.value)}
                      className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs text-zinc-100"
                    >
                      <option value="feishu">Feishu (open.feishu.cn)</option>
                      <option value="lark">Lark (open.larksuite.com)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">App Secret</label>
                  <div className="relative">
                    <input
                      type={fsShowSecret ? 'text' : 'password'}
                      value={fsAppSecret}
                      onChange={(e) => setFsAppSecret(e.target.value)}
                      placeholder="App Secret"
                      className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none pl-3 pr-9 py-2 text-xs font-mono text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => setFsShowSecret((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 cursor-pointer"
                    >
                      {fsShowSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Allowed User IDs <span className="text-zinc-500 font-normal">(open_id, comma-separated)</span>
                  </label>
                  <input
                    type="text"
                    value={fsAllow}
                    onChange={(e) => setFsAllow(e.target.value)}
                    placeholder="Leave blank to allow any sender"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs font-mono text-zinc-100"
                  />
                </div>

                <label className="flex items-center justify-between p-3 rounded-xl bg-zinc-950 border border-zinc-800 cursor-pointer">
                  <span className="text-xs font-medium text-zinc-200">Enable Feishu / Lark Bridge</span>
                  <input
                    type="checkbox"
                    checked={fsEnabled}
                    onChange={(e) => setFsEnabled(e.target.checked)}
                    className="accent-indigo-500 w-4 h-4"
                  />
                </label>

                {fsFeedback && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs border ${
                      fsFeedback.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                    }`}
                  >
                    {fsFeedback.text}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800/70">
                <button
                  type="button"
                  disabled={Boolean(fsBusy) || !fsAppId.trim() || !fsAppSecret.trim()}
                  onClick={handleTestFeishu}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 transition cursor-pointer"
                >
                  {fsBusy === 'test' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Test Connection</span>
                </button>
                <button
                  type="submit"
                  disabled={Boolean(fsBusy)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-medium text-white transition cursor-pointer"
                >
                  {fsBusy === 'save' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{fsEnabled ? 'Save & Connect' : 'Save'}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Active IM Bindings Table */}
          <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/90 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-800/80 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-semibold text-zinc-100">
                  Active IM Bindings ({imBindings.length})
                </h3>
              </div>
              <span className="text-[11px] text-zinc-500 font-mono">
                IM commands: /team · /use &lt;bot&gt; · /new · /stop · /status
              </span>
            </div>

            {imBindings.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-zinc-500">
                No IM chats bound yet. Message your connected Telegram or Feishu bot to auto-bind it to Chief.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-950/70 text-[11px] uppercase tracking-wider text-zinc-500 border-b border-zinc-800/80">
                    <tr>
                      <th className="px-4 py-2.5">Platform</th>
                      <th className="px-4 py-2.5">Chat</th>
                      <th className="px-4 py-2.5">Bound Target</th>
                      <th className="px-4 py-2.5">Created</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {imBindings.map((b) => (
                      <tr key={b.id} className="hover:bg-zinc-900/60">
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 uppercase text-[10px] font-medium text-zinc-300">
                            {b.platform}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-zinc-200 font-medium">{b.chatName || b.chatId}</div>
                          {b.chatName && b.chatName !== b.chatId && (
                            <div className="text-[10px] font-mono text-zinc-500">{b.chatId}</div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-zinc-200">{renderBindingTarget(b)}</td>
                        <td className="px-4 py-2.5 text-zinc-500">{formatTime(b.createdAt)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteBinding(b)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 transition cursor-pointer"
                            title="Delete binding"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
