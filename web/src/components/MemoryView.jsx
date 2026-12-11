import { useState } from 'react'
import {
  Brain,
  Plus,
  Sparkles,
  Trash2,
  Pencil,
  Search,
  Loader2,
  Menu,
  X,
  Tag,
} from 'lucide-react'
import { api, formatTime } from '../api.js'

export default function MemoryView({
  memories = [],
  bots = [],
  onRefresh,
  onOpenMobileSidebar,
  onNotify,
}) {
  const [scopeFilter, setScopeFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [scope, setScope] = useState('shared')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [tagsRaw, setTagsRaw] = useState('')
  const [saving, setSaving] = useState(false)
  const [tidying, setTidying] = useState(false)

  const botsById = Object.fromEntries(bots.map((b) => [b.id, b]))

  const filtered = memories.filter((m) => {
    if (scopeFilter !== 'all' && m.scope !== scopeFilter) return false
    if (query.trim()) {
      const q = query.trim().toLowerCase()
      const hay = `${m.title} ${m.content} ${(m.tags || []).join(' ')}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  function openNew() {
    setEditingId(null)
    setScope(scopeFilter === 'all' ? 'shared' : scopeFilter)
    setTitle('')
    setContent('')
    setTagsRaw('')
    setFormOpen(true)
  }

  function openEdit(m) {
    setEditingId(m.id)
    setScope(m.scope || 'shared')
    setTitle(m.title || '')
    setContent(m.content || '')
    setTagsRaw((m.tags || []).join(', '))
    setFormOpen(true)
  }

  async function handleSave(e) {
    e.preventDefault()
    if (!title.trim() || !content.trim()) return
    setSaving(true)
    try {
      const tags = tagsRaw
        .split(/[,，]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      await api.saveMemory({
        ...(editingId ? { id: editingId } : {}),
        scope,
        title: title.trim(),
        content: content.trim(),
        tags,
      })
      setFormOpen(false)
      onNotify?.(editingId ? 'Memory updated' : 'Memory saved', 'success')
      onRefresh?.()
    } catch (err) {
      onNotify?.(`Save failed: ${err.message}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(m) {
    if (!window.confirm(`Delete memory "${m.title}"?`)) return
    try {
      await api.deleteMemory(m.id)
      onNotify?.('Memory deleted', 'success')
      onRefresh?.()
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  async function handleTidy() {
    const targetScope = scopeFilter === 'all' ? 'shared' : scopeFilter
    setTidying(true)
    try {
      const res = await api.tidyMemories(targetScope)
      const r = res?.result || res
      if (r?.merged) {
        onNotify?.(`Tidied ${targetScope}: consolidated ${r.before} → ${r.after} entries`, 'success')
      } else {
        onNotify?.(r?.note || 'Nothing to tidy.', 'info')
      }
      onRefresh?.()
    } catch (err) {
      onNotify?.(`Tidy failed: ${err.message}`, 'error')
    } finally {
      setTidying(false)
    }
  }

  function formatScopeBadge(sc) {
    if (sc === 'shared') return 'Shared Team'
    if (sc.startsWith('bot:')) {
      const b = botsById[sc.slice(4)]
      return b ? `${b.avatar || '🤖'} ${b.name}` : sc
    }
    return sc
  }

  return (
    <div className="flex flex-col h-full flex-1 bg-zinc-950 overflow-hidden">
      {/* Header */}
      <header className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-zinc-800/80 shrink-0 flex-wrap">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="md:hidden p-1.5 -ml-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400">
            <Brain className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Persistent Memory</h2>
            <p className="text-xs text-zinc-500">Long-term facts and preferences injected automatically into fresh sessions.</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={tidying}
            onClick={handleTidy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-violet-300 transition cursor-pointer disabled:opacity-50"
            title={`Consolidate duplicates in ${scopeFilter === 'all' ? 'shared' : scopeFilter}`}
          >
            {tidying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>Tidy with Agy</span>
          </button>
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-400 hover:to-violet-500 text-white text-xs font-medium shadow-md shadow-indigo-500/20 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Memory</span>
          </button>
        </div>
      </header>

      {/* Filter & Search Bar */}
      <div className="px-5 py-3 border-b border-zinc-800/70 bg-zinc-950/80 flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'all', label: 'All' },
            { id: 'shared', label: 'Shared' },
            ...bots.map((b) => ({ id: `bot:${b.id}`, label: `${b.avatar || '🤖'} ${b.name}` })),
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setScopeFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                scopeFilter === tab.id
                  ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-200'
                  : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search memories…"
            className="w-full rounded-xl bg-zinc-900 border border-zinc-800 focus:border-indigo-500/60 outline-none pl-8 pr-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600"
          />
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-5">
        <div className="max-w-5xl mx-auto space-y-5">
          {formOpen && (
            <form
              onSubmit={handleSave}
              className="rounded-2xl bg-zinc-900/90 border border-violet-500/35 p-5 space-y-3.5 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-100">
                  {editingId ? 'Edit Memory' : 'New Memory Entry'}
                </h3>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Scope</label>
                  <select
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs text-zinc-100"
                  >
                    <option value="shared">Shared (all non-private bots)</option>
                    {bots.map((b) => (
                      <option key={b.id} value={`bot:${b.id}`}>
                        {b.avatar || '🤖'} {b.name} only
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Title</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Concise memory title"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Content</label>
                <textarea
                  rows={4}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Fact, preference, or convention to remember…"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100 resize-y"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={tagsRaw}
                  onChange={(e) => setTagsRaw(e.target.value)}
                  placeholder="preferences, servers, workflow"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs text-zinc-100"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !title.trim() || !content.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Memory</span>
                </button>
              </div>
            </form>
          )}

          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 py-14 text-center">
              <Brain className="w-9 h-9 text-zinc-600 mx-auto mb-3" />
              <h3 className="text-sm font-medium text-zinc-300">No memories found</h3>
              <p className="text-xs text-zinc-500 mt-1">
                Bots can save memories automatically during chats, or you can add them manually.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filtered.map((m) => (
                <div
                  key={m.id}
                  className="rounded-2xl bg-zinc-900/70 border border-zinc-800/90 hover:border-zinc-700/80 p-4 flex flex-col justify-between gap-3 transition"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-[10px] font-medium text-indigo-300 mb-1.5">
                          {formatScopeBadge(m.scope)}
                        </span>
                        <h3 className="text-sm font-semibold text-zinc-100 leading-snug">{m.title}</h3>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEdit(m)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
                          title="Edit"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(m)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/15 transition cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-zinc-300 mt-2 whitespace-pre-wrap leading-relaxed">
                      {m.content}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/60">
                    <div className="flex items-center flex-wrap gap-1">
                      {(m.tags || []).map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-[10px] text-zinc-400"
                        >
                          <Tag className="w-2.5 h-2.5 text-zinc-500" />
                          <span>{t}</span>
                        </span>
                      ))}
                    </div>
                    <span className="text-[10px] text-zinc-500 shrink-0">{formatTime(m.updatedAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
