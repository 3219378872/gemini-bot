import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { createApp } from '../src/index.js'
import { matchesCron } from '../src/engine/routines.js'

const MOCK_AGY = fileURLToPath(new URL('./mock-agy.mjs', import.meta.url))
chmodSync(MOCK_AGY, 0o755)

async function createTestApp(extra = {}) {
  const dir = mkdtempSync(resolve(tmpdir(), 'geminibot-pg-test-'))
  const pglite = new PGlite()
  await pglite.waitReady
  const app = await createApp({
    dataDir: dir,
    pgClient: pglite,
    port: 0,
    host: '127.0.0.1',
    agyBin: MOCK_AGY,
    browserEnabled: false,
    skipInitialProbe: true,
    log: () => {},
    ...extra,
  })
  const addr = await app.start()
  const baseUrl = `http://127.0.0.1:${addr.port}`
  const token = app.auth.getLoginToken()
  return {
    dir,
    pglite,
    app,
    baseUrl,
    token,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    async cleanup() {
      await app.stop()
      await pglite.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('cron matcher supports 5-field expressions, ranges, steps, and aliases', () => {
  const dt = new Date('2026-12-11T01:30:00Z') // 09:30 Asia/Shanghai (Friday = 5)
  assert.equal(matchesCron('30 9 * * 5', dt, 'Asia/Shanghai'), true)
  assert.equal(matchesCron('*/15 8-10 * * 1-5', dt, 'Asia/Shanghai'), true)
  assert.equal(matchesCron('0 9 * * *', dt, 'Asia/Shanghai'), false)
  assert.equal(matchesCron('@daily', new Date('2026-12-11T01:00:00Z'), 'Asia/Shanghai'), true)
})

test('Auth cookie exchange, 401 protection, static Web UI serving, and full state API on PostgreSQL', async () => {
  const ctx = await createTestApp()
  try {
    const unauth = await fetch(`${ctx.baseUrl}/api/state`)
    assert.equal(unauth.status, 401)

    // Verify compiled React Web UI is served at /
    const htmlRes = await fetch(`${ctx.baseUrl}/`)
    assert.equal(htmlRes.status, 200)
    const html = await htmlRes.text()
    assert.match(html, /<div id="root"/i)

    const login = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ctx.token }),
    })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie?.startsWith('geminibot_session='))

    const stateRes = await fetch(`${ctx.baseUrl}/api/state`, { headers: { Cookie: cookie } })
    assert.equal(stateRes.status, 200)
    const state = await stateRes.json()
    assert.equal(state.bots.length, 1)
    assert.equal(state.bots[0].id, 'chief')
    assert.equal(state.bots[0].isMain, true)
  } finally {
    await ctx.cleanup()
  }
})

test('End-to-end Agy ACP chat streaming, MCP team tool invocation, and memory tidy on PostgreSQL', async () => {
  const ctx = await createTestApp()
  try {
    const sendRes = await fetch(`${ctx.baseUrl}/api/channels/dm/chief/messages`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ content: 'Ping from PG E2E test' }),
    })
    assert.equal(sendRes.status, 201)

    let messages = []
    for (let i = 0; i < 40; i++) {
      const r = await fetch(`${ctx.baseUrl}/api/channels/dm/chief/messages`, { headers: ctx.headers })
      messages = (await r.json()).messages
      if (messages.length >= 2 && messages[1].status === 'done') break
      await new Promise(r => setTimeout(r, 50))
    }
    assert.equal(messages.length, 2)
    assert.equal(messages[1].status, 'done')
    assert.match(messages[1].content, /Ping from PG E2E test/)
    assert.match(messages[1].thoughts, /Analyzing user request/)

    await fetch(`${ctx.baseUrl}/api/channels/dm/chief/messages`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ content: '[CALL_TOOL:write_memory:{"scope":"shared","title":"Deploy Host","content":"Use ovh2 bare metal"}]' }),
    })
    for (let i = 0; i < 60; i++) {
      const r = await fetch(`${ctx.baseUrl}/api/channels/dm/chief/messages`, { headers: ctx.headers })
      messages = (await r.json()).messages
      if (messages.length >= 4 && messages[3].status === 'done') break
      await new Promise(r => setTimeout(r, 50))
    }
    assert.equal(messages[3].status, 'done')
    assert.ok(messages[3].toolCalls.some(tc => tc.name === 'write_memory'))

    const mems = await ctx.app.memory.list('shared')
    assert.equal(mems.length, 1)
    assert.equal(mems[0].title, 'Deploy Host')

    await ctx.app.memory.save({ scope: 'shared', title: 'Alert Pref', content: 'Use Telegram' })
    const tidyRes = await fetch(`${ctx.baseUrl}/api/memories/tidy`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ scope: 'shared' }),
    })
    assert.equal(tidyRes.status, 200)
    const tidyJson = await tidyRes.json()
    assert.equal(tidyJson.result.merged, true)
    assert.equal(tidyJson.result.after, 1)
  } finally {
    await ctx.cleanup()
  }
})

test('Group chat @mention routing, bot-to-bot handoff, permission approval, and routines on PostgreSQL', async () => {
  const ctx = await createTestApp()
  try {
    const botRes = await fetch(`${ctx.baseUrl}/api/bots`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ name: 'Researcher', role: 'Web researcher', mode: 'default' }),
    })
    const { bot } = await botRes.json()
    assert.equal(bot.id, 'researcher')

    const grpRes = await fetch(`${ctx.baseUrl}/api/groups`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ name: 'Ops Room', memberIds: ['chief', 'researcher'] }),
    })
    const { group } = await grpRes.json()

    await fetch(`${ctx.baseUrl}/api/channels/group/${group.id}/messages`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ content: 'Start [HANDOFF:researcher]' }),
    })

    let msgs = []
    for (let i = 0; i < 60; i++) {
      const r = await fetch(`${ctx.baseUrl}/api/channels/group/${group.id}/messages`, { headers: ctx.headers })
      msgs = (await r.json()).messages
      if (msgs.length >= 3 && msgs.every(m => m.status === 'done')) break
      await new Promise(r => setTimeout(r, 50))
    }
    assert.equal(msgs.length, 3)
    assert.equal(msgs[1].senderId, 'chief')
    assert.equal(msgs[2].senderId, 'researcher')

    await fetch(`${ctx.baseUrl}/api/channels/dm/researcher/messages`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ content: 'Please run [ASK_PERM]' }),
    })
    let pending = []
    for (let i = 0; i < 40; i++) {
      pending = await ctx.app.store.listPendingApprovals()
      if (pending.length > 0) break
      await new Promise(r => setTimeout(r, 50))
    }
    assert.equal(pending.length, 1)

    await fetch(`${ctx.baseUrl}/api/approvals/${pending[0].id}`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ decision: 'approve' }),
    })

    let dmMsgs = []
    for (let i = 0; i < 40; i++) {
      const r = await fetch(`${ctx.baseUrl}/api/channels/dm/researcher/messages`, { headers: ctx.headers })
      dmMsgs = (await r.json()).messages
      if (dmMsgs.length >= 2 && dmMsgs[1].status === 'done') break
      await new Promise(r => setTimeout(r, 50))
    }
    assert.match(dmMsgs[1].content, /Permission outcome: allow_once/)

    const rCreate = await fetch(`${ctx.baseUrl}/api/routines`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify({ name: 'Morning Brief', targetType: 'dm', targetId: 'chief', cronExpr: '0 9 * * *', prompt: 'Summarize morning updates' }),
    })
    assert.equal(rCreate.status, 201)
    const { routine } = await rCreate.json()

    const rRun = await fetch(`${ctx.baseUrl}/api/routines/${routine.id}/run`, {
      method: 'POST',
      headers: ctx.headers,
    })
    assert.equal(rRun.status, 200)
    const ran = (await rRun.json()).routine
    assert.equal(ran.lastStatus, 'ok')
  } finally {
    await ctx.cleanup()
  }
})
