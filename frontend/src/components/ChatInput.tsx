import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { DocumentSummary, DocumentUploadState } from '../types'
import {
  ArrowUpIcon,
  CloseIcon,
  FileIcon,
  MicIcon,
  PlusIcon,
  RefreshIcon,
  StopIcon,
  UploadIcon,
} from './Icons'
import './ChatInput.css'

interface ChatInputProps {
  value: string
  isSending: boolean
  isAuthenticated: boolean
  documents: DocumentSummary[]
  uploads: DocumentUploadState[]
  onSelectFiles: (files: File[]) => void
  onRemoveDocument: (document: DocumentSummary) => void
  onRemoveUpload: (uploadId: string) => void
  onRetryUpload: (uploadId: string) => void
  onChange: (next: string) => void
  onSend: () => void
  onStop: () => void
  onManageDocuments: () => void
  onRequireAuthForDocs: () => void
  focusSignal: number
}

export function ChatInput({
  value,
  isSending,
  isAuthenticated,
  documents,
  uploads,
  onSelectFiles,
  onRemoveDocument,
  onRemoveUpload,
  onRetryUpload,
  onChange,
  onSend,
  onStop,
  onManageDocuments,
  onRequireAuthForDocs,
  focusSignal,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const attachMenuWrapRef = useRef<HTMLDivElement | null>(null)
  const attachButtonRef = useRef<HTMLButtonElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const uploadsBusy = uploads.some((upload) => upload.phase !== 'failed')
  const canSend = Boolean(value.trim()) && !uploadsBusy && !isSending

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

  useEffect(() => {
    if (!menuOpen) return
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        attachMenuWrapRef.current &&
        !attachMenuWrapRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false)
      }
    }
    const handleEscape = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        attachButtonRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [menuOpen])

  const submitIfReady = () => {
    if (!canSend) return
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

  const handleUploadOption = () => {
    setMenuOpen(false)
    if (!isAuthenticated) {
      onRequireAuthForDocs()
      return
    }
    fileInputRef.current?.click()
  }

  const handleManageOption = () => {
    setMenuOpen(false)
    if (!isAuthenticated) {
      onRequireAuthForDocs()
      return
    }
    onManageDocuments()
  }

  return (
    <div className="composer-wrap">
      {(documents.length > 0 || uploads.length > 0) && (
        <div className="composer__attachments" aria-label="Attached documents">
          {documents.map((document) => (
            <div className="attachment-card" key={document.id}>
              <FileIcon />
              <div className="attachment-card__info">
                <strong title={document.filename}>{document.filename}</strong>
                <small>{formatFileSize(document.file_size)} · Ready</small>
              </div>
              <button
                type="button"
                className="attachment-card__remove"
                aria-label={`Remove ${document.filename} from this conversation`}
                title="Remove from this chat"
                onClick={() => onRemoveDocument(document)}
              >
                <CloseIcon />
              </button>
            </div>
          ))}
          {uploads.map((upload) => (
            <div className={`attachment-card attachment-card--${upload.phase}`} key={upload.id}>
              <FileIcon />
              <div className="attachment-card__info">
                <strong title={upload.file.name}>{upload.file.name}</strong>
                <small>
                  {upload.phase === 'uploading' &&
                    `${formatFileSize(upload.file.size)} · Uploading ${upload.progress}%`}
                  {upload.phase === 'processing' &&
                    `${formatFileSize(upload.file.size)} · Processing…`}
                  {upload.phase === 'linking' &&
                    `${formatFileSize(upload.file.size)} · Ready soon…`}
                  {upload.phase === 'failed' && (upload.error || 'Upload failed')}
                </small>
                {upload.phase === 'uploading' && (
                  <span
                    className="attachment-card__progress"
                    role="progressbar"
                    aria-valuenow={upload.progress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <span style={{ width: `${upload.progress}%` }} />
                  </span>
                )}
              </div>
              {upload.phase === 'failed' ? (
                <button
                  type="button"
                  className="attachment-card__retry"
                  aria-label={`Retry upload of ${upload.file.name}`}
                  title="Retry upload"
                  onClick={() => onRetryUpload(upload.id)}
                >
                  <RefreshIcon />
                </button>
              ) : upload.phase === 'linking' ? (
                <span className="attachment-card__spinner" aria-label="Finishing attachment" />
              ) : (
                <button
                  type="button"
                  className="attachment-card__remove"
                  aria-label={`Cancel upload of ${upload.file.name}`}
                  title="Cancel upload"
                  onClick={() => onRemoveUpload(upload.id)}
                >
                  <CloseIcon />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <input
        ref={fileInputRef}
        className="sr-only"
        type="file"
        accept=".pdf,application/pdf"
        multiple
        aria-label="Choose PDF documents"
        onChange={(event) => {
          onSelectFiles(Array.from(event.currentTarget.files || []))
          event.currentTarget.value = ''
        }}
      />

      <form className="composer-dock" onSubmit={handleSubmit}>
        <div className="composer-plus-wrap" ref={attachMenuWrapRef}>
          <button
            ref={attachButtonRef}
            className={`composer-tool${menuOpen ? ' is-open' : ''}`}
            type="button"
            aria-label="Attach or manage documents"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="Attach PDF"
            disabled={isSending}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <PlusIcon />
          </button>

          {menuOpen && (
            <div className="composer-popover" role="menu" aria-label="Attachment options">
              <button type="button" role="menuitem" onClick={handleUploadOption}>
                <UploadIcon />
                <span>
                  <strong>Upload PDF</strong>
                  <small>Ask questions about a document</small>
                </span>
              </button>
              {isAuthenticated && (
                <button type="button" role="menuitem" onClick={handleManageOption}>
                  <FileIcon />
                  <span>
                    <strong>Your documents</strong>
                    <small>Attach or manage saved PDFs</small>
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        <div
          className="composer-box"
          onClick={() => textareaRef.current?.focus()}
        >
          <label className="sr-only" htmlFor="userInput">
            Ask Hava anything
          </label>
          <textarea
            ref={textareaRef}
            id="userInput"
            rows={1}
            placeholder="Ask Hava anything…"
            autoComplete="off"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>

        <div className="composer-mic-wrap">
          <button
            className="composer-tool composer-mic"
            type="button"
            aria-label="Voice input coming soon"
            aria-disabled="true"
            title="Voice input coming soon"
            onClick={(event) => event.preventDefault()}
          >
            <MicIcon />
          </button>
          <span className="composer-tooltip" role="tooltip">
            Voice input coming soon
          </span>
        </div>

        {isSending ? (
          <button
            className="composer-action composer-action--stop"
            type="button"
            aria-label="Stop generating"
            title="Stop generating"
            onClick={onStop}
          >
            <StopIcon />
          </button>
        ) : (
          <button
            className="composer-action composer-action--send"
            type="submit"
            aria-label="Send message"
            title={uploadsBusy ? 'Wait for document processing to finish' : 'Send message'}
            disabled={!canSend}
          >
            <ArrowUpIcon />
          </button>
        )}
      </form>

      <p className="composer-hint">
        <span>Hava can make mistakes. Check important information.</span>
        <span className="composer-hint__keys">
          <kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line
        </span>
      </p>
    </div>
  )
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
