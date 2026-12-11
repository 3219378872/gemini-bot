import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const COOKIE_NAME = 'geminibot_session'
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8')
  const bufB = Buffer.from(String(b || ''), 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function parseCookies(header = '') {
  const out = {}
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    out[k] = decodeURIComponent(v)
  }
  return out
}

export class AuthManager {
  constructor({ store, config }) {
    this.store = store
    this.config = config
    this.cookieSecret = ''
    this.accessToken = ''
  }

  async init() {
    let secret = await this.store.getSetting('auth.cookieSecret')
    if (!secret) {
      secret = randomBytes(32).toString('hex')
      await this.store.setSetting('auth.cookieSecret', secret)
    }
    this.cookieSecret = secret

    let accessToken = await this.store.getSetting('auth.accessToken')
    if (!accessToken) {
      accessToken = randomBytes(24).toString('base64url')
      await this.store.setSetting('auth.accessToken', accessToken)
    }
    this.accessToken = accessToken
  }

  getLoginToken() {
    return this.accessToken
  }

  getAuthMode() {
    return this.config.authPassword ? 'password' : 'token'
  }

  isTrustedHost(req) {
    const rawHost = String(req.headers.host || '').trim().toLowerCase()
    const hostname = rawHost.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
    if (!hostname || hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1') {
      return true
    }
    if (!this.config.trustedHosts || this.config.trustedHosts.length === 0) {
      return true
    }
    return this.config.trustedHosts.some(h => h.toLowerCase().replace(/:\d+$/, '') === hostname)
  }

  verifyCredentials({ token = '', password = '' } = {}) {
    if (token && safeEqual(token.trim(), this.accessToken)) return true
    if (this.config.authPassword && password && safeEqual(password, this.config.authPassword)) return true
    if (!this.config.authPassword && password && safeEqual(password.trim(), this.accessToken)) return true
    return false
  }

  issueSessionCookie(req) {
    const exp = Date.now() + SESSION_TTL_MS
    const payload = Buffer.from(JSON.stringify({ exp, v: 1 })).toString('base64url')
    const sig = createHmac('sha256', this.cookieSecret).update(payload).digest('base64url')
    const val = `${payload}.${sig}`
    const isHttps = this.config.cookieSecure || req.headers['x-forwarded-proto'] === 'https'
    const parts = [
      `${COOKIE_NAME}=${encodeURIComponent(val)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    ]
    if (isHttps) parts.push('Secure')
    return parts.join('; ')
  }

  clearSessionCookie() {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  }

  verifySessionCookie(cookieHeader = '') {
    const cookies = parseCookies(cookieHeader)
    const raw = cookies[COOKIE_NAME]
    if (!raw || !raw.includes('.')) return false
    const [payload, sig] = raw.split('.')
    const expected = createHmac('sha256', this.cookieSecret).update(payload).digest('base64url')
    if (!safeEqual(sig, expected)) return false
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
      return typeof parsed.exp === 'number' && parsed.exp > Date.now()
    } catch {
      return false
    }
  }

  isAuthenticatedRequest(req) {
    if (this.verifySessionCookie(req.headers.cookie || '')) return true
    const authHeader = String(req.headers.authorization || '')
    if (authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice('Bearer '.length).trim()
      if (this.verifyCredentials({ token: bearer, password: bearer })) return true
    }
    return false
  }
}
