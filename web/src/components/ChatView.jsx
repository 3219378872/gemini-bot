import { useEffect, useRef, useState } from 'react'
import {
  Menu,
  Globe,
  Pencil,
  RotateCcw,
  Trash2,
  Paperclip,
  Send,
  Square,
  X,
  Loader2,
  ShieldAlert,
  Check,
  Hand,
  FileText,
  Sparkles,
  Users,
  AtSign,
  ChevronDown,
  ChevronRight,
} from 'lucide-react'
import { api, fileToBase64 } from '../api.js'
import MessageBubble from './MessageBubble.jsx'

function ApprovalCard({ approval, bot, onResolve, onOpenBrowser }) {
  const [busy, setBusy] = useState(false)
  const [showDetail, setShowDetail] = useState(false)
  const isBrowser = approval.kind === 'browser_handoff'
  const reason = approval.detail?.reason || approval.detail?.description || ''

  async function decide(decision) {
    setBusy(true)
    try {
      await onResolve(approval.id, decision)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={`rounded-xl border p-3.5 shadow-lg ${
        isBrowser
          ? 'bg-amber-500/10 border-amber-500/35'
          : 'bg-indigo-500/10 border-indigo-500/35'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
              isBrowser
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-indigo-500/20 text-indigo-300'
            }`}
          >
            {isBrowser ? <Hand className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center flex-wrap gap-1.5">
              <span className="text-xs font-semibold text-zinc-100">{approval.title}</span>
              {bot && (
                <span className="text-[11px] text-zinc-400">
                  · {bot.avatar} {bot.name}
                </span>
              )}
            </div>
            {reason && <p className="text-xs text-zinc-300 mt-0.5 whitespace-pre-wrap">{reason}</p>}
            {!isBrowser && approval.detail && Object.keys(approval.detail).length > 0 && (
              <button
                type="button"
                onClick={() => setShowDetail((s) => !s)}
                className="inline-flex items-center gap-1 text-[11px] text-indigo-300/90 hover:text-indigo-200 mt-1 cursor-pointer"
              >
                {showDetail ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                <span>{showDetail ? 'Hide request details' : 'Inspect request details'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-1.5 shrink-0">
          {isBrowser && (
            <button
              type="button"
              onClick={() => onOpenBrowser?.(approval.botId || approval.detail?.botId)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-medium transition cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Open Live Browser</span>
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => decide('approve')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-medium transition cursor-pointer"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            <span>{isBrowser ? 'Done / Resume Bot' : 'Approve'}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => decide('reject')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-rose-500/20 border border-zinc-700 hover:border-rose-500/40 text-zinc-300 hover:text-rose-200 text-xs font-medium transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>Reject</span>
          </button>
        </div>
      </div>

      {showDetail && (
        <pre className="mt-2.5 p-2.5 rounded-lg bg-zinc-950/90 border border-zinc-800 text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-48">
          {JSON.stringify(approval.detail, null, 2)}
        </pre>
      )}
    </div>
  )
}

export default function ChatView({
  channelType,
  channelId,
  bot,
  group,
  bots = [],
  messages = [],
  loadingMessages = false,
  approvals = [],
  isRunning = false,
  browserOpen = false,
  browserStatus = null,
  onToggleBrowser,
  onOpenBrowserForBot,
  onEditTeamItem,
  onResolveApproval,
  onResetSession,
  onClearMessages,
  onOpenMobileSidebar,
  onNotify,
}) {
  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState([])
  const [uploading, setUploading] = useState(false)
  const [sending, setSending] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [resetting, setResetting] = useState(false)

  const scrollRef = useRef(null)
  const bottomRef = useRef(null)
  const textareaRef = useRef(null)
  const fileInputRef = useRef(null)
  const stickToBottomRef = useRef(true)

  const botsById = Object.fromEntries(bots.map((b) => [b.id, b]))
  const groupMembers =
    channelType === 'group' && group
      ? (group.memberIds || []).map((id) => botsById[id]).filter(Boolean)
      : []

  const channelApprovals = approvals.filter(
    (a) => a.channelType === channelType && a.channelId === channelId && a.status === 'pending',
  )

  // Reset stick-to-bottom when switching channel
  useEffect(() => {
    stickToBottomRef.current = true
    setInput('')
    setAttachments([])
  }, [channelType, channelId])

  // Auto-scroll when near bottom
  useEffect(() => {
    if (stickToBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' })
    }
  }, [messages, channelApprovals.length])

  // Auto-grow composer textarea
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [input])

  function handleScroll() {
    const el = scrollRef.current
    if (!el) return
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    stickToBottomRef.current = dist < 120
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || [])
    if (!files.length) return
    setUploading(true)
    try {
      const uploaded = []
      for (const file of files) {
        const dataBase64 = await fileToBase64(file)
        const res = await api.uploadFile({
          name: file.name || 'attachment',
          mimeType: file.type || 'application/octet-stream',
          dataBase64,
        })
        if (res?.attachment) uploaded.push(res.attachment)
      }
      if (uploaded.length) {
        setAttachments((prev) => [...prev, ...uploaded])
      }
    } catch (err) {
      onNotify?.(`Upload failed: ${err.message}`, 'error')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handlePaste(e) {
    const items = Array.from(e.clipboardData?.items || [])
    const imageFiles = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean)
    if (imageFiles.length > 0) {
      e.preventDefault()
      await uploadFiles(imageFiles)
    }
  }

  async function handleSend() {
    const trimmed = input.trim()
    if (!trimmed && attachments.length === 0) return
    if (sending) return

    setSending(true)
    stickToBottomRef.current = true
    const payload = { content: trimmed, attachments }
    setInput('')
    setAttachments([])

    try {
      await api.sendMessage(channelType, channelId, payload)
    } catch (err) {
      setInput(trimmed)
      setAttachments(payload.attachments)
      onNotify?.(`Failed to send: ${err.message}`, 'error')
    } finally {
      setSending(false)
      textareaRef.current?.focus()
    }
  }

  async function handleCancel() {
    setCancelling(true)
    try {
      await api.cancelChannel(channelType, channelId)
    } catch (err) {
      onNotify?.(`Cancel failed: ${err.message}`, 'error')
    } finally {
      setCancelling(false)
    }
  }

  async function handleReset() {
    setResetting(true)
    try {
      await onResetSession?.(channelType, channelId)
    } finally {
      setResetting(false)
    }
  }

  async function handleClear() {
    const label = channelType === 'dm' ? bot?.name || channelId : group?.name || channelId
    if (!window.confirm(`Clear all messages and reset the session for "${label}"?`)) return
    await onClearMessages?.(channelType, channelId)
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      handleSend()
    }
  }

  function insertMention(member) {
    const tag = `@${member.id} `
    setInput((prev) => (prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${tag}` : tag))
    textareaRef.current?.focus()
  }

  const title = channelType === 'dm' ? bot?.name || channelId : group?.name || channelId
  const avatar = channelType === 'dm' ? bot?.avatar || '🤖' : group?.avatar || '💬'
  const subtitle =
    channelType === 'dm'
      ? bot?.role || 'Antigravity Assistant'
      : group?.description || `${groupMembers.length} group members`

  const canOpenBrowser = channelType === 'dm' && bot?.browserEnabled !== false

  return (
    <div className="flex flex-col h-full min-w-0 flex-1 bg-zinc-950">
      {/* Header */}
      <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-md shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="md:hidden p-1.5 -ml-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="w-9 h-9 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-lg shrink-0">
            {avatar}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-zinc-100 truncate">{title}</h2>
              {channelType === 'dm' && bot && (
                <div className="hidden sm:flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[10px] font-mono text-zinc-400">
                    {bot.model || 'default'}
                  </span>
                  {bot.effort && (
                    <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/25 text-[10px] text-indigo-300">
                      {bot.effort}
                    </span>
                  )}
                  {bot.mode && (
                    <span className="px-1.5 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-400">
                      {bot.mode}
                    </span>
                  )}
                </div>
              )}
              {channelType === 'group' && (
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-400">
                  <Users className="w-3 h-3 text-indigo-400" />
                  <span>{groupMembers.length}</span>
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 truncate">{subtitle}</p>
          </div>
        </div>

        {/* Header Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {canOpenBrowser && (
            <button
              type="button"
              onClick={onToggleBrowser}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                browserStatus?.takeover
                  ? 'bg-amber-500/20 border-amber-500/45 text-amber-200 animate-pulse'
                  : browserOpen
                    ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-200'
                    : browserStatus?.running
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/20'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100'
              }`}
              title="Toggle Live Browser Split Pane"
            >
              <Globe className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">
                {browserStatus?.takeover
                  ? 'Takeover Active'
                  : browserOpen
                    ? 'Hide Browser'
                    : 'Live Browser'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onEditTeamItem?.(channelType === 'dm' ? 'bot' : 'group', channelType === 'dm' ? bot : group)}
            className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
            title={channelType === 'dm' ? 'Edit Bot' : 'Edit Group'}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleReset}
            disabled={resetting}
            className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-50 transition cursor-pointer"
            title="Reset ACP Session (keep chat history)"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleClear}
            className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-rose-300 hover:border-rose-500/30 hover:bg-rose-500/10 transition cursor-pointer"
            title="Clear Chat History"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Pending Approvals / Browser Handoff Banners */}
      {channelApprovals.length > 0 && (
        <div className="px-4 py-3 border-b border-zinc-800/80 bg-zinc-900/40 space-y-2 shrink-0">
          {channelApprovals.map((ap) => (
            <ApprovalCard
              key={ap.id}
              approval={ap}
              bot={botsById[ap.botId]}
              onResolve={onResolveApproval}
              onOpenBrowser={onOpenBrowserForBot}
            />
          ))}
        </div>
      )}

      {/* Message Stream */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 py-5 space-y-5"
      >
        {loadingMessages ? (
          <div className="flex items-center justify-center h-full text-zinc-500 text-sm gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
            <span>Loading conversation…</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center max-w-md mx-auto py-12">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-violet-600/20 border border-indigo-500/30 flex items-center justify-center text-3xl mb-4 shadow-lg shadow-indigo-500/10">
              {avatar}
            </div>
            <h3 className="text-base font-semibold text-zinc-100">{title}</h3>
            <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">
              {channelType === 'dm'
                ? bot?.persona
                  ? `${bot.persona.slice(0, 180)}${bot.persona.length > 180 ? '…' : ''}`
                  : 'Start a conversation, attach files or screenshots, or launch the live browser pane.'
                : `Collaborate with ${groupMembers.map((m) => m.name).join(', ') || 'your bots'}. Use @mentions to direct tasks to specific specialists.`}
            </p>
            <div className="flex flex-wrap justify-center gap-2 mt-5">
              {(channelType === 'dm'
                ? [
                    'Summarize your capabilities & workspace',
                    'Create a specialist research bot',
                    'Open a website in your live browser',
                  ]
                : [
                    groupMembers[0] ? `@${groupMembers[0].id} introduce yourself` : 'Introduce the team',
                    'Plan our next task together',
                  ]
              ).map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    setInput(prompt)
                    textareaRef.current?.focus()
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 transition cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 text-indigo-400" />
                  <span>{prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-4xl mx-auto space-y-5">
            {messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                message={msg}
                bot={botsById[msg.senderId] || (channelType === 'dm' ? bot : null)}
              />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Composer Footer */}
      <div className="px-4 pb-4 pt-2 border-t border-zinc-800/70 bg-zinc-950/95 shrink-0">
        <div className="max-w-4xl mx-auto">
          {/* Active run status strip */}
          {isRunning && (
            <div className="flex items-center justify-between px-3 py-1.5 mb-2 rounded-lg bg-indigo-500/10 border border-indigo-500/25 text-xs">
              <span className="flex items-center gap-2 text-indigo-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Agent is working…</span>
              </span>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancel}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-[11px] font-medium transition cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>{cancelling ? 'Stopping…' : 'Stop'}</span>
              </button>
            </div>
          )}

          {/* Group @mention helper chips */}
          {channelType === 'group' && groupMembers.length > 0 && (
            <div className="flex items-center gap-1.5 mb-2 overflow-x-auto pb-0.5">
              <span className="text-[11px] text-zinc-500 flex items-center gap-1 shrink-0">
                <AtSign className="w-3 h-3" />
                <span>Mention:</span>
              </span>
              {groupMembers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => insertMention(m)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 hover:bg-indigo-500/15 border border-zinc-800 hover:border-indigo-500/35 text-[11px] text-zinc-300 hover:text-indigo-200 transition shrink-0 cursor-pointer"
                >
                  <span>{m.avatar || '🤖'}</span>
                  <span>@{m.id}</span>
                </button>
              ))}
            </div>
          )}

          {/* Pending Attachments Preview */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              {attachments.map((att, idx) => (
                <div
                  key={`${att.url || att.name}-${idx}`}
                  className="relative group flex items-center gap-2 rounded-xl bg-zinc-900 border border-zinc-800 p-1.5 pr-7"
                >
                  {att.mimeType?.startsWith('image/') && att.url ? (
                    <img
                      src={att.url}
                      alt={att.name}
                      className="w-9 h-9 rounded-lg object-cover border border-zinc-700"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-zinc-800 flex items-center justify-center">
                      <FileText className="w-4 h-4 text-indigo-400" />
                    </div>
                  )}
                  <div className="max-w-[140px]">
                    <div className="text-xs text-zinc-200 truncate">{att.name}</div>
                    <div className="text-[10px] text-zinc-500">
                      {att.size ? `${Math.max(1, Math.round(att.size / 1024))} KB` : 'attached'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 right-1 p-0.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                    aria-label="Remove attachment"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Input Box */}
          <div className="flex items-end gap-2 rounded-2xl bg-zinc-900/90 border border-zinc-800 focus-within:border-indigo-500/60 focus-within:ring-2 focus-within:ring-indigo-500/15 px-3 py-2 transition">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => uploadFiles(e.target.files)}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="p-2 rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-50 transition shrink-0 cursor-pointer"
              title="Attach files or images (or paste screenshot)"
            >
              {uploading ? (
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
              ) : (
                <Paperclip className="w-4 h-4" />
              )}
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                channelType === 'group'
                  ? `Message ${title}… (use @bot to route, Enter to send)`
                  : `Message ${title}… (Enter to send, Shift+Enter for newline)`
              }
              className="flex-1 bg-transparent resize-none outline-none text-sm text-zinc-100 placeholder:text-zinc-500 py-1.5 max-h-44 leading-relaxed"
            />

            {isRunning && !input.trim() && attachments.length === 0 ? (
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancel}
                className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 transition shrink-0 cursor-pointer"
                title="Stop generation"
              >
                <Square className="w-4 h-4 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={sending || uploading || (!input.trim() && attachments.length === 0)}
                onClick={handleSend}
                className="p-2 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-400 hover:to-violet-500 disabled:opacity-40 disabled:hover:from-indigo-500 text-white shadow-md shadow-indigo-500/20 transition shrink-0 cursor-pointer"
                title="Send message"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
