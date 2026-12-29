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

interface SpeechRecognitionAlternativeLike {
  transcript: string
}

interface SpeechRecognitionResultLike extends ArrayLike<SpeechRecognitionAlternativeLike> {
  isFinal: boolean
}

interface SpeechRecognitionResultEventLike extends Event {
  resultIndex: number
  results: ArrayLike<SpeechRecognitionResultLike>
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string
}

interface SpeechRecognitionLike {
  continuous: boolean
  interimResults: boolean
  lang: string
  maxAlternatives: number
  onstart: (() => void) | null
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: new () => SpeechRecognitionLike
  webkitSpeechRecognition?: new () => SpeechRecognitionLike
}

type VoiceState = 'idle' | 'starting' | 'listening' | 'stopping' | 'error'

function getSpeechRecognitionConstructor():
  | (new () => SpeechRecognitionLike)
  | undefined {
  if (typeof window === 'undefined' || !window.isSecureContext) return undefined
  const speechWindow = window as SpeechRecognitionWindow
  return speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition
}

function appendTranscript(base: string, transcript: string): string {
  const spoken = transcript.trim()
  if (!spoken) return base
  if (!base) return spoken
  return `${base}${/\s$/.test(base) ? '' : ' '}${spoken}`
}

function speechErrorMessage(error: string): string {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow it in your browser settings and try again.'
    case 'audio-capture':
      return 'No microphone was found. Connect a microphone and try again.'
    case 'no-speech':
      return 'No speech was detected. Try again when you are ready.'
    case 'network':
      return 'Speech recognition could not connect. Check your connection and try again.'
    case 'language-not-supported':
      return 'Voice input is not available for your browser language.'
    default:
      return 'Voice input stopped unexpectedly. Please try again.'
  }
}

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
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const voiceBaseRef = useRef('')
  const transcriptRef = useRef('')
  const voiceErrorRef = useRef('')
  const stopRequestedRef = useRef(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [voiceState, setVoiceState] = useState<VoiceState>('idle')
  const [voiceError, setVoiceError] = useState('')
  const speechSupported = Boolean(getSpeechRecognitionConstructor())

  const uploadsBusy = uploads.some((upload) => upload.phase !== 'failed')
  const voiceBusy =
    voiceState === 'starting' || voiceState === 'listening' || voiceState === 'stopping'
  const canSend = Boolean(value.trim()) && !uploadsBusy && !isSending && !voiceBusy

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

  useEffect(() => {
    return () => {
      const recognition = recognitionRef.current
      recognitionRef.current = null
      if (!recognition) return
      recognition.onstart = null
      recognition.onresult = null
      recognition.onerror = null
      recognition.onend = null
      recognition.abort()
    }
  }, [])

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

  const handleVoiceInput = () => {
    const activeRecognition = recognitionRef.current
    if (activeRecognition && (voiceState === 'starting' || voiceState === 'listening')) {
      stopRequestedRef.current = true
      setVoiceState('stopping')
      activeRecognition.stop()
      return
    }
    if (voiceBusy || !speechSupported) return

    const Recognition = getSpeechRecognitionConstructor()
    if (!Recognition) return

    let recognition: SpeechRecognitionLike
    try {
      recognition = new Recognition()
    } catch (error) {
      const message =
        error instanceof Error && ['NotAllowedError', 'SecurityError'].includes(error.name)
          ? speechErrorMessage('not-allowed')
          : 'Could not start voice input. Check your microphone and try again.'
      voiceErrorRef.current = message
      setVoiceError(message)
      setVoiceState('error')
      return
    }

    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = navigator.language || 'en-US'
    recognition.maxAlternatives = 1
    voiceBaseRef.current = value
    transcriptRef.current = ''
    voiceErrorRef.current = ''
    stopRequestedRef.current = false
    setVoiceError('')
    setVoiceState('starting')
    recognitionRef.current = recognition

    recognition.onstart = () => {
      if (!stopRequestedRef.current) setVoiceState('listening')
    }
    recognition.onresult = (event) => {
      let finalTranscript = ''
      let interimTranscript = ''
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index]
        const alternative = result?.[0]
        if (!alternative) continue
        if (result.isFinal) finalTranscript += alternative.transcript
        else interimTranscript += alternative.transcript
      }

      transcriptRef.current = `${finalTranscript}${interimTranscript}`
      onChange(appendTranscript(voiceBaseRef.current, transcriptRef.current))
    }
    recognition.onerror = (event) => {
      if (event.error === 'aborted') return
      const message = speechErrorMessage(event.error)
      voiceErrorRef.current = message
      setVoiceError(message)
      setVoiceState('stopping')
    }
    recognition.onend = () => {
      onChange(appendTranscript(voiceBaseRef.current, transcriptRef.current))
      recognitionRef.current = null
      stopRequestedRef.current = false
      setVoiceState(voiceErrorRef.current ? 'error' : 'idle')
      textareaRef.current?.focus()
    }

    try {
      recognition.start()
    } catch (error) {
      recognitionRef.current = null
      const message =
        error instanceof Error && ['NotAllowedError', 'SecurityError'].includes(error.name)
          ? speechErrorMessage('not-allowed')
          : 'Could not start voice input. Check your microphone and try again.'
      voiceErrorRef.current = message
      setVoiceError(message)
      setVoiceState('error')
    }
  }

  const voiceButtonLabel = !speechSupported
    ? 'Voice input is not supported in this browser'
    : voiceState === 'starting'
      ? 'Starting voice input'
      : voiceState === 'listening'
        ? 'Stop voice input'
        : voiceState === 'stopping'
          ? 'Finishing voice input'
          : voiceState === 'error'
            ? 'Try voice input again'
            : 'Start voice input'
  const voiceHint = voiceError
    ? voiceError
    : voiceState === 'starting'
      ? 'Starting voice input…'
      : voiceState === 'listening'
        ? 'Listening… Select the stop button when you are done.'
        : voiceState === 'stopping'
          ? 'Finishing transcription…'
          : !speechSupported
            ? 'Voice input is unavailable in this browser or connection.'
            : 'Hava can make mistakes. Check important information.'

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
            disabled={voiceBusy}
            onChange={(e) => {
              if (voiceError) {
                voiceErrorRef.current = ''
                setVoiceError('')
                setVoiceState('idle')
              }
              onChange(e.target.value)
            }}
            onKeyDown={handleKeyDown}
          />
        </div>

        <div className="composer-mic-wrap">
          <button
            className={`composer-tool composer-mic${voiceState === 'listening' || voiceState === 'starting' ? ' is-listening' : ''}${voiceState === 'error' ? ' is-error' : ''}`}
            type="button"
            aria-label={voiceButtonLabel}
            aria-describedby="voiceInputTooltip"
            aria-pressed={voiceState === 'listening' || voiceState === 'starting'}
            title={voiceButtonLabel}
            disabled={!speechSupported || isSending || voiceState === 'stopping'}
            onClick={handleVoiceInput}
          >
            {voiceState === 'starting' ||
            voiceState === 'listening' ||
            voiceState === 'stopping' ? (
              <StopIcon />
            ) : (
              <MicIcon />
            )}
          </button>
          <span className="composer-tooltip" id="voiceInputTooltip" role="tooltip">
            {!speechSupported
              ? 'Voice input is not supported in this browser or connection'
              : voiceState === 'listening' || voiceState === 'starting'
                ? 'Click to stop dictation'
                : voiceState === 'stopping'
                  ? 'Finishing transcription'
                  : 'Use voice input'}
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
        <span
          className={`composer-hint__status${voiceError ? ' is-error' : ''}${voiceState === 'listening' ? ' is-listening' : ''}`}
          role="status"
          aria-live="polite"
          data-voice-state={voiceState}
        >
          {voiceHint}
        </span>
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
