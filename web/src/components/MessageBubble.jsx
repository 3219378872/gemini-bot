import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ChevronDown,
  ChevronRight,
  BrainCircuit,
  Wrench,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  FileText,
  AlertTriangle,
  Ban,
} from 'lucide-react'
import { formatTime } from '../api.js'

function ToolCallPill({ call }) {
  const [open, setOpen] = useState(false)
  const status = String(call.status || 'done').toLowerCase()
  const isRunning = status === 'running' || status === 'in_progress' || status === 'pending'
  const isError = status === 'error' || status === 'failed'

  const label = call.title || call.name || 'tool'
  const formattedInput =
    call.input != null
      ? typeof call.input === 'string'
        ? call.input
        : JSON.stringify(call.input, null, 2)
      : ''

  return (
    <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-zinc-900/80 transition cursor-pointer"
      >
        {isRunning ? (
          <Loader2 className="w-3.5 h-3.5 text-indigo-400 animate-spin shrink-0" />
        ) : isError ? (
          <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        )}
        <Wrench className="w-3 h-3 text-zinc-500 shrink-0" />
        <span className="font-mono text-[11px] text-zinc-200 truncate flex-1">{label}</span>
        <span className="text-[10px] uppercase tracking-wider text-zinc-500 shrink-0">{status}</span>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-3 py-2 border-t border-zinc-800/80 space-y-2 bg-black/40 text-[11px] font-mono">
          {formattedInput && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">Input</div>
              <pre className="whitespace-pre-wrap break-all text-zinc-300 max-h-44 overflow-y-auto bg-zinc-950/80 p-2 rounded border border-zinc-800/70">
                {formattedInput}
              </pre>
            </div>
          )}
          {call.output ? (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">Output</div>
              <pre className="whitespace-pre-wrap break-all text-zinc-300 max-h-56 overflow-y-auto bg-zinc-950/80 p-2 rounded border border-zinc-800/70">
                {typeof call.output === 'string' ? call.output : JSON.stringify(call.output, null, 2)}
              </pre>
            </div>
          ) : (
            <div className="text-zinc-500 italic">{isRunning ? 'Executing…' : 'No output'}</div>
          )}
        </div>
      )}
    </div>
  )
}

function AttachmentsList({ attachments = [] }) {
  if (!attachments.length) return null
  return (
    <div className="flex flex-wrap gap-2 mt-2">
      {attachments.map((att, idx) => {
        const isImg = att.mimeType?.startsWith('image/') && att.url
        if (isImg) {
          return (
            <a
              key={`${att.url || att.name}-${idx}`}
              href={att.url}
              target="_blank"
              rel="noreferrer"
              className="group relative block rounded-xl overflow-hidden border border-zinc-700/70 bg-zinc-950 max-w-[220px]"
            >
              <img
                src={att.url}
                alt={att.name || 'attachment'}
                className="max-h-44 w-auto object-cover group-hover:opacity-90 transition"
              />
              <div className="px-2 py-1 text-[10px] text-zinc-400 truncate bg-zinc-950/90 border-t border-zinc-800">
                {att.name || 'image'}
              </div>
            </a>
          )
        }
        return (
          <a
            key={`${att.url || att.name}-${idx}`}
            href={att.url || '#'}
            target={att.url ? '_blank' : undefined}
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900/90 border border-zinc-700/70 text-xs text-zinc-300 hover:border-indigo-500/50 transition"
          >
            <FileText className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span className="truncate max-w-[180px]">{att.name || 'file'}</span>
          </a>
        )
      })}
    </div>
  )
}

export default function MessageBubble({ message, bot }) {
  const [thoughtsOpen, setThoughtsOpen] = useState(false)
  const isUser = message.senderType === 'user'
  const isRoutine = message.senderType === 'routine'
  const isStreaming = message.status === 'streaming'
  const isError = message.status === 'error'
  const isCancelled = message.status === 'cancelled'
  const hasThoughts = Boolean(message.thoughts?.trim())
  const toolCalls = Array.isArray(message.toolCalls) ? message.toolCalls : []
  const attachments = Array.isArray(message.attachments) ? message.attachments : []

  if (isRoutine) {
    return (
      <div className="flex justify-center my-3">
        <div className="max-w-2xl w-full rounded-xl bg-violet-500/10 border border-violet-500/25 px-4 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-2 text-violet-300 font-medium mb-1">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>{message.senderName || 'Scheduled Routine'}</span>
            </span>
            <span className="text-[10px] text-violet-400/80">{formatTime(message.createdAt)}</span>
          </div>
          <p className="text-zinc-300 whitespace-pre-wrap">{message.content}</p>
        </div>
      </div>
    )
  }

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] md:max-w-[75%] flex flex-col items-end">
          <div className="flex items-center gap-2 mb-1 px-1 text-[11px] text-zinc-500">
            <span>{message.senderName || 'You'}</span>
            {message.imSource?.platform && (
              <span className="px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-400 text-[10px] uppercase">
                {message.imSource.platform}
              </span>
            )}
            <span>{formatTime(message.createdAt)}</span>
          </div>
          <div className="rounded-2xl rounded-tr-sm bg-indigo-600/25 border border-indigo-500/35 px-4 py-2.5 text-sm text-zinc-100 shadow-sm">
            {message.content && (
              <div className="whitespace-pre-wrap break-words leading-relaxed">{message.content}</div>
            )}
            <AttachmentsList attachments={attachments} />
          </div>
        </div>
      </div>
    )
  }

  // Bot Message
  const avatar = bot?.avatar || '🤖'
  const senderName = message.senderName || bot?.name || 'Assistant'

  return (
    <div className="flex items-start gap-3">
      <div className="w-8 h-8 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center text-base shrink-0 mt-0.5">
        {avatar}
      </div>

      <div className="min-w-0 flex-1 max-w-[90%] md:max-w-[85%]">
        <div className="flex items-center flex-wrap gap-2 mb-1">
          <span className="text-xs font-semibold text-zinc-200">{senderName}</span>
          <span className="text-[11px] text-zinc-500">{formatTime(message.createdAt)}</span>
          {isStreaming && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-[10px] text-indigo-300 font-medium">
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
              <span>Generating</span>
            </span>
          )}
          {isCancelled && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-zinc-800 text-[10px] text-zinc-400">
              <Ban className="w-2.5 h-2.5" />
              <span>Cancelled</span>
            </span>
          )}
          {isError && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-[10px] text-rose-300">
              <AlertTriangle className="w-2.5 h-2.5" />
              <span>Error</span>
            </span>
          )}
        </div>

        <div
          className={`rounded-2xl rounded-tl-sm px-4 py-3 border shadow-sm space-y-2.5 ${
            isError
              ? 'bg-rose-950/25 border-rose-500/30'
              : 'bg-zinc-900/75 border-zinc-800/85'
          }`}
        >
          {/* Collapsible Thinking / Thoughts */}
          {hasThoughts && (
            <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setThoughtsOpen((o) => !o)}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60 transition cursor-pointer"
              >
                <BrainCircuit
                  className={`w-3.5 h-3.5 text-violet-400 shrink-0 ${
                    isStreaming && !message.content ? 'animate-pulse' : ''
                  }`}
                />
                <span className="font-medium">
                  {isStreaming && !message.content ? 'Thinking…' : 'Thoughts'}
                </span>
                <span className="text-[10px] text-zinc-500 ml-auto">
                  {thoughtsOpen ? 'Hide' : `${message.thoughts.length} chars`}
                </span>
                {thoughtsOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                )}
              </button>
              {thoughtsOpen && (
                <div className="px-3 py-2 border-t border-zinc-800/80 text-xs text-zinc-400 whitespace-pre-wrap font-mono leading-relaxed max-h-64 overflow-y-auto">
                  {message.thoughts}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Tool Calls */}
          {toolCalls.length > 0 && (
            <div className="space-y-1.5">
              {toolCalls.map((call, idx) => (
                <ToolCallPill key={call.id || idx} call={call} />
              ))}
            </div>
          )}

          {/* Markdown Content */}
          {message.content ? (
            <div className="md-prose">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ node, ...props }) => (
                    <a {...props} target="_blank" rel="noreferrer" />
                  ),
                }}
              >
                {message.content}
              </ReactMarkdown>
            </div>
          ) : isStreaming ? (
            <div className="flex items-center gap-2 text-xs text-zinc-400 py-0.5">
              <span className="inline-flex gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce [animation-delay:-0.2s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-bounce [animation-delay:-0.1s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-bounce" />
              </span>
              <span>{hasThoughts ? 'Reasoning…' : 'Working…'}</span>
            </div>
          ) : null}

          <AttachmentsList attachments={attachments} />
        </div>
      </div>
    </div>
  )
}
