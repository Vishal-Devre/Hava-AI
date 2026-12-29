import { forwardRef, type ButtonHTMLAttributes, type DialogHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes } from 'react'

type GlassCardProps = HTMLAttributes<HTMLDivElement>
type GlassButtonProps = ButtonHTMLAttributes<HTMLButtonElement>
type GlassInputProps = InputHTMLAttributes<HTMLInputElement>

export const GlassCard = forwardRef<HTMLDivElement, GlassCardProps>(
  ({ className = '', ...props }, ref) => (
    <div ref={ref} className={`glass-card ${className}`.trim()} {...props} />
  ),
)
GlassCard.displayName = 'GlassCard'

export const GlassButton = forwardRef<HTMLButtonElement, GlassButtonProps>(
  ({ className = '', ...props }, ref) => (
    <button ref={ref} className={`glass-button ${className}`.trim()} {...props} />
  ),
)
GlassButton.displayName = 'GlassButton'

export const GlassInput = forwardRef<HTMLInputElement, GlassInputProps>(
  ({ className = '', ...props }, ref) => (
    <input ref={ref} className={`glass-input ${className}`.trim()} {...props} />
  ),
)
GlassInput.displayName = 'GlassInput'

export const GlassModal = forwardRef<HTMLDialogElement, DialogHTMLAttributes<HTMLDialogElement>>(
  ({ className = '', ...props }, ref) => (
    <dialog ref={ref} className={`glass-modal ${className}`.trim()} {...props} />
  ),
)
GlassModal.displayName = 'GlassModal'
