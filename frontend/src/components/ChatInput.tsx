import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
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
const WAVEFORM_BAR_COUNT = 18

function createSilentWaveform(): number[] {
  return Array.from({ length: WAVEFORM_BAR_COUNT }, () => 0)
}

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

function microphoneErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return speechErrorMessage('not-allowed')
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return speechErrorMessage('audio-capture')
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The microphone is busy or unavailable. Close other apps using it and try again.'
  }
  return 'Could not start voice input. Check your microphone and try again.'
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
  onSend: (message?: string) => void
  onStop: () => void
  onManageDocuments: () => void
  onRequireAuthForDocs: () => void
  focusSignal: number
  enterToSend: boolean
  voiceLanguage: string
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
  enterToSend,
  voiceLanguage,
}: ChatInputProps) {
  const onSendRef = useRef(onSend)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const attachMenuWrapRef = useRef<HTMLDivElement | null>(null)
  const attachButtonRef = useRef<HTMLButtonElement | null>(null)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const microphoneStreamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const animationFrameRef = useRef<number | null>(null)
  const voiceSessionRef = useRef(0)
  const voiceBaseRef = useRef('')
  const transcriptRef = useRef('')
  const voiceErrorRef = useRef('')
  const stopRequestedRef = useRef(false)
  const voiceSendRequestedRef = useRef(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [voiceState, setVoiceState] = useState<VoiceState>('idle')
  const [voiceError, setVoiceError] = useState('')
  const [voicePanelVisible, setVoicePanelVisible] = useState(false)
  const [voiceSendPending, setVoiceSendPending] = useState(false)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [waveform, setWaveform] = useState<number[]>(createSilentWaveform)
  const [voiceLevel, setVoiceLevel] = useState(0)
  const speechSupported = Boolean(getSpeechRecognitionConstructor())
  const microphoneSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof window !== 'undefined' &&
    typeof window.AudioContext === 'function'
  const voiceSupported = speechSupported && microphoneSupported
  const unsupportedVoiceMessage = !speechSupported
    ? 'Voice input is unavailable in this browser or connection.'
    : 'Live voice input needs a browser with microphone and audio-analysis support.'

  const uploadsBusy = uploads.some((upload) => upload.phase !== 'failed')
  const voiceBusy =
    voiceState === 'starting' || voiceState === 'listening' || voiceState === 'stopping'
  const canSend = Boolean(value.trim()) && !uploadsBusy && !isSending && !voiceBusy

  useEffect(() => {
    onSendRef.current = onSend
  }, [onSend])

  const cleanupVoiceAudio = useCallback(() => {
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current)
      animationFrameRef.current = null
    }
    analyserRef.current = null
    microphoneStreamRef.current?.getTracks().forEach((track) => track.stop())
    microphoneStreamRef.current = null
    const audioContext = audioContextRef.current
    audioContextRef.current = null
    if (audioContext && audioContext.state !== 'closed') {
      void audioContext.close()
    }
  }, [])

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
    if (voicePanelVisible) {
      handleVoiceSend()
      return
    }
    submitIfReady()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (enterToSend && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (isSending) return
      submitIfReady()
    }
  }

  const stopVoiceInput = useCallback(() => {
    const recognition = recognitionRef.current
    if (!recognition) {
      voiceSessionRef.current += 1
      cleanupVoiceAudio()
      setVoicePanelVisible(false)
      setVoiceState('idle')
      setWaveform(createSilentWaveform())
      setVoiceLevel(0)
      setLiveTranscript('')
      onChange(appendTranscript(voiceBaseRef.current, transcriptRef.current))
      textareaRef.current?.focus()
      return
    }
    stopRequestedRef.current = true
    setVoiceState('stopping')
    recognition.stop()
  }, [cleanupVoiceAudio, onChange])

  const cancelVoiceInput = useCallback(() => {
    voiceSessionRef.current += 1
    voiceSendRequestedRef.current = false
    setVoiceSendPending(false)
    const recognition = recognitionRef.current
    recognitionRef.current = null
    if (recognition) {
      recognition.onstart = null
      recognition.onresult = null
      recognition.onerror = null
      recognition.onend = null
      recognition.abort()
    }
    cleanupVoiceAudio()
    setVoicePanelVisible(false)
    voiceErrorRef.current = ''
    stopRequestedRef.current = false
    transcriptRef.current = ''
    setVoiceError('')
    setLiveTranscript('')
    setWaveform(createSilentWaveform())
    setVoiceLevel(0)
    setVoiceState('idle')
    onChange(voiceBaseRef.current)
    textareaRef.current?.focus()
  }, [cleanupVoiceAudio, onChange])

  const handleVoiceSend = useCallback(() => {
    if (voiceSendRequestedRef.current || isSending) return
    const currentText = appendTranscript(voiceBaseRef.current, transcriptRef.current).trim()
    if (!currentText) return
    voiceSendRequestedRef.current = true
    setVoiceSendPending(true)
    const recognition = recognitionRef.current
    if (!recognition) {
      voiceSendRequestedRef.current = false
      setVoiceSendPending(false)
      return
    }
    stopRequestedRef.current = true
    setVoiceState('stopping')
    recognition.stop()
  }, [isSending])

  useEffect(() => {
    if (!voiceBusy) return
    const handleVoiceEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        cancelVoiceInput()
      } else if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        handleVoiceSend()
      }
    }
    document.addEventListener('keydown', handleVoiceEscape)
    return () => document.removeEventListener('keydown', handleVoiceEscape)
  }, [voiceBusy, cancelVoiceInput, handleVoiceSend])

  useEffect(() => {
    return () => {
      voiceSessionRef.current += 1
      const recognition = recognitionRef.current
      recognitionRef.current = null
      if (recognition) {
        recognition.onstart = null
        recognition.onresult = null
        recognition.onerror = null
        recognition.onend = null
        recognition.abort()
      }
      cleanupVoiceAudio()
    }
  }, [cleanupVoiceAudio])

  const handleVoiceInput = async () => {
    if (voiceBusy) {
      stopVoiceInput()
      return
    }
    if (!voiceSupported) return

    const Recognition = getSpeechRecognitionConstructor()
    if (!Recognition) return

    const sessionId = voiceSessionRef.current + 1
    voiceSessionRef.current = sessionId
    voiceBaseRef.current = value
    transcriptRef.current = ''
    voiceErrorRef.current = ''
    stopRequestedRef.current = false
    voiceSendRequestedRef.current = false
    setVoiceSendPending(false)
    setVoiceError('')
    setLiveTranscript('')
    setWaveform(createSilentWaveform())
    setVoiceLevel(0)
    setVoicePanelVisible(true)
    setVoiceState('starting')

    let recognition: SpeechRecognitionLike | null = null
    let recognitionStarted = false
    try {
      const activeRecognition = new Recognition()
      recognition = activeRecognition
      activeRecognition.continuous = true
      activeRecognition.interimResults = true
      activeRecognition.lang = voiceLanguage || navigator.language || 'en-US'
      activeRecognition.maxAlternatives = 1
      recognitionRef.current = activeRecognition

      activeRecognition.onstart = () => {
        if (sessionId === voiceSessionRef.current && !stopRequestedRef.current) {
          setVoiceState('listening')
        }
      }
      activeRecognition.onresult = (event) => {
        if (sessionId !== voiceSessionRef.current) return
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
        setLiveTranscript(transcriptRef.current)
        onChange(appendTranscript(voiceBaseRef.current, transcriptRef.current))
      }
      activeRecognition.onerror = (event) => {
        if (sessionId !== voiceSessionRef.current || event.error === 'aborted') return
        const message = speechErrorMessage(event.error)
        voiceSessionRef.current += 1
        recognitionRef.current = null
        activeRecognition.onstart = null
        activeRecognition.onresult = null
        activeRecognition.onerror = null
        activeRecognition.onend = null
        onChange(appendTranscript(voiceBaseRef.current, transcriptRef.current))
        stopRequestedRef.current = false
        voiceErrorRef.current = message
        setVoiceError(message)
        cleanupVoiceAudio()
        setVoicePanelVisible(false)
        voiceSendRequestedRef.current = false
        setVoiceSendPending(false)
        setWaveform(createSilentWaveform())
        setVoiceLevel(0)
        setVoiceState('error')
        textareaRef.current?.focus()
      }
      activeRecognition.onend = () => {
        if (sessionId !== voiceSessionRef.current) return
        voiceSessionRef.current += 1
        const finalText = appendTranscript(voiceBaseRef.current, transcriptRef.current)
        const shouldSend = voiceSendRequestedRef.current
        onChange(finalText)
        recognitionRef.current = null
        stopRequestedRef.current = false
        cleanupVoiceAudio()
        setVoicePanelVisible(false)
        setWaveform(createSilentWaveform())
        setVoiceLevel(0)
        setVoiceState(voiceErrorRef.current ? 'error' : 'idle')
        if (shouldSend && finalText.trim()) {
          onSendRef.current(finalText)
        } else {
          textareaRef.current?.focus()
        }
      }

      activeRecognition.start()
      recognitionStarted = true

      const audioContext = new AudioContext()
      audioContextRef.current = audioContext
      const resumeAudio = audioContext.resume()
      const streamPromise = navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
        if (sessionId !== voiceSessionRef.current) {
          stream.getTracks().forEach((track) => track.stop())
          return null
        }
        microphoneStreamRef.current = stream
        return stream
      })
      const [stream] = await Promise.all([streamPromise, resumeAudio])
      if (!stream || sessionId !== voiceSessionRef.current) {
        stream?.getTracks().forEach((track) => track.stop())
        return
      }

      const analyser = audioContext.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.78
      audioContext.createMediaStreamSource(stream).connect(analyser)
      analyserRef.current = analyser

      const frequencyData = new Uint8Array(analyser.frequencyBinCount)
      const timeData = new Uint8Array(analyser.fftSize)
      let lastFrameTime = 0
      const animateAudio = (time: number) => {
        if (sessionId !== voiceSessionRef.current || analyserRef.current !== analyser) return
        if (time - lastFrameTime >= 40) {
          analyser.getByteFrequencyData(frequencyData)
          analyser.getByteTimeDomainData(timeData)
          let sumSquares = 0
          for (const sample of timeData) {
            const amplitude = (sample - 128) / 128
            sumSquares += amplitude * amplitude
          }
          const rms = Math.sqrt(sumSquares / timeData.length)
          const levels = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, index) => {
            const start = Math.floor((index * frequencyData.length) / WAVEFORM_BAR_COUNT)
            const end = Math.max(
              start + 1,
              Math.floor(((index + 1) * frequencyData.length) / WAVEFORM_BAR_COUNT),
            )
            let total = 0
            for (let bin = start; bin < end; bin += 1) total += frequencyData[bin]
            const average = total / (end - start)
            return Math.max(0.06, Math.min(1, (average / 255) * 2.2))
          })
          setWaveform(levels)
          setVoiceLevel(Math.min(1, rms * 5))
          lastFrameTime = time
        }
        animationFrameRef.current = requestAnimationFrame(animateAudio)
      }
      animationFrameRef.current = requestAnimationFrame(animateAudio)
    } catch (error) {
      if (sessionId !== voiceSessionRef.current) return
      voiceSessionRef.current += 1
      if (recognition) {
        recognitionRef.current = null
        recognition.onstart = null
        recognition.onresult = null
        recognition.onerror = null
        recognition.onend = null
        if (recognitionStarted) recognition.abort()
      }
      cleanupVoiceAudio()
      setVoicePanelVisible(false)
      voiceSendRequestedRef.current = false
      setVoiceSendPending(false)
      setWaveform(createSilentWaveform())
      setVoiceLevel(0)
      const message = microphoneErrorMessage(error)
      voiceErrorRef.current = message
      setVoiceError(message)
      setVoiceState('error')
    }
  }

  const voiceButtonLabel = !voiceSupported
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
          : !voiceSupported
            ? unsupportedVoiceMessage
            : 'Hava can make mistakes. Check important information.'
  const voiceHasText = Boolean(value.trim())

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

      <form
        className={`composer-dock${voicePanelVisible ? ' is-voice-visible' : ''}`}
        onSubmit={handleSubmit}
      >
        <div
          className={`composer-controls${voicePanelVisible ? ' is-hidden' : ''}`}
          aria-hidden={voicePanelVisible}
        >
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
            className={`composer-box${voiceBusy ? ' is-voice-active' : ''}`}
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

          <div className={`composer-mic-wrap${voiceBusy ? ' is-listening' : ''}`}>
            <button
              className={`composer-tool composer-mic${voiceState === 'listening' || voiceState === 'starting' ? ' is-listening' : ''}${voiceState === 'error' ? ' is-error' : ''}`}
              type="button"
              aria-label={voiceButtonLabel}
              aria-pressed={voiceState === 'listening' || voiceState === 'starting'}
              disabled={!voiceSupported || isSending || voiceState === 'stopping'}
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
        </div>

        <div
          className={`voice-panel-stage${voicePanelVisible ? ' is-visible' : ''}`}
          aria-hidden={!voicePanelVisible}
        >
          <section className="voice-panel" aria-label="Voice input">
            <div className="voice-panel__main">
              <div className="voice-panel__visual" aria-hidden="true">
                <span
                  className="voice-orb"
                  style={{
                    transform: `scale(${1 + voiceLevel * 0.18})`,
                    boxShadow: `0 0 ${24 + voiceLevel * 48}px rgba(130, 205, 231, ${0.38 + voiceLevel * 0.3}), 0 0 ${38 + voiceLevel * 54}px rgba(63, 205, 190, ${0.2 + voiceLevel * 0.3})`,
                  }}
                />
                <span className="voice-wave">
                  {waveform.map((level, index) => (
                    <span
                      className="voice-wave__bar"
                      key={`voice-wave-${index}`}
                      style={{ height: `${Math.round(8 + level * 34)}px` }}
                    />
                  ))}
                </span>
              </div>
              <div className="voice-panel__copy">
                <strong className="voice-panel__status" role="status" aria-live="polite">
                  {voiceError ||
                    (voiceState === 'starting' ? 'Connecting to microphone…' : 'Listening…')}
                </strong>
                <p className="voice-panel__transcript" aria-live="polite">
                  {liveTranscript || 'Your words will appear here as you speak.'}
                </p>
              </div>
            </div>
          </section>
          <VoiceStopButton
            disabled={voiceState === 'stopping'}
            onClick={stopVoiceInput}
          />
          <button
            className="composer-action composer-action--send voice-panel__send"
            type="button"
            aria-label="Stop listening and send message"
            title="Stop listening and send"
            disabled={!voiceHasText || isSending || voiceSendPending}
            onClick={handleVoiceSend}
          >
            <ArrowUpIcon />
          </button>
        </div>
      </form>

      <p
        className={`composer-hint${voicePanelVisible ? ' is-hidden' : ''}`}
        aria-hidden={voicePanelVisible}
      >
        <span
          className={`composer-hint__status${voiceError ? ' is-error' : ''}${voiceState === 'listening' ? ' is-listening' : ''}`}
          role="status"
          aria-live="polite"
          data-voice-state={voiceState}
        >
          {voiceHint}
        </span>
        <span className="composer-hint__keys">
          {enterToSend ? (
            <><kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line</>
          ) : (
            <><kbd>Enter</kbd> or <kbd>Shift</kbd>+<kbd>Enter</kbd> for a new line</>
          )}
        </span>
      </p>
    </div>
  )
}

function VoiceStopButton({
  disabled,
  onClick,
}: {
  disabled: boolean
  onClick: () => void
}) {
  return (
    <div className="composer-mic-wrap is-listening voice-panel__mic">
      <button
        className="composer-tool composer-mic is-listening"
        type="button"
        aria-label="Stop listening and return to the text input"
        title="Stop listening"
        disabled={disabled}
        onClick={onClick}
      >
        <StopIcon />
      </button>
    </div>
  )
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
