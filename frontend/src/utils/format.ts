import type { AISettings } from '../types'

export const DEFAULT_SYSTEM_PROMPT =
  'You are Hava, a friendly AI assistant. Answer in simple English.'

export const DEFAULT_AI_SETTINGS: AISettings = {
  model: 'llama-3.3-70b-versatile',
  temperature: 0.7,
  system_prompt: '',
  response_length: 'balanced',
}

export function generateSessionId(): string {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = (Math.random() * 16) | 0
    const value = char === 'x' ? rand : (rand & 0x3) | 0x8
    return value.toString(16)
  })
}

export function formatPreviewTitle(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 58)
}

export function formatCreatedLabel(value: string | null | undefined): string {
  if (!value) return 'New'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Previous chat'
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  return sameDay
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'H'
  )
}

export function isMacPlatform(): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')
}

export function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function saveJsonStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota errors
  }
}
