export type ThemePreference = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'
export type HighContrastPreference = 'system' | 'on' | 'off'
export type AccentPreference = 'ice-blue' | 'violet' | 'amber'
export type FontSizePreference = 'small' | 'default' | 'large'
export interface AppearancePreferences {
  highContrast: HighContrastPreference
  accent: AccentPreference
  reduceTransparency: boolean
  reduceMotion: boolean
  fontSize: FontSizePreference
}
export type ResponseLength = 'concise' | 'balanced' | 'detailed'
export type AuthMode = 'login' | 'signup'
export type SettingsSection = 'appearance' | 'ai' | 'account' | 'preferences' | 'data'
export type AuthPromptReason = 'limit' | 'documents' | 'manual'

export interface GuestHistoryMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface UserProfile {
  name: string
  email: string
  avatar: string
  providerLabel: string
}

export interface ConversationSummary {
  session_id: string
  created_at: string | null
  title?: string | null
}

export interface RagSource {
  document_id: string
  filename: string
  pages: number[]
  max_similarity?: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  loading?: boolean
  error?: boolean
  stopped?: boolean
  retryAsNew?: boolean
  created_at?: string
  documents?: DocumentSummary[]
  sources?: RagSource[]
}

export interface ConversationDetail {
  session_id: string
  created_at: string | null
  messages: Array<{
    id?: number | string
    role: 'user' | 'assistant'
    content: string
    created_at?: string
    documents?: DocumentSummary[]
  }>
  attached_documents?: DocumentSummary[]
}

export type DocumentUploadPhase = 'uploading' | 'processing' | 'linking' | 'failed'

export interface DocumentUploadState {
  id: string
  file: File
  phase: DocumentUploadPhase
  progress: number
  error?: string
  uploadedDocument?: DocumentSummary
}

export interface DocumentSummary {
  id: string
  filename: string
  file_size: number
  total_pages: number
  total_chunks: number
  processing_status: 'processing' | 'completed' | 'failed'
  created_at: string | null
}

export interface MemorySummary {
  id: string
  category: string
  confidence: string
  content: string
  created_at: string | null
  updated_at: string | null
}

export interface DocumentSearchResult {
  document_id: string
  filename: string
  content: string
  page_number: number
  chunk_index: number
  similarity: number
}

export interface DocumentSearchRequest {
  query: string
  document_id?: string | null
  match_count?: number
  match_threshold?: number
}

export interface DocumentSearchResponse {
  query: string
  results: DocumentSearchResult[]
}

export interface OllamaModelInfo {
  name: string
  size?: number | null
  parameter_size?: string | null
  family?: string | null
}

export interface ModelsResponse {
  models: OllamaModelInfo[]
  default_model: string
  ollama_available: boolean
  detail?: string | null
}

export interface AISettings {
  model: string
  temperature: number
  system_prompt: string
  response_length: ResponseLength
}

export interface AISettingsResponse extends AISettings {
  persisted: boolean
  has_saved_settings?: boolean
  default_system_prompt?: string
  detail?: string
}

export interface ToastItem {
  id: string
  message: string
  type: 'info' | 'success' | 'error'
}

export interface StreamEventHandlers {
  onDelta: (chunk: string) => void
  onDone: (reply: string, sessionId: string, sources?: RagSource[], remainingPrompts?: number) => void
  onError: (detail: string) => void
  onMemory?: () => void
  onSources?: (sources: RagSource[]) => void
}
