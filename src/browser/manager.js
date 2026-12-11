import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import { resolve } from 'node:path'

const CHROMIUM_CANDIDATES = [
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
]

async function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createNetServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolvePort(port))
    })
  })
}

async function commandExists(bin) {
  if (!bin) return false
  if (bin.includes('/')) return existsSync(bin)
  return new Promise((resolveExists) => {
    const proc = spawn('which', [bin], { stdio: 'ignore' })
    proc.on('exit', code => resolveExists(code === 0))
    proc.on('error', () => resolveExists(false))
  })
}

async function resolveChromiumBin(preferred = '') {
  if (preferred && await commandExists(preferred)) return preferred
  for (const bin of CHROMIUM_CANDIDATES) {
    if (await commandExists(bin)) return bin
  }
  return ''
}

async function waitForHttp(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (res.ok) return await res.json()
    } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

async function waitForTcpPort(port, timeoutMs = 10_000) {
  const { connect } = await import('node:net')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await new Promise((res) => {
      const s = connect(port, '127.0.0.1')
      s.once('connect', () => { s.destroy(); res(true) })
      s.once('error', () => { s.destroy(); res(false) })
    })
    if (ok) return true
    await new Promise(r => setTimeout(r, 200))
  }
  return false
}

export class BrowserManager {
  constructor({ profilesDir, chromiumBin = '', enabled = true, bus = null, log = console.log }) {
    this.profilesDir = profilesDir
    this.preferredChromiumBin = chromiumBin
    this.enabled = enabled
    this.bus = bus
    this.log = log
    this.instances = new Map() // botId -> instance state
    this.nextDisplayNum = 100
  }

  getStatus(botId) {
    const inst = this.instances.get(botId)
    if (!inst) {
      return {
        botId,
        enabled: this.enabled,
        running: false,
        vncReady: false,
        cdpReady: false,
        vncPort: 0,
        cdpPort: 0,
        url: '',
        title: '',
        takeover: false,
        takeoverReason: '',
        mode: 'stopped',
        error: '',
      }
    }
    return {
      botId,
      enabled: this.enabled,
      running: inst.running,
      vncReady: inst.vncReady,
      cdpReady: inst.cdpReady,
      vncPort: inst.vncPort,
      cdpPort: inst.cdpPort,
      url: inst.url,
      title: inst.title,
      takeover: inst.takeover,
      takeoverReason: inst.takeoverReason,
      mode: inst.mode,
      error: inst.error,
    }
  }

  listStatuses(botIds = []) {
    const map = {}
    for (const id of new Set([...botIds, ...this.instances.keys()])) {
      map[id] = this.getStatus(id)
    }
    return map
  }

  getVncPort(botId) {
    const inst = this.instances.get(botId)
    return inst?.vncReady ? inst.vncPort : 0
  }

  setTakeover(botId, active, reason = '') {
    let inst = this.instances.get(botId)
    if (!inst) {
      inst = this._emptyInstance(botId)
      this.instances.set(botId, inst)
    }
    inst.takeover = Boolean(active)
    inst.takeoverReason = active ? String(reason || 'Human takeover active') : ''
    this._emitStatus(botId)
    return this.getStatus(botId)
  }

  _emptyInstance(botId) {
    return {
      botId,
      running: false,
      vncReady: false,
      cdpReady: false,
      mode: 'stopped',
      displayNum: 0,
      vncPort: 0,
      cdpPort: 0,
      xvfbProc: null,
      vncProc: null,
      chromeProc: null,
      browser: null,
      context: null,
      page: null,
      url: '',
      title: '',
      takeover: false,
      takeoverReason: '',
      error: '',
    }
  }

  _emitStatus(botId) {
    this.bus?.publish('browser.status', { botId, status: this.getStatus(botId) })
  }

  async ensureStarted(botId, { startUrl = 'about:blank' } = {}) {
    if (!this.enabled) throw new Error('Browser subsystem is disabled')
    let inst = this.instances.get(botId)
    if (inst?.running && inst.cdpReady) return inst

    const chromiumPath = await resolveChromiumBin(this.preferredChromiumBin)
    if (!chromiumPath) {
      const msg = 'No Chromium/Chrome binary found. Install chromium (e.g. apt install chromium xvfb x11vnc) or set CHROMIUM_BIN.'
      inst = inst || this._emptyInstance(botId)
      inst.error = msg
      this.instances.set(botId, inst)
      this._emitStatus(botId)
      throw new Error(msg)
    }

    const profileDir = resolve(this.profilesDir, botId)
    mkdirSync(profileDir, { recursive: true })

    inst = this._emptyInstance(botId)
    this.instances.set(botId, inst)

    const hasXvfb = await commandExists('Xvfb')
    const hasX11vnc = await commandExists('x11vnc')
    const cdpPort = await findFreePort()
    inst.cdpPort = cdpPort

    const chromeEnv = { ...process.env }
    let headless = true

    // Prefer headed Chromium inside Xvfb + x11vnc for full live noVNC takeover
    if (hasXvfb && hasX11vnc) {
      let displayNum = this.nextDisplayNum
      while (existsSync(`/tmp/.X${displayNum}-lock`) || existsSync(`/tmp/.X11-unix/X${displayNum}`)) {
        displayNum += 1
      }
      this.nextDisplayNum = displayNum + 1
      const display = `:${displayNum}`
      const vncPort = await findFreePort()
      inst.displayNum = displayNum
      inst.vncPort = vncPort

      const xvfb = spawn('Xvfb', [display, '-screen', '0', '1280x860x24', '-ac', '-nolisten', 'tcp'], {
        stdio: 'ignore',
      })
      inst.xvfbProc = xvfb
      const xSock = `/tmp/.X11-unix/X${displayNum}`
      for (let i = 0; i < 30 && !existsSync(xSock); i++) {
        await new Promise(r => setTimeout(r, 100))
      }

      const vnc = spawn('x11vnc', [
        '-display', display,
        '-rfbport', String(vncPort),
        '-listen', '127.0.0.1',
        '-nopw',
        '-forever',
        '-shared',
        '-noxdamage',
      ], { stdio: 'ignore' })
      inst.vncProc = vnc

      inst.vncReady = await waitForTcpPort(vncPort, 8_000)
      if (inst.vncReady) {
        chromeEnv.DISPLAY = display
        headless = false
        inst.mode = 'xvfb-novnc'
      }
    }

    if (headless) {
      inst.mode = 'headless-cdp'
    }

    const chromeArgs = [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${cdpPort}`,
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-dev-shm-usage',
      '--window-size=1280,860',
      '--window-position=0,0',
      ...(headless ? ['--headless=new'] : []),
      ...(process.getuid?.() === 0 || process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
      startUrl,
    ]

    const chrome = spawn(chromiumPath, chromeArgs, {
      env: chromeEnv,
      stdio: 'ignore',
    })
    inst.chromeProc = chrome
    chrome.once('exit', () => {
      inst.running = false
      inst.cdpReady = false
      this._emitStatus(botId)
    })

    const versionInfo = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, 15_000)
    inst.cdpReady = true
    inst.running = true

    // Attach Playwright over CDP so human (noVNC) and bot share the EXACT same live browser & cookies
    try {
      const { chromium } = await import('playwright-core')
      const browser = await chromium.connectOverCDP(versionInfo.webSocketDebuggerUrl || `http://127.0.0.1:${cdpPort}`)
      inst.browser = browser
      inst.context = browser.contexts()[0] || await browser.newContext({ viewport: { width: 1280, height: 860 } })
      inst.page = inst.context.pages()[0] || await inst.context.newPage()
      inst.url = inst.page.url()
      inst.title = await inst.page.title().catch(() => '')
    } catch (err) {
      inst.error = `CDP attached warning: ${err.message}`
      this.log(`[browser:${botId}] playwright connectOverCDP warning: ${err.message}`)
    }

    this._emitStatus(botId)
    return inst
  }

  async _getPage(botId) {
    const inst = await this.ensureStarted(botId)
    if (!inst.page || inst.page.isClosed()) {
      if (!inst.context) throw new Error('Playwright context unavailable')
      inst.page = inst.context.pages()[0] || await inst.context.newPage()
    }
    return { inst, page: inst.page }
  }

  async navigate(botId, url) {
    const target = /^https?:\/\//i.test(url) ? url : `https://${url}`
    const { inst, page } = await this._getPage(botId)
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    inst.url = page.url()
    inst.title = await page.title().catch(() => '')
    this._emitStatus(botId)
    return this.snapshot(botId)
  }

  async snapshot(botId) {
    const { inst, page } = await this._getPage(botId)
    inst.url = page.url()
    inst.title = await page.title().catch(() => '')
    const data = await page.evaluate(() => {
      const text = (document.body?.innerText || '').replace(/\s+\n/g, '\n').trim().slice(0, 6000)
      const elements = Array.from(document.querySelectorAll('a,button,input,textarea,select,[role="button"]'))
        .slice(0, 40)
        .map((el, i) => ({
          index: i + 1,
          tag: el.tagName.toLowerCase(),
          text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || '').trim().slice(0, 80),
          href: el.getAttribute('href') || '',
          type: el.getAttribute('type') || '',
        }))
      return { text, elements }
    })
    this._emitStatus(botId)
    return { url: inst.url, title: inst.title, ...data }
  }

  async act(botId, { action, selector = '', text = '' }) {
    const { inst, page } = await this._getPage(botId)
    if (inst.takeover) {
      return { isError: true, text: 'Browser is currently under human takeover. Wait until the user hands it back.' }
    }
    switch (action) {
      case 'click':
        await page.locator(selector).first().click({ timeout: 10_000 })
        break
      case 'type':
        await page.locator(selector).first().fill(String(text), { timeout: 10_000 })
        break
      case 'press':
        if (selector) await page.locator(selector).first().press(String(text || 'Enter'), { timeout: 10_000 })
        else await page.keyboard.press(String(text || 'Enter'))
        break
      case 'scroll':
        await page.mouse.wheel(0, Number(text) || 600)
        break
      case 'back':
        await page.goBack({ timeout: 15_000 }).catch(() => {})
        break
      case 'reload':
        await page.reload({ timeout: 20_000 })
        break
      default:
        throw new Error(`Unsupported browser action: ${action}`)
    }
    await page.waitForTimeout(300)
    return this.snapshot(botId)
  }

  async screenshot(botId) {
    const { inst, page } = await this._getPage(botId)
    const buf = await page.screenshot({ type: 'jpeg', quality: 75 })
    inst.url = page.url()
    inst.title = await page.title().catch(() => '')
    return {
      mimeType: 'image/jpeg',
      data: buf.toString('base64'),
      url: inst.url,
      title: inst.title,
    }
  }

  async stop(botId) {
    const inst = this.instances.get(botId)
    if (!inst) return this.getStatus(botId)
    try { await inst.browser?.close() } catch {}
    for (const proc of [inst.chromeProc, inst.vncProc, inst.xvfbProc]) {
      if (proc && proc.exitCode === null) {
        try { proc.kill('SIGTERM') } catch {}
      }
    }
    this.instances.delete(botId)
    this._emitStatus(botId)
    return this.getStatus(botId)
  }

  async shutdown() {
    await Promise.allSettled(Array.from(this.instances.keys()).map(id => this.stop(id)))
  }
}
