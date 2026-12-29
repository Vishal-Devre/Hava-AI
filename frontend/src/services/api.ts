import { assertApiBaseUrl } from '../config/env'
import type {
  AISettings,
  AISettingsResponse,
  ConversationDetail,
  ConversationSummary,
  DocumentSearchRequest,
  DocumentSearchResponse,
  DocumentSummary,
  GuestHistoryMessage,
  MemorySummary,
  ModelsResponse,
  RagSource,
  StreamEventHandlers,
} from '../types'

export class GuestLimitError extends Error {
  constructor(message = 'Guest limit reached. Create a free account or log in to continue.') {
    super(message)
    this.name = 'GuestLimitError'
  }
}

export class AuthRequiredError extends Error {
  readonly isAuthError = true

  constructor(message = 'Your session has expired. Please sign in again.') {
    super(message)
    this.name = 'AuthRequiredError'
  }
}

export class UploadNetworkError extends Error {
  constructor(message = 'Connection interrupted. Check your internet connection and retry.') {
    super(message)
    this.name = 'UploadNetworkError'
  }
}

export interface ApiAuthBridge {
  getValidAccessToken: () => Promise<string | null>
  refreshSession: () => Promise<string | null>
  onSessionExpired: (message: string) => Promise<void>
}

let authBridge: ApiAuthBridge | null = null

export function registerApiAuthBridge(bridge: ApiAuthBridge | null): void {
  authBridge = bridge
}

async function authenticatedFetch(
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  if (!authBridge) {
    throw new AuthRequiredError('Please sign in to continue.')
  }

  let token = await authBridge.getValidAccessToken()
  if (!token) {
    await authBridge.onSessionExpired('Your session has expired. Please sign in again.')
    throw new AuthRequiredError()
  }

  const buildHeaders = (bearer: string): HeadersInit => {
    const headers: Record<string, string> = {
      ...((options.headers as Record<string, string>) || {}),
    }
    if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json'
    }
    headers.Authorization = `Bearer ${bearer}`
    return headers
  }

  const url = `${assertApiBaseUrl()}${path}`
  let response = await fetch(url, { ...options, headers: buildHeaders(token) })

  if (response.status === 401) {
    const refreshed = await authBridge.refreshSession()
    if (refreshed && refreshed !== token) {
      token = refreshed
      response = await fetch(url, { ...options, headers: buildHeaders(token) })
    }
  }

  if (response.status === 401) {
    const payload = (await response.json().catch(() => ({}))) as { detail?: string }
    const message = payload.detail || 'Your session has expired. Please sign in again.'
    await authBridge.onSessionExpired(message)
    throw new AuthRequiredError(message)
  }

  return response
}

async function parseErrorDetail(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { detail?: string }
  return data.detail || fallback
}

export async function fetchDocuments(): Promise<DocumentSummary[]> {
  const response = await authenticatedFetch('/api/v1/documents')
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not load documents.'))
  }
  const data = (await response.json()) as { documents?: DocumentSummary[] }
  return Array.isArray(data.documents) ? data.documents : []
}

export interface UploadDocumentOptions {
  signal?: AbortSignal
  onProgress?: (percent: number) => void
  onProcessing?: () => void
}

export async function uploadDocument(
  file: File,
  options: UploadDocumentOptions = {},
): Promise<DocumentSummary> {
  if (!authBridge) {
    throw new AuthRequiredError('Please sign in to continue.')
  }

  let token = await authBridge.getValidAccessToken()
  if (!token) {
    await authBridge.onSessionExpired('Your session has expired. Please sign in again.')
    throw new AuthRequiredError()
  }

  const formData = new FormData()
  formData.append('file', file)

  const send = (accessToken: string) =>
    new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
      const request = new XMLHttpRequest()
      const cleanup = () => options.signal?.removeEventListener('abort', abort)
      const abort = () => request.abort()

      if (options.signal?.aborted) {
        reject(new DOMException('Upload cancelled.', 'AbortError'))
        return
      }

      request.open('POST', `${assertApiBaseUrl()}/api/v1/documents/upload`)
      request.setRequestHeader('Authorization', `Bearer ${accessToken}`)
      request.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          options.onProgress?.(Math.round((event.loaded / event.total) * 100))
        }
      }
      request.upload.onload = () => options.onProcessing?.()
      request.onload = () => {
        cleanup()
        let body: Record<string, unknown>
        try {
          body = JSON.parse(request.responseText) as Record<string, unknown>
        } catch {
          body = {}
        }
        resolve({ status: request.status, body })
      }
      request.onerror = () => {
        cleanup()
        reject(new UploadNetworkError())
      }
      request.ontimeout = () => {
        cleanup()
        reject(new UploadNetworkError('Upload timed out. Check your connection and retry.'))
      }
      request.onabort = () => {
        cleanup()
        reject(new DOMException('Upload cancelled.', 'AbortError'))
      }
      options.signal?.addEventListener('abort', abort, { once: true })
      request.send(formData)
    })

  let response = await send(token)
  if (response.status === 401) {
    const refreshed = await authBridge.refreshSession()
    if (refreshed && refreshed !== token) {
      token = refreshed
      response = await send(token)
    }
  }

  if (response.status === 401) {
    const message =
      typeof response.body.detail === 'string'
        ? response.body.detail
        : 'Your session has expired. Please sign in again.'
    await authBridge.onSessionExpired(message)
    throw new AuthRequiredError(message)
  }
  if (response.status < 200 || response.status >= 300) {
    const detail = response.body.detail
    const message =
      typeof detail === 'string' && !detail.includes('Traceback')
        ? detail
        : 'Could not upload this PDF. Please try again.'
    throw new Error(message)
  }
  return response.body as unknown as DocumentSummary
}

export async function attachDocumentToConversation(
  sessionId: string,
  documentId: string,
): Promise<DocumentSummary> {
  const response = await authenticatedFetch(
    `/api/v1/conversations/${encodeURIComponent(sessionId)}/documents`,
    {
      method: 'POST',
      body: JSON.stringify({ document_id: documentId }),
    },
  )
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not attach this document.'))
  }
  return (await response.json()) as DocumentSummary
}

export async function detachDocumentFromConversation(
  sessionId: string,
  documentId: string,
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/v1/conversations/${encodeURIComponent(sessionId)}/documents/${encodeURIComponent(documentId)}`,
    { method: 'DELETE' },
  )
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not remove this document from the chat.'))
  }
}

export async function deleteDocument(documentId: string): Promise<void> {
  const response = await authenticatedFetch(`/api/v1/documents/${encodeURIComponent(documentId)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not delete this document.'))
  }
}

export async function fetchMemories(): Promise<MemorySummary[]> {
  const response = await authenticatedFetch('/memories')
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not load saved memories.'))
  }
  const data = (await response.json()) as {
    memories?: MemorySummary[]
    configured?: boolean
    detail?: string
  }
  if (data.configured === false) {
    throw new Error(data.detail || 'Saved memories are unavailable because their database table is not configured.')
  }
  return Array.isArray(data.memories) ? data.memories : []
}

export async function deleteMemory(memoryId: string): Promise<void> {
  const response = await authenticatedFetch(`/memories/${encodeURIComponent(memoryId)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not delete this memory.'))
  }
}

export async function deleteAccount(): Promise<void> {
  const response = await authenticatedFetch('/account', { method: 'DELETE' })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not delete your account.'))
  }
}

export async function searchDocuments(
  request: DocumentSearchRequest,
): Promise<DocumentSearchResponse> {
  const response = await authenticatedFetch('/api/v1/documents/search', {
    method: 'POST',
    body: JSON.stringify({
      query: request.query,
      document_id: request.document_id ?? null,
      match_count: request.match_count ?? 5,
      match_threshold: request.match_threshold ?? 0.5,
    }),
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not search documents.'))
  }
  return (await response.json()) as DocumentSearchResponse
}

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const response = await authenticatedFetch('/conversations')
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not load conversations.'))
  }
  const data = (await response.json()) as { conversations?: ConversationSummary[] }
  return Array.isArray(data.conversations) ? data.conversations : []
}

export async function fetchConversation(sessionId: string): Promise<ConversationDetail | null> {
  const response = await authenticatedFetch(`/conversations/${encodeURIComponent(sessionId)}`)
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not open that conversation.'))
  }
  return (await response.json()) as ConversationDetail
}

export async function deleteConversation(sessionId: string): Promise<void> {
  const response = await authenticatedFetch(`/conversations/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not delete that conversation.'))
  }
}

export async function fetchModels(): Promise<ModelsResponse> {
  const response = await authenticatedFetch('/models')
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not list models.'))
  }
  return (await response.json()) as ModelsResponse
}

export async function fetchSettings(): Promise<AISettingsResponse> {
  const response = await authenticatedFetch('/settings')
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not load AI preferences.'))
  }
  return (await response.json()) as AISettingsResponse
}

export async function saveSettings(settings: AISettings): Promise<AISettingsResponse> {
  const response = await authenticatedFetch('/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not save AI preferences.'))
  }
  return (await response.json()) as AISettingsResponse
}

function dispatchSseBlock(block: string, handlers: StreamEventHandlers, fallbackSessionId: string): void {
  if (!block.trim()) return
  let eventName = 'message'
  const dataLines: string[] = []

  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim())
    }
  }
  if (dataLines.length === 0) return

  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>
  } catch {
    return
  }

  if (eventName === 'meta' && Array.isArray(payload.sources) && handlers.onSources) {
    handlers.onSources(payload.sources as RagSource[])
  } else if (eventName === 'delta' && typeof payload.content === 'string') {
    handlers.onDelta(payload.content)
  } else if (eventName === 'error') {
    handlers.onError(typeof payload.detail === 'string' ? payload.detail : 'Hava could not generate a response.')
  } else if (eventName === 'done') {
    handlers.onDone(
      typeof payload.reply === 'string' ? payload.reply : '',
      typeof payload.session_id === 'string' ? payload.session_id : fallbackSessionId,
      Array.isArray(payload.sources) ? (payload.sources as RagSource[]) : undefined,
      typeof payload.remaining_prompts === 'number' ? payload.remaining_prompts : undefined,
    )
  } else if (eventName === 'memory' && handlers.onMemory) {
    handlers.onMemory()
  }
}

export interface StreamChatParams {
  message: string
  sessionId: string
  documentIds?: string[]
  regenerate: boolean
  settings: AISettings
  signal: AbortSignal
  handlers: StreamEventHandlers
}

export async function streamChat({
  message,
  sessionId,
  documentIds = [],
  regenerate,
  settings,
  signal,
  handlers,
}: StreamChatParams): Promise<void> {
  const response = await authenticatedFetch('/chat/stream', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      message,
      session_id: sessionId,
      document_ids: documentIds,
      regenerate,
      model: settings.model,
      temperature: settings.temperature,
      system_prompt: settings.system_prompt,
      response_length: settings.response_length,
    }),
  })

  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Hava could not answer right now.'))
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const raw = (await response.text()).replace(/\r\n/g, '\n')
    raw.split('\n\n').forEach((block) => dispatchSseBlock(block, handlers, sessionId))
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
    let boundary = buffer.indexOf('\n\n')
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      dispatchSseBlock(block, handlers, sessionId)
      boundary = buffer.indexOf('\n\n')
    }
  }

  buffer += decoder.decode().replace(/\r\n/g, '\n')
  if (buffer.trim()) {
    buffer.split('\n\n').forEach((block) => dispatchSseBlock(block, handlers, sessionId))
  }
}

export interface StreamGuestChatParams {
  message: string
  guestId: string
  history: GuestHistoryMessage[]
  signal: AbortSignal
  handlers: StreamEventHandlers
}

export async function streamGuestChat({
  message,
  guestId,
  history,
  signal,
  handlers,
}: StreamGuestChatParams): Promise<void> {
  const response = await fetch(`${assertApiBaseUrl()}/api/v1/guest/chat/stream`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      guest_id: guestId,
      history,
    }),
  })

  if (response.status === 429) {
    throw new GuestLimitError(
      await parseErrorDetail(
        response,
        'Guest limit reached. Create a free account or log in to continue.',
      ),
    )
  }
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Hava could not answer right now.'))
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const raw = (await response.text()).replace(/\r\n/g, '\n')
    raw.split('\n\n').forEach((block) => dispatchSseBlock(block, handlers, guestId))
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
    let boundary = buffer.indexOf('\n\n')
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      dispatchSseBlock(block, handlers, guestId)
      boundary = buffer.indexOf('\n\n')
    }
  }

  buffer += decoder.decode().replace(/\r\n/g, '\n')
  if (buffer.trim()) {
    buffer.split('\n\n').forEach((block) => dispatchSseBlock(block, handlers, guestId))
  }
}

export async function importGuestConversation(
  sessionId: string,
  messages: GuestHistoryMessage[],
): Promise<void> {
  if (!messages.length) return
  const response = await authenticatedFetch(
    `/conversations/${encodeURIComponent(sessionId)}/import`,
    {
      method: 'POST',
      body: JSON.stringify({ messages }),
    },
  )
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not restore guest conversation.'))
  }
}
