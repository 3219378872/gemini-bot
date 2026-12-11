async function request(path, options = {}) {
  const { body, headers = {}, ...rest } = options
  const init = {
    credentials: 'same-origin',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...rest,
  }
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
  }

  const res = await fetch(path, init)
  const text = await res.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { raw: text }
    }
  }
  if (!res.ok) {
    const err = new Error(data?.error || data?.message || `HTTP ${res.status}`)
    err.status = res.status
    err.data = data
    throw err
  }
  return data
}

export const api = {
  // Auth
  getAuthMe: () => request('/api/auth/me'),
  login: ({ token = '', password = '' }) => request('/api/auth/login', { method: 'POST', body: { token, password } }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),

  // Full state snapshot
  getState: () => request('/api/state'),

  // Bots
  createBot: (data) => request('/api/bots', { method: 'POST', body: data }),
  updateBot: (id, patch) => request(`/api/bots/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  deleteBot: (id) => request(`/api/bots/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Groups
  createGroup: (data) => request('/api/groups', { method: 'POST', body: data }),
  updateGroup: (id, patch) => request(`/api/groups/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  deleteGroup: (id) => request(`/api/groups/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Channels & Messages
  listMessages: (type, id, limit = 100) =>
    request(`/api/channels/${encodeURIComponent(type)}/${encodeURIComponent(id)}/messages?limit=${limit}`),
  sendMessage: (type, id, { content, attachments = [] }) =>
    request(`/api/channels/${encodeURIComponent(type)}/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: { content, attachments },
    }),
  cancelChannel: (type, id) =>
    request(`/api/channels/${encodeURIComponent(type)}/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  resetChannel: (type, id) =>
    request(`/api/channels/${encodeURIComponent(type)}/${encodeURIComponent(id)}/reset`, { method: 'POST' }),
  clearMessages: (type, id) =>
    request(`/api/channels/${encodeURIComponent(type)}/${encodeURIComponent(id)}/messages`, { method: 'DELETE' }),

  // Uploads
  uploadFile: ({ name, mimeType, dataBase64 }) =>
    request('/api/uploads', { method: 'POST', body: { name, mimeType, dataBase64 } }),

  // Approvals
  resolveApproval: (id, decision) =>
    request(`/api/approvals/${encodeURIComponent(id)}`, { method: 'POST', body: { decision } }),

  // Memories
  listMemories: (scope = '') =>
    request(`/api/memories${scope ? `?scope=${encodeURIComponent(scope)}` : ''}`),
  saveMemory: (data) => request('/api/memories', { method: 'POST', body: data }),
  deleteMemory: (id) => request(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  tidyMemories: (scope = 'shared') => request('/api/memories/tidy', { method: 'POST', body: { scope } }),

  // Routines
  listRoutines: () => request('/api/routines'),
  createRoutine: (data) => request('/api/routines', { method: 'POST', body: data }),
  updateRoutine: (id, patch) => request(`/api/routines/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  deleteRoutine: (id) => request(`/api/routines/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  runRoutine: (id) => request(`/api/routines/${encodeURIComponent(id)}/run`, { method: 'POST' }),

  // IM Channels & Bindings
  listImChannels: () => request('/api/im/channels'),
  testImChannel: (platform, config) =>
    request(`/api/im/channels/${encodeURIComponent(platform)}/test`, { method: 'POST', body: { config } }),
  saveImChannel: (platform, { enabled, config }) =>
    request(`/api/im/channels/${encodeURIComponent(platform)}`, { method: 'PUT', body: { enabled, config } }),
  deleteImBinding: (id) => request(`/api/im/bindings/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Agy
  getAgyStatus: () => request('/api/agy/status'),
  refreshAgy: () => request('/api/agy/refresh', { method: 'POST' }),

  // Browser
  getBrowserStatus: (botId) => request(`/api/browser/${encodeURIComponent(botId)}/status`),
  startBrowser: (botId, url) =>
    request(`/api/browser/${encodeURIComponent(botId)}/start`, { method: 'POST', body: url ? { url } : {} }),
  stopBrowser: (botId) =>
    request(`/api/browser/${encodeURIComponent(botId)}/stop`, { method: 'POST' }),
  navigateBrowser: (botId, url) =>
    request(`/api/browser/${encodeURIComponent(botId)}/navigate`, { method: 'POST', body: { url } }),
  setBrowserTakeover: (botId, active, reason = '') =>
    request(`/api/browser/${encodeURIComponent(botId)}/takeover`, { method: 'POST', body: { active, reason } }),
  getBrowserScreenshot: (botId) => request(`/api/browser/${encodeURIComponent(botId)}/screenshot`),
}

export function getBrowserVncWsUrl(botId) {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/api/browser/${encodeURIComponent(botId)}/vnc`
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsDataURL(file)
  })
}

export function formatTime(iso) {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    const now = new Date()
    const sameDay = d.toDateString() === now.toDateString()
    if (sameDay) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}
