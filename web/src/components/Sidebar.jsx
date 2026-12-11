import {
  Sparkles,
  Crown,
  Plus,
  Clock,
  Brain,
  SlidersHorizontal,
  LogOut,
  Loader2,
  Globe,
  Lock,
  Users,
  X,
} from 'lucide-react'

export default function Sidebar({
  bots = [],
  groups = [],
  routines = [],
  memories = [],
  approvals = [],
  imChannels = [],
  agy = null,
  browsers = {},
  runningChannels = {},
  activeView,
  onSelectChannel,
  onSelectPage,
  onCreateBot,
  onCreateGroup,
  onLogout,
  mobileOpen = false,
  onCloseMobile,
}) {
  // Chief pinned first
  const sortedBots = [...bots].sort((a, b) => {
    if (a.isMain && !b.isMain) return -1
    if (!a.isMain && b.isMain) return 1
    return 0
  })

  const agyReady = Boolean(agy?.installed && agy?.signedIn)
  const agyInstalledOnly = Boolean(agy?.installed && !agy?.signedIn)
  const enabledRoutines = routines.filter((r) => r.enabled).length
  const connectedIm = imChannels.filter((c) => c.connected || c.status === 'ready').length

  const pendingForChannel = (type, id) =>
    approvals.filter((a) => a.channelType === type && a.channelId === id && a.status === 'pending').length

  const isBotRunning = (botId) => {
    if (runningChannels[`dm:${botId}`]) return true
    return Object.entries(runningChannels).some(([k, v]) => v && k.endsWith(`:${botId}`))
  }

  const isGroupRunning = (groupId) =>
    Object.entries(runningChannels).some(([k, v]) => v && k.startsWith(`group:${groupId}:`))

  const navContent = (
    <aside className="flex flex-col h-full w-68 lg:w-72 bg-zinc-950 border-r border-zinc-800/80 select-none">
      {/* Brand Header */}
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-zinc-800/80 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 via-violet-500 to-purple-600 flex items-center justify-center shadow-md shadow-indigo-500/20 shrink-0">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-sm text-zinc-100 tracking-tight truncate">Gemini Bot</span>
            </div>
            <button
              type="button"
              onClick={() => {
                onSelectPage('settings')
                onCloseMobile?.()
              }}
              className="flex items-center gap-1.5 text-[11px] text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
              title={agy?.version ? `agy ${agy.version}` : 'Antigravity status'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  agyReady
                    ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]'
                    : agyInstalledOnly
                      ? 'bg-amber-400'
                      : 'bg-rose-400'
                }`}
              />
              <span className="truncate">
                {agyReady ? 'Agy Live' : agyInstalledOnly ? 'Agy Sign-in Needed' : 'Agy Offline'}
              </span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
          {mobileOpen && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="md:hidden p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer"
              aria-label="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Roster */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {/* Bots Section */}
        <div>
          <div className="flex items-center justify-between px-2 mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Bots ({sortedBots.length})
            </span>
            <button
              type="button"
              onClick={() => {
                onCreateBot?.()
                onCloseMobile?.()
              }}
              className="flex items-center gap-1 text-[11px] font-medium text-indigo-400 hover:text-indigo-300 px-1.5 py-0.5 rounded-md hover:bg-indigo-500/10 transition cursor-pointer"
              title="Create new bot"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Bot</span>
            </button>
          </div>

          <div className="space-y-0.5">
            {sortedBots.map((bot) => {
              const selected =
                activeView.kind === 'chat' &&
                activeView.channelType === 'dm' &&
                activeView.channelId === bot.id
              const running = isBotRunning(bot.id)
              const pending = pendingForChannel('dm', bot.id)
              const browserRunning = Boolean(browsers[bot.id]?.running)
              const browserTakeover = Boolean(browsers[bot.id]?.takeover)

              return (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => {
                    onSelectChannel('dm', bot.id)
                    onCloseMobile?.()
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition cursor-pointer group ${
                    selected
                      ? 'bg-indigo-500/15 text-zinc-100 border border-indigo-500/30 shadow-sm'
                      : 'text-zinc-300 hover:bg-zinc-900/90 border border-transparent'
                  }`}
                >
                  <div className="relative shrink-0">
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center text-base ${
                        bot.isMain
                          ? 'bg-gradient-to-br from-indigo-500/25 to-violet-500/25 border border-indigo-500/35'
                          : 'bg-zinc-900 border border-zinc-800'
                      }`}
                    >
                      {bot.avatar || '🤖'}
                    </div>
                    {running && (
                      <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-zinc-950 flex items-center justify-center">
                        <Loader2 className="w-3 h-3 text-indigo-400 animate-spin" />
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-medium truncate">{bot.name}</span>
                      {bot.isMain && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-indigo-500/20 text-indigo-300 text-[10px] font-medium shrink-0"
                          title="Main Team Coordinator"
                        >
                          <Crown className="w-2.5 h-2.5" />
                          <span>Chief</span>
                        </span>
                      )}
                      {bot.isPrivate && (
                        <Lock className="w-3 h-3 text-zinc-500 shrink-0" title="Private bot" />
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-500 truncate">
                      {bot.role || bot.model || 'Antigravity Agent'}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {browserRunning && (
                      <Globe
                        className={`w-3.5 h-3.5 ${browserTakeover ? 'text-amber-400 animate-pulse' : 'text-emerald-400'}`}
                        title={browserTakeover ? 'Browser awaiting human takeover' : 'Live browser running'}
                      />
                    )}
                    {pending > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-semibold">
                        {pending}
                      </span>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* Groups Section */}
        <div>
          <div className="flex items-center justify-between px-2 mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Groups ({groups.length})
            </span>
            <button
              type="button"
              onClick={() => {
                onCreateGroup?.()
                onCloseMobile?.()
              }}
              className="flex items-center gap-1 text-[11px] font-medium text-indigo-400 hover:text-indigo-300 px-1.5 py-0.5 rounded-md hover:bg-indigo-500/10 transition cursor-pointer"
              title="Create new group"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Group</span>
            </button>
          </div>

          {groups.length === 0 ? (
            <button
              type="button"
              onClick={() => {
                onCreateGroup?.()
                onCloseMobile?.()
              }}
              className="w-full px-3 py-2.5 rounded-xl border border-dashed border-zinc-800 hover:border-zinc-700 text-xs text-zinc-500 hover:text-zinc-300 flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Create a multi-bot group</span>
            </button>
          ) : (
            <div className="space-y-0.5">
              {groups.map((group) => {
                const selected =
                  activeView.kind === 'chat' &&
                  activeView.channelType === 'group' &&
                  activeView.channelId === group.id
                const running = isGroupRunning(group.id)
                const pending = pendingForChannel('group', group.id)

                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => {
                      onSelectChannel('group', group.id)
                      onCloseMobile?.()
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition cursor-pointer ${
                      selected
                        ? 'bg-indigo-500/15 text-zinc-100 border border-indigo-500/30 shadow-sm'
                        : 'text-zinc-300 hover:bg-zinc-900/90 border border-transparent'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <div className="w-8 h-8 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center text-base">
                        {group.avatar || '💬'}
                      </div>
                      {running && (
                        <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-zinc-950 flex items-center justify-center">
                          <Loader2 className="w-3 h-3 text-indigo-400 animate-spin" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-medium truncate">{group.name}</span>
                      </div>
                      <p className="text-[11px] text-zinc-500 truncate">
                        {group.memberIds?.length || 0} member{(group.memberIds?.length || 0) === 1 ? '' : 's'}
                        {group.description ? ` · ${group.description}` : ''}
                      </p>
                    </div>
                    {pending > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-semibold shrink-0">
                        {pending}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Navigation Tabs */}
      <div className="p-2.5 border-t border-zinc-800/80 space-y-1 shrink-0 bg-zinc-950/90">
        {[
          {
            id: 'routines',
            label: 'Routines',
            icon: Clock,
            badge: enabledRoutines > 0 ? String(enabledRoutines) : null,
          },
          {
            id: 'memory',
            label: 'Memory',
            icon: Brain,
            badge: memories.length > 0 ? String(memories.length) : null,
          },
          {
            id: 'settings',
            label: 'IM & Settings',
            icon: SlidersHorizontal,
            badge: connectedIm > 0 ? `${connectedIm} live` : null,
            badgeHighlight: connectedIm > 0,
          },
        ].map((item) => {
          const Icon = item.icon
          const active = activeView.kind === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectPage(item.id)
                onCloseMobile?.()
              }}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${
                active
                  ? 'bg-zinc-800/90 text-zinc-100 border border-zinc-700/70'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className={`w-4 h-4 ${active ? 'text-indigo-400' : 'text-zinc-500'}`} />
                <span>{item.label}</span>
              </span>
              {item.badge && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium ${
                    item.badgeHighlight
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </aside>
  )

  return (
    <>
      {/* Desktop Sidebar */}
      <div className="hidden md:flex h-full shrink-0">{navContent}</div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-xs" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{navContent}</div>
        </div>
      )}
    </>
  )
}
