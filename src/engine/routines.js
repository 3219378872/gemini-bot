function matchField(expr, value, min, max) {
  if (expr === '*') return true
  for (const part of expr.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    if (trimmed.includes('/')) {
      const [range, stepStr] = trimmed.split('/')
      const step = Number(stepStr)
      if (!Number.isInteger(step) || step <= 0) continue
      if (range === '*') {
        if ((value - min) % step === 0) return true
      } else if (range.includes('-')) {
        const [a, b] = range.split('-').map(Number)
        if (value >= a && value <= b && (value - a) % step === 0) return true
      } else {
        const start = Number(range)
        if (value >= start && value <= max && (value - start) % step === 0) return true
      }
      continue
    }
    if (trimmed.includes('-')) {
      const [a, b] = trimmed.split('-').map(Number)
      if (value >= a && value <= b) return true
      continue
    }
    if (Number(trimmed) === value) return true
  }
  return false
}

function getZonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'Asia/Shanghai',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hour12: false,
  })
  const map = Object.fromEntries(fmt.formatToParts(date).map(p => [p.type, p.value]))
  const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return {
    minute: Number(map.minute),
    hour: Number(map.hour) % 24,
    day: Number(map.day),
    month: Number(map.month),
    dow: dowMap[map.weekday] ?? 0,
    key: `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}`,
  }
}

export function normalizeCronExpr(expr) {
  const s = String(expr || '').trim()
  if (s === '@hourly') return '0 * * * *'
  if (s === '@daily') return '0 9 * * *'
  if (s === '@weekly') return '0 9 * * 1'
  return s
}

export function matchesCron(expr, date = new Date(), timeZone = 'Asia/Shanghai') {
  const normalized = normalizeCronExpr(expr)
  const fields = normalized.split(/\s+/)
  if (fields.length !== 5) return false
  const [minF, hourF, domF, monF, dowF] = fields
  const parts = getZonedParts(date, timeZone)
  return (
    matchField(minF, parts.minute, 0, 59) &&
    matchField(hourF, parts.hour, 0, 23) &&
    matchField(domF, parts.day, 1, 31) &&
    matchField(monF, parts.month, 1, 12) &&
    (matchField(dowF, parts.dow, 0, 7) || (parts.dow === 0 && matchField(dowF, 7, 0, 7)))
  )
}

export class RoutineScheduler {
  constructor({ store, bus, orchestrator, log = console.log }) {
    this.store = store
    this.bus = bus
    this.orchestrator = orchestrator
    this.log = log
    this.timer = null
    this.lastFiredKey = new Map()
  }

  start() {
    if (this.timer) return
    this.timer = setInterval(() => {
      this.tick().catch(err => this.log(`[routines] tick error: ${err.message}`))
    }, 15_000)
    this.timer.unref?.()
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  async list() {
    return this.store.listRoutines()
  }

  async create(data) {
    const normalized = normalizeCronExpr(data.cronExpr)
    if (normalized.split(/\s+/).length !== 5) {
      throw new Error(`Invalid 5-field cron expression: "${data.cronExpr}"`)
    }
    const created = await this.store.createRoutine({ ...data, cronExpr: normalized })
    this.bus.publish('routines.changed', { routine: created })
    return created
  }

  async update(id, patch) {
    if (patch.cronExpr !== undefined) {
      const normalized = normalizeCronExpr(patch.cronExpr)
      if (normalized.split(/\s+/).length !== 5) {
        throw new Error(`Invalid 5-field cron expression: "${patch.cronExpr}"`)
      }
      patch = { ...patch, cronExpr: normalized }
    }
    const updated = await this.store.updateRoutine(id, patch)
    if (updated) this.bus.publish('routines.changed', { routine: updated })
    return updated
  }

  async remove(id) {
    const ok = await this.store.deleteRoutine(id)
    if (ok) this.bus.publish('routines.changed', { deletedId: id })
    return ok
  }

  async runNow(id) {
    const routine = await this.store.getRoutine(id)
    if (!routine) throw new Error(`Routine not found: ${id}`)
    return this._execute(routine)
  }

  async tick(now = new Date()) {
    const all = await this.store.listRoutines()
    for (const routine of all) {
      if (!routine.enabled) continue
      let parts
      try {
        parts = getZonedParts(now, routine.timezone)
      } catch {
        parts = getZonedParts(now, 'Asia/Shanghai')
      }
      if (this.lastFiredKey.get(routine.id) === parts.key) continue
      if (matchesCron(routine.cronExpr, now, routine.timezone)) {
        this.lastFiredKey.set(routine.id, parts.key)
        this._execute(routine).catch(err => this.log(`[routines] ${routine.name} failed: ${err.message}`))
      }
    }
  }

  async _execute(routine) {
    const startedAt = new Date().toISOString()
    const running = await this.store.updateRoutine(routine.id, { lastRunAt: startedAt, lastStatus: 'running', lastError: '' })
    this.bus.publish('routines.changed', { routine: running })
    try {
      await this.orchestrator.sendRoutineTrigger({ routine })
      const done = await this.store.updateRoutine(routine.id, { lastRunAt: startedAt, lastStatus: 'ok', lastError: '' })
      this.bus.publish('routines.changed', { routine: done })
      return done
    } catch (err) {
      const failed = await this.store.updateRoutine(routine.id, { lastRunAt: startedAt, lastStatus: 'error', lastError: err.message })
      this.bus.publish('routines.changed', { routine: failed })
      throw err
    }
  }
}
