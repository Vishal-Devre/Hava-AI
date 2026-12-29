import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { GoogleLogoIcon } from '../components/Icons'
import { GlassCard, GlassButton, GlassInput } from '../components/GlassPrimitives'
import type { AuthMode } from '../types'
import './LoginPage.css'

interface LoginPageProps {
  initialMode?: AuthMode
}

export function LoginPage({ initialMode = 'login' }: LoginPageProps) {
  const {
    user,
    loading,
    configured,
    authError,
    clearAuthError,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
  } = useAuth()
  const navigate = useNavigate()

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [status, setStatus] = useState('')
  const [isSuccess, setIsSuccess] = useState(false)
  const [busyGoogle, setBusyGoogle] = useState(false)
  const [busySubmit, setBusySubmit] = useState(false)

  useEffect(() => {
    const handlePageShow = () => setBusyGoogle(false)
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [])

  if (loading) {
    return (
      <div className="page-loader" aria-label="Loading Hava">
        <span className="brand-mark brand-mark--large" aria-hidden="true">
          H
        </span>
      </div>
    )
  }

  if (user) {
    return <Navigate to="/" replace />
  }

  const isSignup = initialMode === 'signup'
  const displayedStatus = status || authError
  const displayedSuccess = status ? isSuccess : false

  const switchMode = (nextMode: AuthMode) => {
    setStatus('')
    setIsSuccess(false)
    clearAuthError()
    navigate(nextMode === 'signup' ? '/signup' : '/login', { replace: true })
  }

  const handleGoogleClick = async () => {
    setStatus('')
    setIsSuccess(false)
    clearAuthError()
    setBusyGoogle(true)
    try {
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

    if (!trimmedEmail || !password || (isSignup && !trimmedName)) {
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
    clearAuthError()
    setBusySubmit(true)
    try {
      if (isSignup) {
        const result = await signUpWithEmail(trimmedName, trimmedEmail, password)
        if (result.alreadyExists) {
          setStatus('An account with this email already exists. Try logging in instead.')
          setIsSuccess(false)
        } else if (result.needsEmailConfirmation) {
          setStatus('Check your email to confirm your account, then return to sign in.')
          setIsSuccess(true)
        }
      } else {
        await signInWithEmail(trimmedEmail, password)
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'We could not complete that request.')
      setIsSuccess(false)
    } finally {
      setBusySubmit(false)
    }
  }

  return (
    <section className="auth-view" aria-labelledby="authHeading">
      <div className="auth-view__intro">
        <Link className="brand" to="/login" aria-label="Hava home">
          <span className="brand-mark" aria-hidden="true">
            H
          </span>
          <span>Hava</span>
        </Link>
        <div className="auth-view__copy">
          <p className="eyebrow">A calmer way to think</p>
          <h1>Make room for your best ideas.</h1>
          <p>
            Hava is a private workspace for focused conversations, useful context, and clear
            answers.
          </p>
        </div>
        <div className="auth-view__note">Built for thoughtful work.</div>
      </div>

      <div className="auth-view__panel">
        <GlassCard className="auth-card">
          <div className="auth-card__tabs" role="tablist" aria-label="Authentication">
            <button
              className={`auth-tab${!isSignup ? ' is-active' : ''}`}
              type="button"
              role="tab"
              aria-selected={!isSignup}
              onClick={() => switchMode('login')}
            >
              Log in
            </button>
            <button
              className={`auth-tab${isSignup ? ' is-active' : ''}`}
              type="button"
              role="tab"
              aria-selected={isSignup}
              onClick={() => switchMode('signup')}
            >
              Sign up
            </button>
          </div>

          <div className="auth-card__heading">
            <p className="eyebrow">{isSignup ? 'Create your workspace' : 'Welcome back'}</p>
            <h2 id="authHeading">{isSignup ? 'Start thinking with Hava' : 'Continue to Hava'}</h2>
            <p>
              {isSignup
                ? 'Create an account to save your conversations.'
                : 'Sign in to continue your conversations.'}
            </p>
          </div>

          <GlassButton
            className="button button--oauth"
            type="button"
            disabled={!configured || busyGoogle}
            onClick={handleGoogleClick}
          >
            <GoogleLogoIcon />
            {busyGoogle ? 'Redirecting…' : 'Continue with Google'}
          </GlassButton>

          <div className="auth-divider">
            <span>or continue with email</span>
          </div>

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            {isSignup && (
              <div className="field">
                <label htmlFor="authName">Name</label>
                <GlassInput
                  id="authName"
                  name="name"
                  type="text"
                  autoComplete="name"
                  placeholder="Your name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
            )}
            <div className="field">
              <label htmlFor="authEmail">Email</label>
              <GlassInput
                id="authEmail"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="authPassword">Password</label>
              <GlassInput
                id="authPassword"
                name="password"
                type="password"
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                placeholder="At least 6 characters"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <p
              className={`form-status${displayedSuccess ? ' is-success' : ''}`}
              role="status"
              aria-live="polite"
            >
              {displayedStatus}
            </p>

            <GlassButton
              className="button button--primary button--full"
              type="submit"
              disabled={!configured || busySubmit}
            >
              {busySubmit
                ? isSignup
                  ? 'Creating account…'
                  : 'Signing in…'
                : isSignup
                  ? 'Create account'
                  : 'Log in'}
            </GlassButton>
          </form>

          <p className="auth-card__footer">By continuing, you agree to use Hava responsibly.</p>
        </GlassCard>
      </div>
    </section>
  )
}
