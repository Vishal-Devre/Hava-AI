import { lazy, Suspense, useState } from 'react'
import type { ChatMessage } from '../types'
import { CheckIcon, CopyIcon, FileIcon, RefreshIcon } from './Icons'
import './MessageBubble.css'

const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((module) => ({
    default: module.MarkdownContent,
  })),
)

interface MessageBubbleProps {
  message: ChatMessage
  userInitial: string
  canRegenerate: boolean
  isSending: boolean
  onRegenerate: () => void
  onCopyError: (msg: string) => void
}

export function MessageBubble({
  message,
  userInitial,
  canRegenerate,
  isSending,
  onRegenerate,
  onCopyError,
}: MessageBubbleProps) {
  const [copied, setCopied] = useState(false)
  const isAssistant = message.role === 'assistant'

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      onCopyError('Could not copy to clipboard.')
    }
  }

  return (
    <article
      className={`message message--${message.role}${message.error ? ' message--error' : ''}`}
    >
      <div className="message__avatar">{isAssistant ? 'H' : userInitial}</div>
      <div className="message__content">
        <div className="message__header">
          <span className="message__label">{isAssistant ? 'Hava' : 'You'}</span>
          {isAssistant && !message.loading && (
            <div className="message__actions">
              {!message.error && message.content && (
                <button
                  type="button"
                  className={`message__action${copied ? ' is-copied' : ''}`}
                  aria-label="Copy response"
                  onClick={handleCopy}
                >
                  {copied ? <CheckIcon /> : <CopyIcon />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              )}
              {canRegenerate && (
                <button
                  type="button"
                  className="message__action"
                  aria-label={message.error ? 'Retry response' : 'Regenerate response'}
                  disabled={isSending}
                  onClick={onRegenerate}
                >
                  <RefreshIcon />
                  {message.error ? 'Retry' : 'Regenerate'}
                </button>
              )}
            </div>
          )}
        </div>

        {message.documents && message.documents.length > 0 && (
          <div className="message__attachments" aria-label="Documents attached to this message">
            {message.documents.map((document) => (
              <div className="message-document" key={document.id}>
                <FileIcon />
                <span>
                  <strong title={document.filename}>{document.filename}</strong>
                  <small>PDF · {formatFileSize(document.file_size)}</small>
                </span>
              </div>
            ))}
          </div>
        )}

        {message.loading ? (
          <div className="typing-indicator" aria-label="Hava is thinking">
            <span />
            <span />
            <span />
          </div>
        ) : isAssistant && !message.error ? (
          <>
            <Suspense fallback={<div className="markdown-loading">Formatting response…</div>}>
              <MarkdownContent content={message.content} onCopyError={onCopyError} />
            </Suspense>
            {message.sources && message.sources.length > 0 && (
              <div className="message__sources" aria-label="Document references used in this answer">
                <span className="message__sources-label">Sources</span>
                <div className="message__sources-list">
                  {message.sources.map((source) => (
                    <span className="message-source" key={source.document_id} title={source.filename}>
                      <FileIcon />
                      <strong>{source.filename}</strong>
                      {source.pages.length > 0 && <small>p. {source.pages.join(', ')}</small>}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="message__text">{message.content}</div>
        )}

        {message.stopped && <div className="message__stopped">Generation stopped</div>}
      </div>
    </article>
  )
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
