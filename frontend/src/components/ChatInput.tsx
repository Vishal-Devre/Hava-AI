import { useEffect, useRef, type FormEvent, type KeyboardEvent } from 'react'
import type { DocumentSummary, DocumentUploadState } from '../types'
import { ArrowUpIcon, CloseIcon, FileIcon, PlusIcon, RefreshIcon, StopIcon } from './Icons'
import './ChatInput.css'

interface ChatInputProps {
  value: string
  isSending: boolean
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
  focusSignal: number
}

export function ChatInput({
  value,
  isSending,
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
  focusSignal,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadsBusy = uploads.some((upload) => upload.phase !== 'failed')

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
    if (isSending || uploadsBusy || !value.trim()) return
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
        {(documents.length > 0 || uploads.length > 0) && (
          <div className="composer__attachments" aria-label="Attached documents">
            {documents.map((document) => (
              <div className="attachment-card" key={document.id}>
                <FileIcon />
                <div className="attachment-card__info">
                  <strong title={document.filename}>{document.filename}</strong>
                  <small>PDF · {formatFileSize(document.file_size)} · Ready</small>
                </div>
                <button
                  type="button"
                  className="attachment-card__remove"
                  aria-label={`Remove ${document.filename} from this conversation`}
                  title="Remove from this conversation"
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
                    {upload.phase === 'uploading' && `Uploading · ${upload.progress}%`}
                    {upload.phase === 'processing' && 'Processing document…'}
                    {upload.phase === 'linking' && 'Adding to this conversation…'}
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
        <div className="composer__input-row">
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
          <button
            className="icon-button composer__attach"
            type="button"
            aria-label="Attach PDF"
            title="Attach PDF"
            disabled={isSending}
            onClick={() => fileInputRef.current?.click()}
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
              title={uploadsBusy ? 'Wait for document processing to finish' : 'Send message'}
              disabled={!value.trim() || uploadsBusy}
            >
              <ArrowUpIcon />
            </button>
          )}
        </div>
      </form>
      <p className="composer-hint">
        <span>Hava can make mistakes. Check important information.</span>
        <span className="composer-hint__keys">
          <kbd>Enter</kbd> to send · <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line
        </span>
        <button type="button" className="composer-hint__manage" onClick={onManageDocuments}>
          My documents
        </button>
      </p>
    </div>
  )
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
