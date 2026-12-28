import { useEffect, useRef, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowUpIcon, PlusIcon, StopIcon } from './Icons'
import './ChatInput.css'

interface ChatInputProps {
  value: string
  isSending: boolean
  onChange: (next: string) => void
  onSend: () => void
  onStop: () => void
  onManageDocuments: () => void
  focusSignal: number
}

export function ChatInput({
  value,
  isSending,
  onChange,
  onSend,
  onStop,
  onManageDocuments,
  focusSignal,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [value])

  useEffect(() => {
    if (focusSignal > 0) {
      textareaRef.current?.focus()
    }
  }, [focusSignal])

  const submitIfReady = () => {
    if (isSending || !value.trim()) return
    onSend()
    textareaRef.current?.focus()
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    submitIfReady()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (isSending) return
      submitIfReady()
    }
  }

  return (
    <div className="composer-wrap">
      <form
        className="composer"
        onSubmit={handleSubmit}
        onClick={(e) => {
          if (e.target === e.currentTarget) textareaRef.current?.focus()
        }}
      >
        <button
          className="icon-button composer__attach"
          type="button"
          aria-label="Add or manage documents"
          title="Add or manage documents"
          onClick={onManageDocuments}
        >
          <PlusIcon />
        </button>
        <label className="sr-only" htmlFor="userInput">
          Message Hava
        </label>
        <textarea
          ref={textareaRef}
          id="userInput"
          rows={1}
          placeholder="Message Hava…"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {isSending ? (
          <button
            className="stop-button"
            type="button"
            aria-label="Stop generating"
            title="Stop generating"
            onClick={onStop}
          >
            <StopIcon />
          </button>
        ) : (
          <button
            className="send-button"
            type="submit"
            aria-label="Send message"
            title="Send message"
            disabled={!value.trim()}
          >
            <ArrowUpIcon />
          </button>
        )}
      </form>
      <p className="composer-hint">
        <span>Hava can make mistakes. Check important information.</span>
        <span>
          <kbd>Enter</kbd> to send · <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line
        </span>
      </p>
    </div>
  )
}
