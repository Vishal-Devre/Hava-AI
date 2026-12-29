import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { useToast } from '../hooks/useToast'
import {
  attachDocumentToConversation,
  AuthRequiredError,
  deleteConversation as apiDeleteConversation,
  detachDocumentFromConversation,
  fetchConversation,
  fetchConversations,
  fetchModels,
  fetchSettings,
  GuestLimitError,
  importGuestConversation,
  saveSettings as apiSaveSettings,
  streamChat,
  streamGuestChat,
  uploadDocument,
  UploadNetworkError,
} from '../services/api'
import type {
  AISettings,
  AuthMode,
  AuthPromptReason,
  ChatMessage,
  ConversationSummary,
  DocumentSummary,
  DocumentUploadState,
  GuestHistoryMessage,
  OllamaModelInfo,
  RagSource,
  SettingsSection,
} from '../types'
import {
  DEFAULT_AI_SETTINGS,
  DEFAULT_SYSTEM_PROMPT,
  formatPreviewTitle,
  generateSessionId,
  loadJsonStorage,
  saveJsonStorage,
} from '../utils/format'
import { ActionDialog, type ActionDialogConfig } from '../components/ActionDialog'
import { AuthPromptDialog } from '../components/AuthPromptDialog'
import { ChatInput } from '../components/ChatInput'
import { PanelIcon, SettingsIcon } from '../components/Icons'
import { MessageBubble } from '../components/MessageBubble'
import { Sidebar } from '../components/Sidebar'
import { ToastRegion } from '../components/ToastRegion'
import { WelcomeScreen } from '../components/WelcomeScreen'
import './ChatPage.css'

const DocumentsDialog = lazy(() =>
  import('../components/DocumentsDialog').then((module) => ({
    default: module.DocumentsDialog,
  })),
)

const SettingsDialog = lazy(() =>
  import('../components/SettingsDialog').then((module) => ({
    default: module.SettingsDialog,
  })),
)

const MOBILE_BREAKPOINT = 820
const GUEST_PROMPT_LIMIT = 3
const GUEST_ID_KEY = 'hava-guest-id'
const GUEST_COUNT_KEY = 'hava-guest-prompts'
const GUEST_MESSAGES_KEY = 'hava-guest-messages'

function getOrCreateGuestId(): string {
  const existing = sessionStorage.getItem(GUEST_ID_KEY)
  if (existing && existing.length >= 8) return existing
  const created = `guest-${generateSessionId()}`
  sessionStorage.setItem(GUEST_ID_KEY, created)
  return created
}

function loadGuestPromptCount(): number {
  const raw = Number(sessionStorage.getItem(GUEST_COUNT_KEY) || '0')
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0
}

function saveGuestMessages(items: ChatMessage[]): void {
  const clean: GuestHistoryMessage[] = items
    .filter((item) => !item.loading && !item.error && item.content.trim())
    .slice(-12)
    .map((item) => ({ role: item.role, content: item.content }))
  try {
    sessionStorage.setItem(GUEST_MESSAGES_KEY, JSON.stringify(clean))
  } catch {
    // Ignore storage errors
  }
}

function loadGuestMessages(): GuestHistoryMessage[] {
  try {
    const raw = sessionStorage.getItem(GUEST_MESSAGES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is GuestHistoryMessage =>
        Boolean(item) &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string' &&
        item.content.trim().length > 0,
    )
  } catch {
    return []
  }
}

export function ChatPage() {
  const {
    user,
    profile,
    loading: authLoading,
    signOut,
    updateProfileName,
    deleteAccount,
  } = useAuth()
  const { appearance } = useTheme()
  const { toasts, showToast } = useToast()
  const userId = user?.id || 'guest'
  const isAuthenticated = Boolean(user)

  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [titles, setTitles] = useState<Record<string, string>>({})
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const restored = loadGuestMessages()
    return restored.map((item, idx) => ({
      id: `guest-restored-${idx}-${item.role}`,
      role: item.role,
      content: item.content,
    }))
  })
  const [documentsBySession, setDocumentsBySession] = useState<Record<string, DocumentSummary[]>>({})
  const [uploadsBySession, setUploadsBySession] = useState<Record<string, DocumentUploadState[]>>({})
  const [draft, setDraft] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [focusSignal, setFocusSignal] = useState(0)

  const [guestPromptCount, setGuestPromptCount] = useState<number>(loadGuestPromptCount)
  const [authPromptOpen, setAuthPromptOpen] = useState(false)
  const [authPromptReason, setAuthPromptReason] = useState<AuthPromptReason>('limit')
  const [authPromptMode, setAuthPromptMode] = useState<AuthMode | undefined>(undefined)

  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('hava-sidebar-collapsed') === 'true',
  )
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false)

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [documentsOpen, setDocumentsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('ai')
  const [autoScroll, setAutoScroll] = useState(
    () => localStorage.getItem('hava-auto-scroll') !== 'false',
  )
  const [enterToSend, setEnterToSend] = useState(
    () => localStorage.getItem('hava-enter-to-send') !== 'false',
  )
  const [voiceLanguage, setVoiceLanguage] = useState(
    () => localStorage.getItem('hava-voice-language') || '',
  )
  const [aiSettings, setAiSettings] = useState<AISettings>(DEFAULT_AI_SETTINGS)
  const [defaultSystemPrompt, setDefaultSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT)
  const [availableModels, setAvailableModels] = useState<OllamaModelInfo[]>([])
  const [ollamaAvailable, setOllamaAvailable] = useState(true)

  const [dialogConfig, setDialogConfig] = useState<ActionDialogConfig | null>(null)

  const chatAreaRef = useRef<HTMLElement | null>(null)
  const activeSessionRef = useRef<string | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const wasStoppedRef = useRef(false)
  const loadedUserIdRef = useRef<string | null>(null)
  const uploadControllersRef = useRef(new Map<string, AbortController>())
  const uploadInFlightRef = useRef(new Set<string>())
  const guestPromptTimerRef = useRef<number | null>(null)

  useEffect(() => {
    activeSessionRef.current = activeSessionId
  }, [activeSessionId])

  const titlesKey = `hava-conversation-titles:${userId}`
  const aiSettingsKey = `hava-ai-settings:${userId}`
  const activeChatKey = `hava-active-chat:${userId}`

  const scrollToLatest = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      if (!autoScroll || !chatAreaRef.current) return
      chatAreaRef.current.scrollTo({
        top: chatAreaRef.current.scrollHeight,
        behavior: appearance.reduceMotion ? 'auto' : behavior,
      })
    },
    [autoScroll, appearance.reduceMotion],
  )

  const getTitle = useCallback(
    (sessionId: string, fallback?: string | null) =>
      titles[sessionId] || (fallback ? formatPreviewTitle(fallback) : '') || 'New conversation',
    [titles],
  )

  const persistTitle = useCallback(
    (sessionId: string, rawTitle: string) => {
      const clean = formatPreviewTitle(rawTitle)
      if (!clean) return
      setTitles((prev) => {
        const next = { ...prev, [sessionId]: clean }
        saveJsonStorage(titlesKey, next)
        return next
      })
    },
    [titlesKey],
  )

  const openAuthPrompt = useCallback((reason: AuthPromptReason, mode?: AuthMode) => {
    setAuthPromptReason(reason)
    setAuthPromptMode(mode)
    setAuthPromptOpen(true)
  }, [])

  const refreshConversations = useCallback(async () => {
    if (!user) return null
    try {
      const list = await fetchConversations()
      setConversations(list)
      setTitles((prev) => {
        let changed = false
        const next = { ...prev }
        list.forEach((conv) => {
          if (conv.title && !next[conv.session_id]) {
            next[conv.session_id] = formatPreviewTitle(conv.title)
            changed = true
          }
        })
        if (changed) saveJsonStorage(titlesKey, next)
        return changed ? next : prev
      })
      return list
    } catch (error) {
      if (!(error instanceof AuthRequiredError)) {
        showToast(error instanceof Error ? error.message : 'Could not load conversations.', 'error')
      }
      return null
    }
  }, [user, titlesKey, showToast])

  const loadModelsList = useCallback(
    async (selectedModel?: string) => {
      if (!user) return
      try {
        const data = await fetchModels()
        const models = Array.isArray(data.models) ? data.models : []
        setAvailableModels(models)
        setOllamaAvailable(Boolean(data.ollama_available))
        const currentModel = selectedModel ?? aiSettings.model
        if (models.length > 0 && !models.some((m) => m.name === currentModel)) {
          const preferred =
            data.default_model && models.some((m) => m.name === data.default_model)
              ? data.default_model
              : models[0].name
          setAiSettings((prev) => {
            const next = { ...prev, model: preferred }
            saveJsonStorage(aiSettingsKey, next)
            return next
          })
        }
      } catch (error) {
        if (!(error instanceof AuthRequiredError)) {
          setOllamaAvailable(false)
        }
      }
    },
    [user, aiSettingsKey, aiSettings.model],
  )

  const loadUserSettings = useCallback(async (): Promise<AISettings> => {
    if (!user) return DEFAULT_AI_SETTINGS
    let resolved = DEFAULT_AI_SETTINGS
    const cached = loadJsonStorage<Partial<AISettings> | null>(aiSettingsKey, null)
    if (cached) {
      resolved = { ...DEFAULT_AI_SETTINGS, ...cached }
      setAiSettings(resolved)
    }
    try {
      const data = await fetchSettings()
      if (data.default_system_prompt) {
        setDefaultSystemPrompt(data.default_system_prompt)
      }
      if (data.has_saved_settings) {
        const next: AISettings = {
          model: data.model || DEFAULT_AI_SETTINGS.model,
          temperature: Number.isFinite(Number(data.temperature)) ? Number(data.temperature) : 0.7,
          system_prompt: data.system_prompt || '',
          response_length: data.response_length || 'balanced',
        }
        setAiSettings(next)
        saveJsonStorage(aiSettingsKey, next)
        resolved = next
      }
    } catch {
      // Keep local/default preferences if backend lookup fails
    }
    return resolved
  }, [user, aiSettingsKey])

  const startNewChat = useCallback(() => {
    const newId = generateSessionId()
    setActiveSessionId(newId)
    activeSessionRef.current = newId
    if (user) {
      sessionStorage.setItem(activeChatKey, newId)
    } else {
      sessionStorage.removeItem(GUEST_MESSAGES_KEY)
    }
    setMessages([])
    setSidebarMobileOpen(false)
    setFocusSignal((n) => n + 1)
  }, [activeChatKey, user])

  const openConversation = useCallback(
    async (sessionId: string) => {
      if (isSending || !user) return
      try {
        const detail = await fetchConversation(sessionId)
        if (!detail) {
          showToast('That conversation is no longer available.', 'error')
          await refreshConversations()
          return
        }
        setActiveSessionId(detail.session_id)
        activeSessionRef.current = detail.session_id
        sessionStorage.setItem(activeChatKey, detail.session_id)
        const mapped: ChatMessage[] = (detail.messages || []).map((msg, idx) => ({
          id: `${detail.session_id}-${idx}-${msg.role}`,
          role: msg.role,
          content: msg.content,
          created_at: msg.created_at,
          documents: msg.documents || [],
        }))
        setMessages(mapped)
        setDocumentsBySession((previous) => ({
          ...previous,
          [detail.session_id]: detail.attached_documents || [],
        }))
        const firstUser = mapped.find((m) => m.role === 'user' && m.content)
        if (firstUser && !titles[sessionId]) {
          persistTitle(sessionId, firstUser.content)
        }
        setSidebarMobileOpen(false)
        window.requestAnimationFrame(() => scrollToLatest('auto'))
      } catch (error) {
        if (!(error instanceof AuthRequiredError)) {
          showToast(error instanceof Error ? error.message : 'Could not open that conversation.', 'error')
        }
      }
    },
    [isSending, user, activeChatKey, titles, persistTitle, refreshConversations, scrollToLatest, showToast],
  )

  // Handle transition into authenticated mode (including restoring guest conversation) or back to guest mode.
  useEffect(() => {
    if (authLoading) return

    if (!user) {
      if (loadedUserIdRef.current !== null) {
        loadedUserIdRef.current = null
        setConversations([])
        setDocumentsBySession({})
        setUploadsBySession({})
        setTitles({})
        setSettingsOpen(false)
        setDocumentsOpen(false)
        setMessages([])
        setActiveSessionId(generateSessionId())
      } else if (!activeSessionRef.current) {
        setActiveSessionId(generateSessionId())
      }
      return
    }

    if (loadedUserIdRef.current === user.id) return
    loadedUserIdRef.current = user.id
    setAuthPromptOpen(false)

    const guestSaved = loadGuestMessages()
    const inMemoryGuest = guestSaved.length > 0
      ? guestSaved
      : messages
          .filter((item) => !item.loading && !item.error && item.content.trim())
          .map((item) => ({ role: item.role, content: item.content }))

    sessionStorage.removeItem(GUEST_MESSAGES_KEY)
    sessionStorage.removeItem(GUEST_COUNT_KEY)
    setGuestPromptCount(0)

    setTitles(loadJsonStorage<Record<string, string>>(titlesKey, {}))
    const storedSession = sessionStorage.getItem(activeChatKey)

    void (async () => {
      const loadedSettings = await loadUserSettings()
      await loadModelsList(loadedSettings.model)

      if (inMemoryGuest.length > 0) {
        const importSessionId = generateSessionId()
        setActiveSessionId(importSessionId)
        activeSessionRef.current = importSessionId
        sessionStorage.setItem(activeChatKey, importSessionId)
        setMessages(
          inMemoryGuest.map((item, idx) => ({
            id: `${importSessionId}-${idx}-${item.role}`,
            role: item.role,
            content: item.content,
          })),
        )
        const firstUser = inMemoryGuest.find((m) => m.role === 'user')
        if (firstUser) persistTitle(importSessionId, firstUser.content)
        try {
          await importGuestConversation(importSessionId, inMemoryGuest)
        } catch {
          // Keep restored conversation visible in UI even if import call fails
        }
        await refreshConversations()
        return
      }

      const list = await refreshConversations()
      if (!list) return
      if (storedSession && list.some((c) => c.session_id === storedSession)) {
        void openConversation(storedSession)
      } else {
        startNewChat()
      }
    })()
  }, [
    authLoading,
    user,
    titlesKey,
    activeChatKey,
    loadUserSettings,
    loadModelsList,
    refreshConversations,
    openConversation,
    startNewChat,
    persistTitle,
    messages,
  ])

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
      if (guestPromptTimerRef.current) {
        window.clearTimeout(guestPromptTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (!isSending) startNewChat()
      }
      if (event.key === 'Escape') {
        setSidebarMobileOpen(false)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isSending, startNewChat])

  const handleSaveAiSettings = async (
    next: AISettings,
    toastOnSwitch = false,
  ): Promise<{ ok: boolean; message: string }> => {
    const temp = Number(next.temperature)
    if (!Number.isFinite(temp) || temp < 0 || temp > 2) {
      const msg = 'Temperature must be between 0.0 and 2.0.'
      showToast(msg, 'error')
      return { ok: false, message: msg }
    }
    const sanitized: AISettings = {
      model: next.model,
      temperature: Math.round(temp * 10) / 10,
      response_length: next.response_length,
      system_prompt: String(next.system_prompt || '').trim().slice(0, 2000),
    }

    try {
      const saved = await apiSaveSettings(sanitized)
      const resolved: AISettings = {
        model: saved.model || sanitized.model,
        temperature: Number(saved.temperature ?? sanitized.temperature),
        system_prompt: saved.system_prompt ?? sanitized.system_prompt,
        response_length: saved.response_length || sanitized.response_length,
      }
      setAiSettings(resolved)
      saveJsonStorage(aiSettingsKey, resolved)
      if (toastOnSwitch) {
        showToast(`Switched model to ${resolved.model}.`)
      }
      return {
        ok: true,
        message: saved.persisted ? 'Preferences saved.' : 'Saved on this device.',
      }
    } catch (error) {
      if (error instanceof AuthRequiredError) {
        return { ok: false, message: error.message }
      }
      const msg = error instanceof Error ? error.message : 'Could not save preferences.'
      showToast(msg, 'error')
      return { ok: false, message: msg }
    }
  }

  const runGuestStreamTurn = async ({
    messageText,
    history,
    assistantId,
    previousContent,
    removeUserIdOnLimit,
  }: {
    messageText: string
    history: GuestHistoryMessage[]
    assistantId: string
    previousContent: string
    removeUserIdOnLimit?: string
  }) => {
    wasStoppedRef.current = false
    const controller = new AbortController()
    abortControllerRef.current = controller
    setIsSending(true)

    let accumulated = ''
    let streamError: string | null = null
    let remainingFromServer: number | undefined

    try {
      await streamGuestChat({
        message: messageText,
        guestId: getOrCreateGuestId(),
        history,
        signal: controller.signal,
        handlers: {
          onDelta: (chunk) => {
            accumulated += chunk
            const snapshot = accumulated
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, loading: false, error: false, stopped: false, content: snapshot }
                  : m,
              ),
            )
            scrollToLatest('auto')
          },
          onDone: (reply, _sid, _sources, remainingPrompts) => {
            if (reply) accumulated = reply
            if (typeof remainingPrompts === 'number') {
              remainingFromServer = remainingPrompts
            }
          },
          onError: (detail) => {
            streamError = detail
          },
        },
      })

      if (streamError) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  loading: false,
                  error: true,
                  retryAsNew: true,
                  content: streamError || 'Hava could not generate a response.',
                }
              : m,
          ),
        )
        return
      }

      const finalText = accumulated || 'I could not generate a response.'
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.id === assistantId
            ? { ...m, loading: false, error: false, retryAsNew: false, content: finalText }
            : m,
        )
        saveGuestMessages(next)
        return next
      })
      scrollToLatest('smooth')

      const nextCount =
        typeof remainingFromServer === 'number'
          ? Math.max(0, GUEST_PROMPT_LIMIT - remainingFromServer)
          : guestPromptCount + 1
      setGuestPromptCount(nextCount)
      sessionStorage.setItem(GUEST_COUNT_KEY, String(nextCount))

      if (nextCount >= GUEST_PROMPT_LIMIT) {
        guestPromptTimerRef.current = window.setTimeout(() => {
          openAuthPrompt('limit')
        }, 480)
      }
    } catch (error) {
      const err = error as Error & { name?: string }
      if (error instanceof GuestLimitError) {
        setGuestPromptCount(GUEST_PROMPT_LIMIT)
        sessionStorage.setItem(GUEST_COUNT_KEY, String(GUEST_PROMPT_LIMIT))
        setMessages((prev) =>
          prev.filter((m) => m.id !== assistantId && m.id !== removeUserIdOnLimit),
        )
        if (removeUserIdOnLimit) setDraft(messageText)
        openAuthPrompt('limit')
      } else if (err.name === 'AbortError' || wasStoppedRef.current) {
        if (accumulated.trim()) {
          setMessages((prev) => {
            const next = prev.map((m) =>
              m.id === assistantId
                ? { ...m, loading: false, stopped: true, content: accumulated }
                : m,
            )
            saveGuestMessages(next)
            return next
          })
        } else if (previousContent) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, loading: false, stopped: true, content: previousContent }
                : m,
            ),
          )
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== assistantId))
        }
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  loading: false,
                  error: true,
                  retryAsNew: true,
                  content: err.message || 'Could not connect to Hava.',
                }
              : m,
          ),
        )
      }
    } finally {
      abortControllerRef.current = null
      wasStoppedRef.current = false
      setIsSending(false)
    }
  }

  const runStreamTurn = async ({
    messageText,
    sessionId,
    documentIds = [],
    regenerate,
    assistantId,
    previousContent,
  }: {
    messageText: string
    sessionId: string
    documentIds?: string[]
    regenerate: boolean
    assistantId: string
    previousContent: string
  }) => {
    wasStoppedRef.current = false
    const controller = new AbortController()
    abortControllerRef.current = controller
    setIsSending(true)

    let accumulated = ''
    let streamError: string | null = null
    let retrievedSources: RagSource[] | undefined

    try {
      await streamChat({
        message: messageText,
        sessionId,
        documentIds,
        regenerate,
        settings: aiSettings,
        signal: controller.signal,
        handlers: {
          onSources: (sources) => {
            if (activeSessionRef.current !== sessionId) return
            retrievedSources = sources
          },
          onDelta: (chunk) => {
            if (activeSessionRef.current !== sessionId) return
            accumulated += chunk
            const snapshot = accumulated
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      loading: false,
                      error: false,
                      stopped: false,
                      content: snapshot,
                      sources: retrievedSources && retrievedSources.length > 0 ? retrievedSources : undefined,
                    }
                  : m,
              ),
            )
            scrollToLatest('auto')
          },
          onDone: (reply, _sid, doneSources) => {
            if (reply) accumulated = reply
            if (doneSources) retrievedSources = doneSources
          },
          onError: (detail) => {
            streamError = detail
          },
        },
      })

      if (activeSessionRef.current !== sessionId) return

      if (streamError) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  loading: false,
                  error: true,
                  retryAsNew: !regenerate,
                  content: streamError || 'Hava could not generate a response.',
                  sources: undefined,
                }
              : m,
          ),
        )
      } else {
        const finalText = accumulated || 'I could not generate a response.'
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  loading: false,
                  error: false,
                  retryAsNew: false,
                  content: finalText,
                  sources: retrievedSources && retrievedSources.length > 0 ? retrievedSources : undefined,
                }
              : m,
          ),
        )
        scrollToLatest('smooth')
        await refreshConversations()
      }
    } catch (error) {
      if (activeSessionRef.current !== sessionId) return
      const err = error as Error & { name?: string }
      if (err.name === 'AbortError' || wasStoppedRef.current) {
        if (accumulated.trim()) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, loading: false, stopped: true, content: accumulated }
                : m,
            ),
          )
          await refreshConversations()
        } else if (regenerate && previousContent) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, loading: false, stopped: true, content: previousContent }
                : m,
            ),
          )
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== assistantId))
        }
      } else if (!(error instanceof AuthRequiredError)) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  loading: false,
                  error: true,
                  retryAsNew: !regenerate,
                  content: err.message || 'Could not connect to Hava.',
                }
              : m,
          ),
        )
      }
    } finally {
      abortControllerRef.current = null
      wasStoppedRef.current = false
      setIsSending(false)
    }
  }

  const ensureActiveSessionId = () => {
    const currentId = activeSessionRef.current
    if (currentId) return currentId
    const newId = generateSessionId()
    setActiveSessionId(newId)
    activeSessionRef.current = newId
    if (user) {
      sessionStorage.setItem(activeChatKey, newId)
    }
    return newId
  }

  const runDocumentUpload = async (
    file: File,
    sessionId: string,
    uploadId: string,
    requestKey: string,
  ) => {
    if (uploadInFlightRef.current.has(requestKey)) return
    uploadInFlightRef.current.add(requestKey)
    const controller = new AbortController()
    uploadControllersRef.current.set(uploadId, controller)
    setUploadsBySession((previous) => ({
      ...previous,
      [sessionId]: (previous[sessionId] || []).map((upload) =>
        upload.id === uploadId
          ? { ...upload, phase: 'uploading', progress: 0, error: undefined }
          : upload,
      ),
    }))

    try {
      const document = await uploadDocument(file, {
        signal: controller.signal,
        onProgress: (progress) => {
          setUploadsBySession((previous) => ({
            ...previous,
            [sessionId]: (previous[sessionId] || []).map((upload) =>
              upload.id === uploadId && upload.phase === 'uploading'
                ? { ...upload, progress }
                : upload,
            ),
          }))
        },
        onProcessing: () => {
          setUploadsBySession((previous) => ({
            ...previous,
            [sessionId]: (previous[sessionId] || []).map((upload) =>
              upload.id === uploadId
                ? { ...upload, phase: 'processing', progress: 100 }
                : upload,
            ),
          }))
        },
      })
      if (document.processing_status !== 'completed') {
        throw new Error('The server did not confirm that document processing is complete.')
      }

      setUploadsBySession((previous) => ({
        ...previous,
        [sessionId]: (previous[sessionId] || []).map((upload) =>
          upload.id === uploadId
            ? { ...upload, phase: 'linking', uploadedDocument: document }
            : upload,
        ),
      }))
      const attachedDocument = await attachDocumentToConversation(sessionId, document.id)
      setDocumentsBySession((previous) => {
        const current = previous[sessionId] || []
        return {
          ...previous,
          [sessionId]: current.some((item) => item.id === attachedDocument.id)
            ? current
            : [...current, attachedDocument],
        }
      })
      setUploadsBySession((previous) => ({
        ...previous,
        [sessionId]: (previous[sessionId] || []).filter((upload) => upload.id !== uploadId),
      }))
      showToast(
        `${attachedDocument.filename} is ready. You can now ask questions about it.`,
        'success',
      )
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        setUploadsBySession((previous) => ({
          ...previous,
          [sessionId]: (previous[sessionId] || []).filter((upload) => upload.id !== uploadId),
        }))
      } else {
        const message = getUploadErrorMessage(error)
        setUploadsBySession((previous) => ({
          ...previous,
          [sessionId]: (previous[sessionId] || []).map((upload) =>
            upload.id === uploadId ? { ...upload, phase: 'failed', error: message } : upload,
          ),
        }))
      }
    } finally {
      uploadControllersRef.current.delete(uploadId)
      uploadInFlightRef.current.delete(requestKey)
    }
  }

  const handleSelectFiles = (files: File[]) => {
    if (!files.length) return
    if (!user) {
      openAuthPrompt('documents')
      return
    }
    const sessionId = ensureActiveSessionId()
    for (const file of files) {
      if (!file.name.toLowerCase().endsWith('.pdf') || file.type !== 'application/pdf') {
        showToast(`${file.name}: only PDF files are supported.`, 'error')
        continue
      }
      if (file.size === 0) {
        showToast(`${file.name}: this file is empty.`, 'error')
        continue
      }
      if (file.size > 10 * 1024 * 1024) {
        showToast(`${file.name}: PDF exceeds the 10 MB upload limit.`, 'error')
        continue
      }
      const requestKey = `${sessionId}:${file.name}:${file.size}:${file.lastModified}`
      if (uploadInFlightRef.current.has(requestKey)) continue
      const attached = documentsBySession[sessionId] || []
      if (attached.some((document) => document.filename === file.name && document.file_size === file.size)) {
        showToast(`${file.name} is already attached to this conversation.`, 'info')
        continue
      }
      const uploadId = crypto.randomUUID()
      setUploadsBySession((previous) => ({
        ...previous,
        [sessionId]: [
          ...(previous[sessionId] || []),
          { id: uploadId, file, phase: 'uploading', progress: 0 },
        ],
      }))
      void runDocumentUpload(file, sessionId, uploadId, requestKey)
    }
  }

  const handleRemoveUpload = (uploadId: string) => {
    const sessionId = activeSessionId
    if (!sessionId) return
    uploadControllersRef.current.get(uploadId)?.abort()
    setUploadsBySession((previous) => ({
      ...previous,
      [sessionId]: (previous[sessionId] || []).filter((upload) => upload.id !== uploadId),
    }))
  }

  const handleRetryUpload = (uploadId: string) => {
    if (!activeSessionId) return
    const upload = (uploadsBySession[activeSessionId] || []).find((item) => item.id === uploadId)
    if (!upload) return
    const requestKey = `${activeSessionId}:${upload.file.name}:${upload.file.size}:${upload.file.lastModified}`
    void runDocumentUpload(upload.file, activeSessionId, uploadId, requestKey)
  }

  const handleRemoveDocument = async (document: DocumentSummary) => {
    if (!activeSessionId) return
    try {
      await detachDocumentFromConversation(activeSessionId, document.id)
      setDocumentsBySession((previous) => ({
        ...previous,
        [activeSessionId]: (previous[activeSessionId] || []).filter(
          (item) => item.id !== document.id,
        ),
      }))
    } catch (error) {
      if (!(error instanceof AuthRequiredError)) {
        showToast(error instanceof Error ? error.message : 'Could not remove this attachment.', 'error')
      }
    }
  }

  const handleStoredDocumentDeleted = (document: DocumentSummary) => {
    setDocumentsBySession((previous) =>
      Object.fromEntries(
        Object.entries(previous).map(([sessionId, documents]) => [
          sessionId,
          documents.filter((item) => item.id !== document.id),
        ]),
      ),
    )
    setMessages((previous) =>
      previous.map((message) => ({
        ...message,
        documents: (message.documents || []).filter((item) => item.id !== document.id),
      })),
    )
  }

  const handleAttachExistingDocument = async (document: DocumentSummary) => {
    const sessionId = ensureActiveSessionId()
    const attachedDocument = await attachDocumentToConversation(sessionId, document.id)
    setDocumentsBySession((previous) => {
      const current = previous[sessionId] || []
      return {
        ...previous,
        [sessionId]: current.some((item) => item.id === attachedDocument.id)
          ? current
          : [...current, attachedDocument],
      }
    })
  }

  const handleSend = (message?: string) => {
    const trimmed = (message ?? draft).trim()
    const sessionUploads = activeSessionId ? uploadsBySession[activeSessionId] || [] : []
    if (!trimmed || isSending || sessionUploads.some((upload) => upload.phase !== 'failed')) return

    if (!user) {
      if (guestPromptCount >= GUEST_PROMPT_LIMIT) {
        openAuthPrompt('limit')
        return
      }
      const historyForGuest: GuestHistoryMessage[] = messages
        .filter((item) => !item.loading && !item.error && item.content.trim())
        .slice(-10)
        .map((item) => ({ role: item.role, content: item.content }))

      const userIdMsg = `${Date.now()}-user`
      const userMsg: ChatMessage = {
        id: userIdMsg,
        role: 'user',
        content: trimmed,
      }
      const assistantId = `${Date.now()}-assistant`
      const assistantPlaceholder: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        loading: true,
      }

      setMessages((prev) => [...prev, userMsg, assistantPlaceholder])
      setDraft('')
      window.requestAnimationFrame(() => scrollToLatest('smooth'))

      void runGuestStreamTurn({
        messageText: trimmed,
        history: historyForGuest,
        assistantId,
        previousContent: '',
        removeUserIdOnLimit: userIdMsg,
      })
      return
    }

    let sessionId = activeSessionId
    if (!sessionId) {
      sessionId = generateSessionId()
      setActiveSessionId(sessionId)
      activeSessionRef.current = sessionId
      sessionStorage.setItem(activeChatKey, sessionId)
    }

    if (!titles[sessionId]) {
      persistTitle(sessionId, trimmed)
    }

    const userMsg: ChatMessage = {
      id: `${Date.now()}-user`,
      role: 'user',
      content: trimmed,
      documents: documentsBySession[sessionId] || [],
    }
    const assistantId = `${Date.now()}-assistant`
    const assistantPlaceholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      loading: true,
    }

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder])
    setDraft('')
    window.requestAnimationFrame(() => scrollToLatest('smooth'))

    void runStreamTurn({
      messageText: trimmed,
      sessionId,
      documentIds: (documentsBySession[sessionId] || []).map((document) => document.id),
      regenerate: false,
      assistantId,
      previousContent: '',
    })
  }

  const handleStop = () => {
    if (!isSending || !abortControllerRef.current) return
    wasStoppedRef.current = true
    abortControllerRef.current.abort()
  }

  const handleRegenerate = () => {
    if (isSending || !activeSessionId) return
    const lastAssistantIdx = [...messages].reverse().findIndex((m) => m.role === 'assistant')
    if (lastAssistantIdx < 0) return
    const targetIdx = messages.length - 1 - lastAssistantIdx
    const targetMsg = messages[targetIdx]
    const lastUser = [...messages].slice(0, targetIdx).reverse().find((m) => m.role === 'user')
    if (!lastUser?.content.trim()) return

    if (!user) {
      if (guestPromptCount >= GUEST_PROMPT_LIMIT) {
        openAuthPrompt('limit')
        return
      }
      const priorHistory: GuestHistoryMessage[] = messages
        .slice(0, targetIdx - 1)
        .filter((item) => !item.loading && !item.error && item.content.trim())
        .slice(-10)
        .map((item) => ({ role: item.role, content: item.content }))
      const previousContent = targetMsg.error ? '' : targetMsg.content

      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetMsg.id
            ? { ...m, loading: true, error: false, stopped: false, content: '', sources: undefined }
            : m,
        ),
      )

      void runGuestStreamTurn({
        messageText: lastUser.content,
        history: priorHistory,
        assistantId: targetMsg.id,
        previousContent,
      })
      return
    }

    const previousContent = targetMsg.error ? '' : targetMsg.content
    const retryAsNew = Boolean(targetMsg.retryAsNew)
    const documentIds = (documentsBySession[activeSessionId] || []).map((document) => document.id)

    setMessages((prev) =>
      prev.map((m) =>
        m.id === targetMsg.id
          ? { ...m, loading: true, error: false, stopped: false, content: '', sources: undefined }
          : m,
      ),
    )

    void runStreamTurn({
      messageText: lastUser.content,
      sessionId: activeSessionId,
      documentIds,
      regenerate: !retryAsNew,
      assistantId: targetMsg.id,
      previousContent,
    })
  }

  const handleRenameConversation = (sessionId: string) => {
    setDialogConfig({
      title: 'Rename conversation',
      confirmLabel: 'Save',
      showInput: true,
      inputValue: getTitle(sessionId),
      onConfirm: (nextTitle) => {
        if (!formatPreviewTitle(nextTitle)) return false
        persistTitle(sessionId, nextTitle)
        return true
      },
    })
  }

  const handleDeleteConversation = (sessionId: string) => {
    setDialogConfig({
      title: 'Delete conversation',
      description: `Delete "${getTitle(sessionId)}"? This conversation and its messages will be permanently removed.`,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        try {
          await apiDeleteConversation(sessionId)
          setTitles((prev) => {
            const next = { ...prev }
            delete next[sessionId]
            saveJsonStorage(titlesKey, next)
            return next
          })
          if (activeSessionRef.current === sessionId) {
            startNewChat()
          }
          await refreshConversations()
          showToast('Conversation deleted.')
        } catch (error) {
          if (!(error instanceof AuthRequiredError)) {
            showToast(error instanceof Error ? error.message : 'Could not delete that conversation.', 'error')
          }
        }
        return true
      },
    })
  }

  const handleOpenSidebar = () => {
    if (window.innerWidth > MOBILE_BREAKPOINT) {
      setSidebarCollapsed(false)
      localStorage.setItem('hava-sidebar-collapsed', 'false')
    } else {
      setSidebarMobileOpen(true)
    }
  }

  const handleCollapseDesktop = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      localStorage.setItem('hava-sidebar-collapsed', String(next))
      return next
    })
  }

  const handleAutoScrollChange = (enabled: boolean) => {
    setAutoScroll(enabled)
    localStorage.setItem('hava-auto-scroll', String(enabled))
  }

  const handleEnterToSendChange = (enabled: boolean) => {
    setEnterToSend(enabled)
    localStorage.setItem('hava-enter-to-send', String(enabled))
  }

  const handleVoiceLanguageChange = (language: string) => {
    setVoiceLanguage(language)
    localStorage.setItem('hava-voice-language', language)
  }

  const handleClearAllChats = async () => {
    const savedConversations = await fetchConversations()
    await Promise.all(savedConversations.map((conversation) => apiDeleteConversation(conversation.session_id)))
    abortControllerRef.current?.abort()
    setConversations([])
    setTitles({})
    saveJsonStorage(titlesKey, {})
    setMessages([])
    setActiveSessionId(null)
    activeSessionRef.current = null
    setDocumentsBySession({})
    setUploadsBySession({})
    sessionStorage.removeItem(activeChatKey)
  }

  const handleDeleteAccount = async () => {
    await deleteAccount()
    localStorage.removeItem(titlesKey)
    localStorage.removeItem(aiSettingsKey)
    sessionStorage.removeItem(activeChatKey)
  }

  const handleLogout = async () => {
    abortControllerRef.current?.abort()
    sessionStorage.removeItem(activeChatKey)
    sessionStorage.removeItem(GUEST_MESSAGES_KEY)
    sessionStorage.removeItem(GUEST_COUNT_KEY)
    try {
      await signOut()
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not log out.', 'error')
    }
  }

  if (authLoading) {
    return (
      <div className="page-loader" aria-label="Loading Hava">
        <span className="brand-mark brand-mark--large" aria-hidden="true">
          H
        </span>
      </div>
    )
  }

  const headerModelOptions = availableModels.map((m) => m.name)
  if (aiSettings.model && !headerModelOptions.includes(aiSettings.model)) {
    headerModelOptions.unshift(aiSettings.model)
  }
  if (headerModelOptions.length === 0) {
    headerModelOptions.push(DEFAULT_AI_SETTINGS.model)
  }

  const userInitial = (profile?.name || 'Y').slice(0, 1).toUpperCase()
  const activeTitle = isAuthenticated
    ? activeSessionId
      ? getTitle(activeSessionId)
      : 'New conversation'
    : messages.length > 0
      ? formatPreviewTitle(messages.find((m) => m.role === 'user')?.content || 'Hava')
      : 'Hava'
  const activeDocuments = activeSessionId ? documentsBySession[activeSessionId] || [] : []
  const activeUploads = activeSessionId ? uploadsBySession[activeSessionId] || [] : []

  return (
    <div className={`app-shell${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}>
      <Sidebar
        conversations={conversations}
        activeSessionId={activeSessionId}
        searchQuery={searchQuery}
        isAuthenticated={isAuthenticated}
        isSending={isSending}
        isOpenMobile={sidebarMobileOpen}
        isCollapsedDesktop={sidebarCollapsed}
        profile={profile}
        getTitle={getTitle}
        onSearchChange={setSearchQuery}
        onNewChat={() => {
          if (!isSending) startNewChat()
        }}
        onRefresh={() => void refreshConversations()}
        onSelectConversation={(sid) => void openConversation(sid)}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onCollapseDesktop={handleCollapseDesktop}
        onCloseMobile={() => setSidebarMobileOpen(false)}
        onOpenSettings={(section) => {
          setSettingsSection(section)
          setSettingsOpen(true)
        }}
        onOpenAuth={(mode) => openAuthPrompt('manual', mode)}
        onLogout={() => void handleLogout()}
      />

      <main className="workspace">
        <header className="workspace__header">
          <button
            className="icon-button workspace__menu"
            type="button"
            aria-label="Open sidebar"
            aria-expanded={window.innerWidth > MOBILE_BREAKPOINT ? !sidebarCollapsed : sidebarMobileOpen}
            title="Open sidebar"
            onClick={handleOpenSidebar}
          >
            <PanelIcon />
          </button>
          <div className="conversation-context">
            <h1>{activeTitle}</h1>
          </div>
          <div className="workspace__actions">
            {isAuthenticated ? (
              <>
                <label className="sr-only" htmlFor="headerModelSelect">
                  Active model
                </label>
                <select
                  className="model-select"
                  id="headerModelSelect"
                  title="Switch Groq model"
                  disabled={isSending}
                  value={aiSettings.model}
                  onChange={(e) =>
                    void handleSaveAiSettings({ ...aiSettings, model: e.target.value }, true)
                  }
                >
                  {headerModelOptions.map((name) => {
                    const info = availableModels.find((m) => m.name === name)
                    return (
                      <option key={name} value={name}>
                        {info?.parameter_size ? `${name} (${info.parameter_size})` : name}
                      </option>
                    )
                  })}
                </select>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Open settings"
                  title="Settings"
                  onClick={() => {
                    setSettingsSection('ai')
                    setSettingsOpen(true)
                  }}
                >
                  <SettingsIcon />
                </button>
              </>
            ) : (
              <>
                <button
                  className="button button--secondary header-auth-btn"
                  type="button"
                  onClick={() => openAuthPrompt('manual', 'login')}
                >
                  Log in
                </button>
                <button
                  className="button button--primary header-auth-btn"
                  type="button"
                  onClick={() => openAuthPrompt('manual', 'signup')}
                >
                  Sign up
                </button>
              </>
            )}
          </div>
        </header>

        <section className="chat-area" ref={chatAreaRef} aria-live="polite">
          {messages.length === 0 ? (
            <WelcomeScreen
              onSelectPrompt={(prompt) => {
                setDraft(prompt)
                setFocusSignal((n) => n + 1)
              }}
            />
          ) : (
            <div className="message-list" aria-label="Chat messages">
              {messages.map((message, index) => {
                const isLastAssistant =
                  message.role === 'assistant' &&
                  messages.slice(index + 1).every((m) => m.role !== 'assistant')
                const hasUserBefore = messages.slice(0, index).some((m) => m.role === 'user')
                return (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    userInitial={userInitial}
                    canRegenerate={isLastAssistant && hasUserBefore}
                    isSending={isSending}
                    onRegenerate={handleRegenerate}
                    onCopyError={(msg) => showToast(msg, 'error')}
                  />
                )
              })}
            </div>
          )}
        </section>

        <ChatInput
          value={draft}
          isSending={isSending}
          isAuthenticated={isAuthenticated}
          documents={activeDocuments}
          uploads={activeUploads}
          onSelectFiles={handleSelectFiles}
          onRemoveDocument={(document) => void handleRemoveDocument(document)}
          onRemoveUpload={handleRemoveUpload}
          onRetryUpload={handleRetryUpload}
          onChange={setDraft}
          onSend={handleSend}
          onStop={handleStop}
          onManageDocuments={() => setDocumentsOpen(true)}
          onRequireAuthForDocs={() => openAuthPrompt('documents')}
          focusSignal={focusSignal}
          enterToSend={enterToSend}
          voiceLanguage={voiceLanguage}
        />
      </main>

      <Suspense fallback={null}>
        {isAuthenticated && settingsOpen && (
          <SettingsDialog
            open={settingsOpen}
            section={settingsSection}
            profile={profile}
            autoScroll={autoScroll}
            aiSettings={aiSettings}
            availableModels={availableModels}
            ollamaAvailable={ollamaAvailable}
            defaultSystemPrompt={defaultSystemPrompt}
            enterToSend={enterToSend}
            voiceLanguage={voiceLanguage}
            onSectionChange={setSettingsSection}
            onClose={() => setSettingsOpen(false)}
            onAutoScrollChange={handleAutoScrollChange}
            onEnterToSendChange={handleEnterToSendChange}
            onVoiceLanguageChange={handleVoiceLanguageChange}
            onUpdateProfileName={updateProfileName}
            onSignOut={handleLogout}
            onDeleteAccount={handleDeleteAccount}
            onClearAllChats={handleClearAllChats}
            onDocumentDeleted={handleStoredDocumentDeleted}
            onRequestConfirmation={setDialogConfig}
            onNotifyError={(message) => showToast(message, 'error')}
            onRefreshModels={() => void loadModelsList()}
            onSaveAiSettings={(next) => handleSaveAiSettings(next, false)}
          />
        )}

        {isAuthenticated && documentsOpen && (
          <DocumentsDialog
            open={documentsOpen}
            attachedDocumentIds={activeDocuments.map((document) => document.id)}
            onClose={() => setDocumentsOpen(false)}
            onError={(message) => showToast(message, 'error')}
            onAttachDocument={handleAttachExistingDocument}
            onDocumentDeleted={handleStoredDocumentDeleted}
            onSelectUpload={(file) => handleSelectFiles([file])}
          />
        )}
      </Suspense>

      <AuthPromptDialog
        open={authPromptOpen}
        reason={authPromptReason}
        initialMode={authPromptMode}
        onClose={() => setAuthPromptOpen(false)}
        onBeforeOAuth={() => saveGuestMessages(messages)}
      />

      <ActionDialog config={dialogConfig} onClose={() => setDialogConfig(null)} />
      <ToastRegion toasts={toasts} />
    </div>
  )
}

function getUploadErrorMessage(error: unknown): string {
  if (error instanceof AuthRequiredError) return error.message
  if (error instanceof UploadNetworkError) return error.message

  const message = error instanceof Error ? error.message : ''
  if (!message || /traceback|stack trace|exception at/i.test(message)) {
    return 'Could not process this PDF. Please retry.'
  }
  if (/gemini|embedding|google genai/i.test(message)) {
    return 'Document processing is temporarily unavailable. Please retry in a moment.'
  }
  if (/storage|database|supabase/i.test(message)) {
    return 'Could not save this document. Please check your connection and retry.'
  }
  return message.length <= 240 ? message : 'Could not process this PDF. Please retry.'
}
