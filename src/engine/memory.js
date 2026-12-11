import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export class MemoryManager {
  constructor({ store, dataDir, bus, agyRuntime }) {
    this.store = store
    this.dataDir = dataDir
    this.bus = bus
    this.agyRuntime = agyRuntime
    this.memoryDir = resolve(dataDir, 'memory')
    mkdirSync(this.memoryDir, { recursive: true })
  }

  async list(scope = '') {
    return this.store.listMemories(scope)
  }

  async getContextForBot(bot) {
    const shared = bot.isPrivate ? [] : await this.store.listMemories('shared')
    const own = await this.store.listMemories(`bot:${bot.id}`)
    const combined = [...shared, ...own]
    if (!combined.length) return ''
    const lines = ['## Persistent Memory']
    for (const m of combined.slice(0, 40)) {
      const prefix = m.scope === 'shared' ? '[shared]' : `[${bot.name}]`
      lines.push(`- ${prefix} **${m.title}**: ${m.content}`)
    }
    return lines.join('\n')
  }

  async save({ id, scope = 'shared', title, content, tags = [] }) {
    const saved = await this.store.upsertMemory({ id, scope, title: String(title || 'Note').trim(), content: String(content || '').trim(), tags })
    await this._syncMarkdown(scope)
    this.bus?.publish('memory.changed', { scope, memory: saved })
    return saved
  }

  async remove(id) {
    const all = await this.store.listMemories()
    const target = all.find(m => m.id === id)
    const ok = await this.store.deleteMemory(id)
    if (ok && target) {
      await this._syncMarkdown(target.scope)
      this.bus?.publish('memory.changed', { scope: target.scope, deletedId: id })
    }
    return ok
  }

  async tidy(scope = 'shared') {
    const items = await this.store.listMemories(scope)
    if (items.length < 2) {
      return { merged: false, count: items.length, note: 'Not enough entries to tidy.' }
    }
    const serialized = items.map(m => ({ id: m.id, title: m.title, content: m.content, tags: m.tags }))
    const prompt = [
      'You are consolidating persistent assistant memory entries.',
      'Merge duplicates, remove obsolete items, and keep concise factual notes.',
      'Return ONLY a JSON array of objects: [{"title": "...", "content": "...", "tags": ["..."]}].',
      'No markdown code fence, no commentary.',
      '',
      JSON.stringify(serialized, null, 2),
    ].join('\n')

    const raw = await this.agyRuntime.askEphemeral(prompt)
    const match = raw.match(/\[[\s\S]*\]/)
    if (!match) throw new Error('Memory tidy did not return a JSON array')
    const next = JSON.parse(match[0])
    if (!Array.isArray(next) || !next.length) throw new Error('Memory tidy returned empty result')

    for (const old of items) {
      await this.store.deleteMemory(old.id)
    }
    const created = []
    for (const entry of next) {
      if (!entry?.title || !entry?.content) continue
      created.push(await this.store.upsertMemory({
        scope,
        title: String(entry.title).slice(0, 120),
        content: String(entry.content).slice(0, 2000),
        tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
      }))
    }
    await this._syncMarkdown(scope)
    this.bus?.publish('memory.changed', { scope, tidied: true })
    return { merged: true, before: items.length, after: created.length, items: created }
  }

  async _syncMarkdown(scope) {
    const safeName = scope.replace(/[^a-z0-9_-]+/gi, '_')
    const items = await this.store.listMemories(scope)
    const md = [
      `# Memory (${scope})`,
      '',
      ...items.map(m => `## ${m.title}\n\n${m.content}\n`),
    ].join('\n')
    writeFileSync(resolve(this.memoryDir, `${safeName}.md`), md, 'utf8')
  }
}
