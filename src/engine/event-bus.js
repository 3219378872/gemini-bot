import { randomUUID } from 'node:crypto'

export class EventBus {
  constructor({ maxHistory = 500 } = {}) {
    this.bootId = randomUUID().slice(0, 8)
    this.seq = 0
    this.maxHistory = maxHistory
    this.history = []
    this.subscribers = new Set()
  }

  publish(type, payload = {}) {
    const event = {
      seq: ++this.seq,
      bootId: this.bootId,
      type,
      ts: Date.now(),
      payload,
    }
    this.history.push(event)
    if (this.history.length > this.maxHistory) {
      this.history.splice(0, this.history.length - this.maxHistory)
    }
    for (const fn of this.subscribers) {
      try {
        fn(event)
      } catch {
        // Keep bus resilient against slow/closed consumers
      }
    }
    return event
  }

  subscribe(fn, { afterSeq = 0, bootId = '' } = {}) {
    if (bootId && bootId === this.bootId && afterSeq > 0) {
      for (const ev of this.history) {
        if (ev.seq > afterSeq) {
          try { fn(ev) } catch {}
        }
      }
    }
    this.subscribers.add(fn)
    return () => {
      this.subscribers.delete(fn)
    }
  }
}
