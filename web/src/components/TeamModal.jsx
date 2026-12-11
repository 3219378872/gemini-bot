import { useState } from 'react'
import { X, Trash2, Loader2, Bot, Users, Lock, Globe } from 'lucide-react'
import { api } from '../api.js'

const BOT_EMOJIS = ['🤖', '✨', '🧠', '🦊', '🦉', '⚡', '🔬', '🛠️', '🎨', '📈', '🛡️', '🌐']
const GROUP_EMOJIS = ['💬', '🚀', '🧩', '🔥', '🧪', '📣', '🧭', '⚙️']
const EFFORTS = ['low', 'medium', 'high', 'xhigh']
const MODES = [
  { value: 'accept-edits', label: 'accept-edits (auto-accept file edits)' },
  { value: 'auto', label: 'auto (smart approval)' },
  { value: 'default', label: 'default (ask before sensitive tools)' },
  { value: 'yolo', label: 'yolo (autonomous full execution)' },
]

export default function TeamModal({
  mode, // 'create-bot' | 'edit-bot' | 'create-group' | 'edit-group'
  initialItem = null,
  bots = [],
  agyModels = [],
  onClose,
  onSaved,
  onDeleted,
  onNotify,
}) {
  const isBot = mode === 'create-bot' || mode === 'edit-bot'
  const isEdit = mode === 'edit-bot' || mode === 'edit-group'

  // Bot state
  const [name, setName] = useState(initialItem?.name || '')
  const [avatar, setAvatar] = useState(initialItem?.avatar || (isBot ? '🤖' : '💬'))
  const [role, setRole] = useState(initialItem?.role || '')
  const [persona, setPersona] = useState(initialItem?.persona || '')
  const initialModel = initialItem?.model || ''
  const modelList = Array.isArray(agyModels)
    ? agyModels.map((m) => (typeof m === 'string' ? m : m.modelId || m.id)).filter(Boolean)
    : []
  const isCustomInit = Boolean(initialModel && !modelList.includes(initialModel))
  const [modelSelect, setModelSelect] = useState(isCustomInit ? '__custom__' : initialModel)
  const [customModel, setCustomModel] = useState(isCustomInit ? initialModel : '')
  const [effort, setEffort] = useState(initialItem?.effort || 'medium')
  const [permMode, setPermMode] = useState(initialItem?.mode || 'accept-edits')
  const [browserEnabled, setBrowserEnabled] = useState(initialItem?.browserEnabled ?? true)
  const [isPrivate, setIsPrivate] = useState(Boolean(initialItem?.isPrivate))

  // Group state
  const [description, setDescription] = useState(initialItem?.description || '')
  const [memberIds, setMemberIds] = useState(
    initialItem?.memberIds || bots.filter((b) => !b.isPrivate).slice(0, 2).map((b) => b.id),
  )

  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  const publicBots = bots.filter((b) => !b.isPrivate)

  function toggleMember(botId) {
    setMemberIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId],
    )
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!name.trim()) {
      setError('Name is required.')
      return
    }
    setSaving(true)
    setError('')
    try {
      if (isBot) {
        const resolvedModel = modelSelect === '__custom__' ? customModel.trim() : modelSelect
        const payload = {
          name: name.trim(),
          avatar: avatar.trim() || '🤖',
          role: role.trim(),
          persona,
          model: resolvedModel,
          effort,
          mode: permMode,
          browserEnabled,
          isPrivate: initialItem?.isMain ? false : isPrivate,
        }
        const res = isEdit
          ? await api.updateBot(initialItem.id, payload)
          : await api.createBot(payload)
        onSaved?.('bot', res.bot, !isEdit)
        onClose?.()
      } else {
        const payload = {
          name: name.trim(),
          avatar: avatar.trim() || '💬',
          description: description.trim(),
          memberIds,
        }
        const res = isEdit
          ? await api.updateGroup(initialItem.id, payload)
          : await api.createGroup(payload)
        onSaved?.('group', res.group, !isEdit)
        onClose?.()
      }
    } catch (err) {
      setError(err.message || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!isEdit || !initialItem) return
    const label = initialItem.name || initialItem.id
    if (!window.confirm(`Delete ${isBot ? 'bot' : 'group'} "${label}" and its chat history?`)) return
    setDeleting(true)
    setError('')
    try {
      if (isBot) {
        await api.deleteBot(initialItem.id)
        onDeleted?.('bot', initialItem.id)
      } else {
        await api.deleteGroup(initialItem.id)
        onDeleted?.('group', initialItem.id)
      }
      onClose?.()
    } catch (err) {
      setError(err.message || 'Delete failed')
      onNotify?.(err.message, 'error')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
              {isBot ? <Bot className="w-4 h-4" /> : <Users className="w-4 h-4" />}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                {isEdit ? `Edit ${isBot ? 'Bot' : 'Group'}` : `Create New ${isBot ? 'Bot' : 'Group'}`}
              </h3>
              <p className="text-[11px] text-zinc-500">
                {isBot
                  ? 'Configure identity, model, reasoning effort, and browser access.'
                  : 'Group multiple specialist bots into a shared workspace channel.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Name & Avatar */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Avatar</label>
              <input
                type="text"
                value={avatar}
                onChange={(e) => setAvatar(e.target.value)}
                maxLength={4}
                className="w-full text-center text-lg rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none py-2"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isBot ? 'e.g. Researcher, Coder, Ops' : 'e.g. Product Launch, Research Lab'}
                autoFocus
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600"
              />
            </div>
          </div>

          {/* Quick Emoji Picker */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {(isBot ? BOT_EMOJIS : GROUP_EMOJIS).map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setAvatar(em)}
                className={`w-8 h-8 rounded-lg text-base flex items-center justify-center border transition cursor-pointer ${
                  avatar === em
                    ? 'bg-indigo-500/20 border-indigo-500/50'
                    : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                {em}
              </button>
            ))}
          </div>

          {isBot ? (
            <>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Role</label>
                <input
                  type="text"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder="Short specialty subtitle, e.g. Full-stack Engineer"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Persona & Instructions
                </label>
                <textarea
                  rows={4}
                  value={persona}
                  onChange={(e) => setPersona(e.target.value)}
                  placeholder="Describe this bot's expertise, style, boundaries, and preferred tools…"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 leading-relaxed resize-y"
                />
              </div>

              {/* Model + Effort */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Model</label>
                  <select
                    value={modelSelect}
                    onChange={(e) => setModelSelect(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs text-zinc-100"
                  >
                    <option value="">Default (Agy server default)</option>
                    {modelList.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                    <option value="__custom__">Custom model ID…</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Reasoning Effort
                  </label>
                  <select
                    value={effort}
                    onChange={(e) => setEffort(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs text-zinc-100"
                  >
                    {EFFORTS.map((ef) => (
                      <option key={ef} value={ef}>
                        {ef}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {modelSelect === '__custom__' && (
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Custom Model ID
                  </label>
                  <input
                    type="text"
                    value={customModel}
                    onChange={(e) => setCustomModel(e.target.value)}
                    placeholder="e.g. gemini-3.1-pro-high"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs font-mono text-zinc-100"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Permission Mode
                </label>
                <select
                  value={permMode}
                  onChange={(e) => setPermMode(e.target.value)}
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-xs text-zinc-100"
                >
                  {MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="flex items-center justify-between gap-2 p-3 rounded-xl bg-zinc-950 border border-zinc-800 cursor-pointer">
                  <span className="flex items-center gap-2 text-xs text-zinc-200">
                    <Globe className="w-4 h-4 text-indigo-400" />
                    <span>Live Browser</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={browserEnabled}
                    onChange={(e) => setBrowserEnabled(e.target.checked)}
                    className="accent-indigo-500 w-4 h-4"
                  />
                </label>

                <label
                  className={`flex items-center justify-between gap-2 p-3 rounded-xl bg-zinc-950 border border-zinc-800 ${
                    initialItem?.isMain ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                >
                  <span className="flex items-center gap-2 text-xs text-zinc-200">
                    <Lock className="w-4 h-4 text-zinc-400" />
                    <span>Private Bot</span>
                  </span>
                  <input
                    type="checkbox"
                    disabled={Boolean(initialItem?.isMain)}
                    checked={isPrivate}
                    onChange={(e) => setIsPrivate(e.target.checked)}
                    className="accent-indigo-500 w-4 h-4"
                  />
                </label>
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Description</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What does this group collaborate on?"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-2">
                  Members ({memberIds.length} selected)
                </label>
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {publicBots.map((b) => {
                    const checked = memberIds.includes(b.id)
                    return (
                      <label
                        key={b.id}
                        className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border transition cursor-pointer ${
                          checked
                            ? 'bg-indigo-500/10 border-indigo-500/40'
                            : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-lg">{b.avatar || '🤖'}</span>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-zinc-100 truncate">
                              {b.name} <span className="text-zinc-500 font-mono">@{b.id}</span>
                            </div>
                            {b.role && <div className="text-[11px] text-zinc-500 truncate">{b.role}</div>}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMember(b.id)}
                          className="accent-indigo-500 w-4 h-4 shrink-0"
                        />
                      </label>
                    )
                  })}
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-500">
                  Private bots are excluded from groups and shared memory.
                </p>
              </div>
            </>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-800">
            <div>
              {isEdit && !(isBot && initialItem?.isMain) && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-medium transition cursor-pointer"
                >
                  {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>Delete</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-400 hover:to-violet-500 disabled:opacity-60 text-white text-xs font-medium shadow-md shadow-indigo-500/20 transition cursor-pointer"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isEdit ? 'Save Changes' : isBot ? 'Create Bot' : 'Create Group'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
