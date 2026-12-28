import { assertApiBaseUrl } from '../config/env'
import type {
  AISettings,
  AISettingsResponse,
  ConversationDetail,
  ConversationSummary,
  DocumentSearchRequest,
  DocumentSearchResponse,
  DocumentSummary,
  ModelsResponse,
  StreamEventHandlers,
} from '../types'

export class AuthRequiredError extends Error {
  readonly isAuthError = true

  constructor(message = 'Your session has expired. Please sign in again.') {
    super(message)
    this.name = 'AuthRequiredError'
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

export async function uploadDocument(file: File): Promise<DocumentSummary> {
  const formData = new FormData()
  formData.append('file', file)
  const response = await authenticatedFetch('/api/v1/documents/upload', {
    method: 'POST',
    body: formData,
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not upload this PDF.'))
  }
  return (await response.json()) as DocumentSummary
}

export async function deleteDocument(documentId: string): Promise<void> {
  const response = await authenticatedFetch(`/api/v1/documents/${encodeURIComponent(documentId)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Could not delete this document.'))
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

  if (eventName === 'delta' && typeof payload.content === 'string') {
    handlers.onDelta(payload.content)
  } else if (eventName === 'error') {
    handlers.onError(typeof payload.detail === 'string' ? payload.detail : 'Hava could not generate a response.')
  } else if (eventName === 'done') {
    handlers.onDone(
      typeof payload.reply === 'string' ? payload.reply : '',
      typeof payload.session_id === 'string' ? payload.session_id : fallbackSessionId,
    )
  } else if (eventName === 'memory' && handlers.onMemory) {
    handlers.onMemory()
  }
}

export interface StreamChatParams {
  message: string
  sessionId: string
  regenerate: boolean
  settings: AISettings
  signal: AbortSignal
  handlers: StreamEventHandlers
}

export async function streamChat({
  message,
  sessionId,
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
