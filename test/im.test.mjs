import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { createApp } from '../src/index.js'

const MOCK_AGY = fileURLToPath(new URL('./mock-agy.mjs', import.meta.url))
chmodSync(MOCK_AGY, 0o755)

function createStubAdapter(id) {
  const sent = []
  let activeHandlers = null
  return {
    id,
    sent,
    getHandlers: () => activeHandlers,
    async check() {
      return { account: { id: `${id}-bot`, name: `@${id}_mock` } }
    },
    connect(_fields, _env, handlers) {
      activeHandlers = handlers
      handlers.onStatus({ state: 'ready', account: { id: `${id}-bot`, name: `@${id}_mock` } })
      let msgSeq = 1
      return {
        async send(chat, payload) {
          const messageId = `${id}-m-${msgSeq++}`
          sent.push({ kind: 'send', chat, payload, messageId })
          return { messageId }
        },
        async edit(chat, messageId, payload) {
          sent.push({ kind: 'edit', chat, messageId, payload })
        },
        typing() {},
        stop() {
          activeHandlers = null
        },
      }
    },
  }
}

test('IM Manager routes Telegram & Feishu messages, slash commands, allowlist, and approval buttons on PostgreSQL', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'geminibot-im-pg-'))
  const pglite = new PGlite()
  await pglite.waitReady
  const tg = createStubAdapter('telegram')
  const fsAdapter = createStubAdapter('feishu')

  const app = await createApp({
    dataDir: dir,
    pgClient: pglite,
    port: 0,
    agyBin: MOCK_AGY,
    browserEnabled: false,
    skipInitialProbe: true,
    imAdapters: { telegram: tg, feishu: fsAdapter },
    log: () => {},
  })
  await app.start()

  try {
    await app.imManager.saveAndApply('telegram', {
      enabled: true,
      config: { token: 'fake-tg', allowedUserIds: '1001' },
    })
    await app.imManager.saveAndApply('feishu', {
      enabled: true,
      config: { appId: 'cli_fake', appSecret: 'sec_fake', allowedUserIds: 'ou_alice' },
    })

    await tg.getHandlers().onMessage({
      chat: { key: '9999', kind: 'direct', title: 'Stranger' },
      sender: { id: '9999', name: 'Stranger' },
      text: 'hack me',
      images: [],
      files: [],
      mentioned: false,
      messageId: '1',
    })
    assert.equal(tg.sent.length, 0)

    await tg.getHandlers().onMessage({
      chat: { key: '1001', kind: 'direct', title: 'Owner' },
      sender: { id: '1001', name: 'Owner' },
      text: '/team',
      images: [],
      files: [],
      mentioned: false,
      messageId: '2',
    })
    assert.equal(tg.sent.length, 1)
    assert.match(tg.sent[0].payload.text, /Chief/)

    await fsAdapter.getHandlers().onMessage({
      chat: { key: 'oc_chat1', kind: 'direct', title: 'Alice' },
      sender: { id: 'ou_alice', name: 'Alice' },
      text: 'Hello from Feishu!',
      images: [],
      files: [],
      mentioned: false,
      messageId: 'f1',
    })
    for (let i = 0; i < 40; i++) {
      if (fsAdapter.sent.length > 0) break
      await new Promise(r => setTimeout(r, 50))
    }
    assert.equal(fsAdapter.sent.length, 1)
    assert.match(fsAdapter.sent[0].payload.text, /Hello from Feishu!/)

    const mainBot = await app.store.getMainBot()
    const approvalPromise = app.orchestrator.requestApproval({
      bot: mainBot,
      channelType: 'dm',
      channelId: 'chief',
      kind: 'permission',
      title: 'Allow test command',
    })

    let pending = []
    for (let i = 0; i < 20; i++) {
      pending = await app.store.listPendingApprovals()
      if (pending.length > 0) break
      await new Promise(r => setTimeout(r, 20))
    }
    assert.equal(pending.length, 1)

    await tg.getHandlers().onAction({
      chat: { key: '1001', kind: 'direct', title: 'Owner' },
      sender: { id: '1001', name: 'Owner' },
      data: `approve:${pending[0].id}`,
      messageId: '99',
    })
    const decision = await approvalPromise
    assert.equal(decision, 'approved')
  } finally {
    await app.stop()
    await pglite.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
