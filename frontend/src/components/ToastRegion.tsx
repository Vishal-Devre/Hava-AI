import type { ToastItem } from '../types'
import './ToastRegion.css'

interface ToastRegionProps {
  toasts: ToastItem[]
}

export function ToastRegion({ toasts }: ToastRegionProps) {
  return (
    <div className="toast-region" aria-live="polite" aria-atomic="true">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast${toast.type === 'error' ? ' toast--error' : ''}`}
        >
          {toast.message}
        </div>
      ))}
    </div>
  )
}
