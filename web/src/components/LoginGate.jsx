import { useState } from 'react'
import { Sparkles, KeyRound, Eye, EyeOff, ArrowRight, Loader2, ShieldAlert } from 'lucide-react'
import { api } from '../api.js'

export default function LoginGate({ authMode = 'token', onAuthenticated }) {
  const [secret, setSecret] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const isPassword = authMode === 'password'

  async function handleSubmit(e) {
    e.preventDefault()
    const trimmed = secret.trim()
    if (!trimmed) {
      setError(`Please enter your ${isPassword ? 'password' : 'access token'}.`)
      return
    }
    setSubmitting(true)
    setError('')
    try {
      await api.login({ token: trimmed, password: trimmed })
      onAuthenticated?.()
    } catch (err) {
      setError(err.message || 'Authentication failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen w-full bg-zinc-950 flex items-center justify-center p-4 relative overflow-hidden">
      {/* Subtle Gemini indigo/violet radial backdrop */}
      <div
        className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[560px] h-[560px] rounded-full opacity-20 blur-3xl"
        style={{ background: 'radial-gradient(circle, #6366f1 0%, #8b5cf6 45%, transparent 75%)' }}
      />

      <div className="relative w-full max-w-md rounded-2xl bg-zinc-900/85 border border-zinc-800/90 shadow-2xl shadow-black/60 backdrop-blur-xl p-7">
        <div className="flex items-center gap-3.5 mb-6">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/25 shrink-0">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-zinc-100 tracking-tight">Gemini Bot</h1>
            <p className="text-xs text-zinc-400">Multi-Agent Workspace powered by Antigravity</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              {isPassword ? 'Workspace Password' : 'Access Token or Password'}
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type={showSecret ? 'text' : 'password'}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={isPassword ? 'Enter workspace password…' : 'Paste access token from startup logs…'}
                autoFocus
                autoComplete="current-password"
                className="w-full rounded-xl bg-zinc-950/90 border border-zinc-800 focus:border-indigo-500/80 focus:ring-2 focus:ring-indigo-500/20 outline-none pl-10 pr-10 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 transition"
              />
              <button
                type="button"
                onClick={() => setShowSecret((s) => !s)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-zinc-500 hover:text-zinc-300 rounded-lg transition"
                aria-label={showSecret ? 'Hide secret' : 'Show secret'}
              >
                {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-500">
              {isPassword
                ? 'Configured via GEMINI_BOT_PASSWORD on the server.'
                : 'Tip: You can also open the one-click login link printed in the server console.'}
            </p>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-400 hover:to-violet-500 disabled:opacity-60 text-white font-medium text-sm py-2.5 px-4 shadow-lg shadow-indigo-500/20 transition cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Signing in…</span>
              </>
            ) : (
              <>
                <span>Enter Workspace</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  )
}
