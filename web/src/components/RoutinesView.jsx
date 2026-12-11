import { useState } from 'react'
import {
  Clock,
  Plus,
  Play,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Menu,
  CalendarClock,
  X,
  Pencil,
} from 'lucide-react'
import { api, formatTime } from '../api.js'

const CRON_PRESETS = [
  { label: 'Daily 9:00', expr: '0 9 * * *' },
  { label: 'Weekdays 9:00', expr: '0 9 * * 1-5' },
  { label: 'Every Hour', expr: '0 * * * *' },
  { label: 'Every 30m', expr: '*/30 * * * *' },
  { label: 'Weekly Mon 9:00', expr: '0 9 * * 1' },
]

const TIMEZONES = [
  'Asia/Shanghai',
  'UTC',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'Asia/Tokyo',
]

export default function RoutinesView({
  routines = [],
  bots = [],
  groups = [],
  onRefresh,
  onOpenMobileSidebar,
  onNotify,
}) {
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [name, setName] = useState('')
  const [target, setTarget] = useState(`dm:${bots[0]?.id || 'chief'}`)
  const [cronExpr, setCronExpr] = useState('0 9 * * *')
  const [timezone, setTimezone] = useState('Asia/Shanghai')
  const [prompt, setPrompt] = useState('')
  const [saving, setSaving] = useState(false)
  const [runningId, setRunningId] = useState('')
  const [error, setError] = useState('')

  const botsById = Object.fromEntries(bots.map((b) => [b.id, b]))
  const groupsById = Object.fromEntries(groups.map((g) => [g.id, g]))

  function openNew() {
    setEditingId(null)
    setName('')
    setTarget(`dm:${bots[0]?.id || 'chief'}`)
    setCronExpr('0 9 * * *')
    setTimezone('Asia/Shanghai')
    setPrompt('')
    setError('')
    setFormOpen(true)
  }

  function openEdit(r) {
    setEditingId(r.id)
    setName(r.name)
    setTarget(`${r.targetType}:${r.targetId}`)
    setCronExpr(r.cronExpr)
    setTimezone(r.timezone || 'Asia/Shanghai')
    setPrompt(r.prompt)
    setError('')
    setFormOpen(true)
  }

  async function handleSave(e) {
    e.preventDefault()
    if (!name.trim() || !cronExpr.trim() || !prompt.trim()) {
      setError('Name, cron expression, and prompt are required.')
      return
    }
    const [targetType, ...rest] = target.split(':')
    const targetId = rest.join(':')
    setSaving(true)
    setError('')
    try {
      const payload = {
        name: name.trim(),
        targetType,
        targetId,
        cronExpr: cronExpr.trim(),
        timezone: timezone.trim() || 'Asia/Shanghai',
        prompt: prompt.trim(),
      }
      if (editingId) {
        await api.updateRoutine(editingId, payload)
        onNotify?.('Routine updated', 'success')
      } else {
        await api.createRoutine({ ...payload, enabled: true })
        onNotify?.('Routine created', 'success')
      }
      setFormOpen(false)
      onRefresh?.()
    } catch (err) {
      setError(err.message || 'Failed to save routine')
    } finally {
      setSaving(false)
    }
  }

  async function handleToggle(r) {
    try {
      await api.updateRoutine(r.id, { enabled: !r.enabled })
      onRefresh?.()
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  async function handleRunNow(r) {
    setRunningId(r.id)
    try {
      await api.runRoutine(r.id)
      onNotify?.(`Routine "${r.name}" triggered`, 'success')
      onRefresh?.()
    } catch (err) {
      onNotify?.(`Run failed: ${err.message}`, 'error')
    } finally {
      setRunningId('')
    }
  }

  async function handleDelete(r) {
    if (!window.confirm(`Delete routine "${r.name}"?`)) return
    try {
      await api.deleteRoutine(r.id)
      onNotify?.('Routine deleted', 'success')
      onRefresh?.()
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  function renderTargetLabel(r) {
    if (r.targetType === 'group') {
      const g = groupsById[r.targetId]
      return g ? `${g.avatar || '💬'} ${g.name}` : `group:${r.targetId}`
    }
    const b = botsById[r.targetId]
    return b ? `${b.avatar || '🤖'} ${b.name}` : r.targetId
  }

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
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Scheduled Routines</h2>
            <p className="text-xs text-zinc-500">Automate recurring briefings, checks, and agent tasks on cron schedules.</p>
          </div>
        </div>

        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-400 hover:to-violet-500 text-white text-xs font-medium shadow-md shadow-indigo-500/20 transition cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New Routine</span>
        </button>
      </header>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5">
        <div className="max-w-4xl mx-auto space-y-5">
          {formOpen && (
            <form
              onSubmit={handleSave}
              className="rounded-2xl bg-zinc-900/90 border border-indigo-500/35 p-5 space-y-4 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-100">
                  {editingId ? 'Edit Routine' : 'Create Routine'}
                </h3>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Routine Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Morning Tech Briefing"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Target Bot / Group</label>
                  <select
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100"
                  >
                    <optgroup label="Bots">
                      {bots.map((b) => (
                        <option key={b.id} value={`dm:${b.id}`}>
                          {b.avatar || '🤖'} {b.name}
                        </option>
                      ))}
                    </optgroup>
                    {groups.length > 0 && (
                      <optgroup label="Groups">
                        {groups.map((g) => (
                          <option key={g.id} value={`group:${g.id}`}>
                            {g.avatar || '💬'} {g.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Cron Expression (5 fields)
                  </label>
                  <input
                    type="text"
                    value={cronExpr}
                    onChange={(e) => setCronExpr(e.target.value)}
                    placeholder="0 9 * * *"
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm font-mono text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Timezone</label>
                  <input
                    list="tz-options"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100"
                  />
                  <datalist id="tz-options">
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz} />
                    ))}
                  </datalist>
                </div>
              </div>

              {/* Cron presets */}
              <div className="flex items-center flex-wrap gap-1.5">
                <span className="text-[11px] text-zinc-500 mr-1">Presets:</span>
                {CRON_PRESETS.map((p) => (
                  <button
                    key={p.expr}
                    type="button"
                    onClick={() => setCronExpr(p.expr)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border transition cursor-pointer ${
                      cronExpr === p.expr
                        ? 'bg-indigo-500/20 border-indigo-500/45 text-indigo-200'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {p.label} <span className="font-mono opacity-75">({p.expr})</span>
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Prompt</label>
                <textarea
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Instruction sent to the bot/group whenever this routine fires…"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 focus:border-indigo-500/70 outline-none px-3 py-2 text-sm text-zinc-100 resize-y"
                />
              </div>

              {error && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
                  {error}
                </div>
              )}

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
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingId ? 'Save Routine' : 'Create Routine'}</span>
                </button>
              </div>
            </form>
          )}

          {routines.length === 0 && !formOpen ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 py-14 text-center">
              <CalendarClock className="w-9 h-9 text-zinc-600 mx-auto mb-3" />
              <h3 className="text-sm font-medium text-zinc-300">No routines scheduled yet</h3>
              <p className="text-xs text-zinc-500 mt-1">
                Create a cron routine to run bots automatically on a schedule.
              </p>
              <button
                type="button"
                onClick={openNew}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-200 transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Routine</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {routines.map((r) => {
                const isRunning = runningId === r.id || r.lastStatus === 'running'
                return (
                  <div
                    key={r.id}
                    className={`rounded-2xl border p-4 transition ${
                      r.enabled
                        ? 'bg-zinc-900/70 border-zinc-800/90'
                        : 'bg-zinc-900/35 border-zinc-800/60 opacity-75'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <h3 className="text-sm font-semibold text-zinc-100">{r.name}</h3>
                          <span className="px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300">
                            {renderTargetLabel(r)}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/25 font-mono text-[11px] text-indigo-300">
                            {r.cronExpr}
                          </span>
                          <span className="text-[11px] text-zinc-500">{r.timezone}</span>
                        </div>
                        <p className="text-xs text-zinc-300 mt-2 whitespace-pre-wrap leading-relaxed">
                          {r.prompt}
                        </p>

                        {r.lastRunAt && (
                          <div className="flex items-center flex-wrap gap-2 mt-2.5 text-[11px] text-zinc-500">
                            <span>Last run: {formatTime(r.lastRunAt)}</span>
                            {r.lastStatus === 'ok' && (
                              <span className="inline-flex items-center gap-1 text-emerald-400">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>OK</span>
                              </span>
                            )}
                            {r.lastStatus === 'running' && (
                              <span className="inline-flex items-center gap-1 text-indigo-400">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Running</span>
                              </span>
                            )}
                            {r.lastStatus === 'error' && (
                              <span className="inline-flex items-center gap-1 text-rose-400">
                                <AlertTriangle className="w-3 h-3" />
                                <span>{r.lastError || 'Error'}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggle(r)}
                          className={`relative w-10 h-5 rounded-full transition cursor-pointer ${
                            r.enabled ? 'bg-indigo-600' : 'bg-zinc-700'
                          }`}
                          title={r.enabled ? 'Disable routine' : 'Enable routine'}
                        >
                          <span
                            className={`block w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                              r.enabled ? 'translate-x-5.5' : 'translate-x-1'
                            }`}
                          />
                        </button>

                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => handleRunNow(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-indigo-500/20 border border-zinc-700 hover:border-indigo-500/40 text-xs text-zinc-200 transition cursor-pointer disabled:opacity-50"
                          title="Run now"
                        >
                          {isRunning ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                          ) : (
                            <Play className="w-3.5 h-3.5 text-indigo-400" />
                          )}
                          <span className="hidden sm:inline">Run Now</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openEdit(r)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-100 transition cursor-pointer"
                          title="Edit"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDelete(r)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 transition cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
