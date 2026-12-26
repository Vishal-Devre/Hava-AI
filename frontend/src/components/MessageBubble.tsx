import { useState } from 'react'
import type { ChatMessage } from '../types'
import { CheckIcon, CopyIcon, RefreshIcon } from './Icons'
import { MarkdownContent } from './MarkdownContent'
import './MessageBubble.css'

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

        {message.loading ? (
          <div className="typing-indicator" aria-label="Hava is thinking">
            <span />
            <span />
            <span />
          </div>
        ) : isAssistant && !message.error ? (
          <MarkdownContent content={message.content} onCopyError={onCopyError} />
        ) : (
          <div className="message__text">{message.content}</div>
        )}

        {message.stopped && <div className="message__stopped">Generation stopped</div>}
      </div>
    </article>
  )
}
