import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../contexts/AuthContext'
import type { AuthMode, AuthPromptReason } from '../types'
import { CloseIcon, GoogleLogoIcon } from './Icons'
import { GlassModal } from './GlassPrimitives'
import './AuthPromptDialog.css'

interface AuthPromptDialogProps {
  open: boolean
  reason: AuthPromptReason
  initialMode?: AuthMode
  onClose: () => void
  onBeforeOAuth?: () => void
}

export function AuthPromptDialog({
  open,
  reason,
  initialMode,
  onClose,
  onBeforeOAuth,
}: AuthPromptDialogProps) {
  const { configured, signInWithGoogle, signInWithEmail, signUpWithEmail } = useAuth()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const [step, setStep] = useState<'choice' | 'form'>(initialMode ? 'form' : 'choice')
  const [mode, setMode] = useState<AuthMode>(initialMode || 'signup')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [status, setStatus] = useState('')
  const [isSuccess, setIsSuccess] = useState(false)
  const [busyGoogle, setBusyGoogle] = useState(false)
  const [busySubmit, setBusySubmit] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      setStep(initialMode ? 'form' : 'choice')
      setMode(initialMode || 'signup')
      setStatus('')
      setIsSuccess(false)
      setBusyGoogle(false)
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open, initialMode])

  const title = reason === 'documents' ? 'Sign in to use documents' : 'Enjoying Hava?'
  const description =
    reason === 'documents'
      ? 'Create your free account to upload PDFs, save your chat history and access your documents.'
      : 'Create your free account to continue your conversations, save your chat history and access your documents.'

  const handleGoogle = async () => {
    setStatus('')
    setIsSuccess(false)
    setBusyGoogle(true)
    try {
      onBeforeOAuth?.()
      await signInWithGoogle()
    } catch (error) {
      setBusyGoogle(false)
      setStatus(error instanceof Error ? error.message : 'Could not start Google sign-in.')
    }
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmedEmail = email.trim()
    const trimmedName = name.trim()

    if (!trimmedEmail || !password || (mode === 'signup' && !trimmedName)) {
      setStatus('Please complete all required fields.')
      setIsSuccess(false)
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setStatus('Please enter a valid email address.')
      setIsSuccess(false)
      return
    }
    if (password.length < 6) {
      setStatus('Password must be at least 6 characters.')
      setIsSuccess(false)
      return
    }

    setStatus('')
    setIsSuccess(false)
    setBusySubmit(true)
    try {
      if (mode === 'signup') {
        const result = await signUpWithEmail(trimmedName, trimmedEmail, password)
        if (result.alreadyExists) {
          setStatus('An account with this email already exists. Try logging in instead.')
        } else if (result.needsEmailConfirmation) {
          setStatus('Check your email to confirm your account, then log in to continue.')
          setIsSuccess(true)
        } else {
          onClose()
        }
      } else {
        await signInWithEmail(trimmedEmail, password)
        onClose()
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not complete authentication.')
    } finally {
      setBusySubmit(false)
    }
  }

  return (
    <GlassModal
      ref={dialogRef}
      className="auth-prompt-dialog"
      aria-labelledby="authPromptTitle"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose()
      }}
    >
      <div className="auth-prompt__card">
        <div className="auth-prompt__header">
          <div className="auth-prompt__brand">
            <span className="brand-mark" aria-hidden="true">
              H
            </span>
            <span className="eyebrow">Hava AI</span>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="Dismiss authentication prompt"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        {step === 'choice' ? (
          <div className="auth-prompt__body">
            <h2 id="authPromptTitle">{title}</h2>
            <p className="auth-prompt__desc">{description}</p>

            <div className="auth-prompt__actions">
              <button
                className="button button--primary button--full"
                type="button"
                onClick={() => {
                  setMode('signup')
                  setStatus('')
                  setStep('form')
                }}
              >
                Sign up
              </button>
              <button
                className="button button--secondary button--full"
                type="button"
                onClick={() => {
                  setMode('login')
                  setStatus('')
                  setStep('form')
                }}
              >
                Log in
              </button>
              <div className="auth-prompt__divider">
                <span>or</span>
              </div>
              <button
                className="button auth-prompt__google button--full"
                type="button"
                disabled={!configured || busyGoogle}
                onClick={handleGoogle}
              >
                <GoogleLogoIcon />
                {busyGoogle ? 'Redirecting…' : 'Continue with Google'}
              </button>
            </div>
            {status && (
              <p className={`form-status${isSuccess ? ' is-success' : ''}`} role="status">
                {status}
              </p>
            )}
          </div>
        ) : (
          <div className="auth-prompt__body">
            <div className="auth-prompt__tabs" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                className={mode === 'signup' ? 'is-active' : undefined}
                onClick={() => {
                  setMode('signup')
                  setStatus('')
                }}
              >
                Sign up
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={mode === 'login' ? 'is-active' : undefined}
                onClick={() => {
                  setMode('login')
                  setStatus('')
                }}
              >
                Log in
              </button>
            </div>

            <h2 id="authPromptTitle">
              {mode === 'signup' ? 'Create your free account' : 'Welcome back'}
            </h2>

            <button
              className="button auth-prompt__google button--full"
              type="button"
              disabled={!configured || busyGoogle}
              onClick={handleGoogle}
            >
              <GoogleLogoIcon />
              {busyGoogle ? 'Redirecting…' : 'Continue with Google'}
            </button>

            <div className="auth-prompt__divider">
              <span>or with email</span>
            </div>

            <form className="auth-prompt__form" onSubmit={handleSubmit} noValidate>
              {mode === 'signup' && (
                <div className="field">
                  <label htmlFor="guestAuthName">Name</label>
                  <input
                    id="guestAuthName"
                    type="text"
                    autoComplete="name"
                    placeholder="Your name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    required
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="guestAuthEmail">Email</label>
                <input
                  id="guestAuthEmail"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="guestAuthPassword">Password</label>
                <input
                  id="guestAuthPassword"
                  type="password"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  placeholder="At least 6 characters"
                  minLength={6}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </div>

              {status && (
                <p className={`form-status${isSuccess ? ' is-success' : ''}`} role="status">
                  {status}
                </p>
              )}

              <div className="auth-prompt__submit-row">
                <button
                  className="button button--secondary"
                  type="button"
                  onClick={() => {
                    setStatus('')
                    setStep('choice')
                  }}
                >
                  Back
                </button>
                <button
                  className="button button--primary"
                  type="submit"
                  disabled={!configured || busySubmit}
                >
                  {busySubmit
                    ? mode === 'signup'
                      ? 'Creating…'
                      : 'Signing in…'
                    : mode === 'signup'
                      ? 'Create account'
                      : 'Log in'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </GlassModal>
  )
}
