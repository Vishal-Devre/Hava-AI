import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTheme } from '../contexts/ThemeContext'
import type {
  AISettings,
  OllamaModelInfo,
  ResponseLength,
  SettingsSection,
  ThemePreference,
  UserProfile,
  HighContrastPreference,
  AccentPreference,
  ThemePreset,
} from '../types'
import { Avatar } from './Avatar'
import { CloseIcon, ModelIcon, SlidersIcon, SunIcon, UserIcon } from './Icons'
import { DEFAULT_AI_SETTINGS } from '../utils/format'
import './SettingsDialog.css'

interface SettingsDialogProps {
  open: boolean
  section: SettingsSection
  profile: UserProfile | null
  autoScroll: boolean
  aiSettings: AISettings
  availableModels: OllamaModelInfo[]
  ollamaAvailable: boolean
  defaultSystemPrompt: string
  onSectionChange: (section: SettingsSection) => void
  onClose: () => void
  onAutoScrollChange: (enabled: boolean) => void
  onRefreshModels: () => void
  onSaveAiSettings: (next: AISettings) => Promise<{ ok: boolean; message: string }>
}

const THEME_OPTIONS: Array<{ id: ThemePreference; label: string; desc: string }> = [
  { id: 'light', label: 'Light', desc: 'Warm and crisp' },
  { id: 'dark', label: 'Dark', desc: 'Calm low-light contrast' },
]

const LENGTH_OPTIONS: Array<{ id: ResponseLength; label: string }> = [
  { id: 'concise', label: 'Concise' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'detailed', label: 'Detailed' },
]

export function SettingsDialog({
  open,
  section,
  profile,
  autoScroll,
  aiSettings,
  availableModels,
  ollamaAvailable,
  defaultSystemPrompt,
  onSectionChange,
  onClose,
  onAutoScrollChange,
  onRefreshModels,
  onSaveAiSettings,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const {
    themePreference,
    setThemePreference,
    appearance,
    setAppearance,
    resetAppearance,
  } = useTheme()

  const [draftModel, setDraftModel] = useState(aiSettings.model)
  const [draftTemp, setDraftTemp] = useState(aiSettings.temperature)
  const [draftLength, setDraftLength] = useState<ResponseLength>(aiSettings.response_length)
  const [draftPrompt, setDraftPrompt] = useState(aiSettings.system_prompt)
  const [saving, setSaving] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [statusSuccess, setStatusSuccess] = useState(false)

  const handleOpenSection = (nextSection: SettingsSection) => {
    if (nextSection === 'ai') {
      setDraftModel(aiSettings.model)
      setDraftTemp(aiSettings.temperature)
      setDraftLength(aiSettings.response_length)
      setDraftPrompt(aiSettings.system_prompt)
      setStatusMessage('')
      onRefreshModels()
    }
    onSectionChange(nextSection)
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const modelOptions = availableModels.map((m) => m.name)
  if (draftModel && !modelOptions.includes(draftModel)) {
    modelOptions.unshift(draftModel)
  }
  if (modelOptions.length === 0) {
    modelOptions.push(DEFAULT_AI_SETTINGS.model)
  }

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setStatusMessage('')
    try {
      const result = await onSaveAiSettings({
        model: draftModel,
        temperature: draftTemp,
        response_length: draftLength,
        system_prompt: draftPrompt,
      })
      setStatusSuccess(result.ok)
      setStatusMessage(result.message)
    } finally {
      setSaving(false)
    }
  }

  const availabilityText = !ollamaAvailable
    ? 'Groq could not be reached. Check the server configuration and click Refresh models.'
    : availableModels.length === 0
      ? 'No Groq models are available for this API key.'
      : `${availableModels.length} Groq ${availableModels.length === 1 ? 'model' : 'models'} available.`

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog"
      aria-labelledby="settingsTitle"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
    >
      <div className="settings-dialog__header">
        <div>
          <p className="eyebrow">Preferences</p>
          <h2 id="settingsTitle">Settings</h2>
        </div>
        <button
          className="icon-button"
          type="button"
          aria-label="Close settings"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>

      <div className="settings-dialog__body">
        <aside className="settings-nav" aria-label="Settings sections">
          <button
            className={section === 'appearance' ? 'is-active' : undefined}
            type="button"
            onClick={() => onSectionChange('appearance')}
          >
            <SunIcon />
            Appearance
          </button>
          <button
            className={section === 'ai' ? 'is-active' : undefined}
            type="button"
            onClick={() => handleOpenSection('ai')}
          >
            <ModelIcon />
            AI &amp; Model
          </button>
          <button
            className={section === 'account' ? 'is-active' : undefined}
            type="button"
            onClick={() => onSectionChange('account')}
          >
            <UserIcon />
            Account
          </button>
          <button
            className={section === 'preferences' ? 'is-active' : undefined}
            type="button"
            onClick={() => onSectionChange('preferences')}
          >
            <SlidersIcon />
            Preferences
          </button>
        </aside>

        <div className="settings-content">
          {section === 'appearance' && (
            <section>
              <h3>Appearance</h3>
              <p className="settings-description">Choose the colors and contrast Hava uses on this device.</p>

              <div className="appearance-setting">
                <div className="appearance-setting__copy">
                  <strong>Visual style</strong>
                  <small>Choose a light or dark interface.</small>
                </div>
              </div>
              <div className="theme-options" role="radiogroup" aria-label="Theme">
                {THEME_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="theme-option"
                    role="radio"
                    aria-checked={themePreference === option.id}
                    onClick={() => setThemePreference(option.id)}
                  >
                    <span className={`theme-preview theme-preview--${option.id}`} />
                    <strong>{option.label}</strong>
                    <small>{option.desc}</small>
                  </button>
                ))}
              </div>

              <div className="appearance-setting appearance-setting--select">
                <label htmlFor="highContrastSelect">
                  <strong>High contrast mode</strong>
                  <small>Make text, icons, and controls easier to see.</small>
                </label>
                <select
                  id="highContrastSelect"
                  value={appearance.highContrast}
                  onChange={(e) =>
                    setAppearance({
                      ...appearance,
                      highContrast: e.target.value as HighContrastPreference,
                    })
                  }
                >
                  <option value="system">System</option>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
              </div>

              <div className="appearance-setting appearance-setting--select">
                <label htmlFor="themePresetSelect">
                  <strong>Theme</strong>
                  <small>Start with a preset, then adjust individual colors.</small>
                </label>
                <select
                  id="themePresetSelect"
                  value={appearance.preset}
                  onChange={(e) => {
                    const preset = e.target.value as ThemePreset
                    setAppearance({
                      ...appearance,
                      preset,
                      accent: preset === 'ocean' ? 'blue' : preset === 'violet' ? 'violet' : 'default',
                    })
                  }}
                >
                  <option value="hava">Hava</option>
                  <option value="ocean">Ocean</option>
                  <option value="violet">Violet</option>
                </select>
              </div>

              <div className="appearance-setting appearance-setting--select">
                <label htmlFor="accentSelect">
                  <strong>Accent</strong>
                  <small>Set the color used for highlights and controls.</small>
                </label>
                <select
                  id="accentSelect"
                  value={appearance.accent}
                  onChange={(e) =>
                    setAppearance({
                      ...appearance,
                      accent: e.target.value as AccentPreference,
                    })
                  }
                >
                  <option value="default">Default</option>
                  <option value="blue">Blue</option>
                  <option value="violet">Violet</option>
                  <option value="amber">Amber</option>
                </select>
              </div>

              <div className="appearance-setting appearance-setting--colors">
                <label htmlFor="backgroundColorInput">
                  <strong>Background</strong>
                  <small>Set the color behind app content.</small>
                </label>
                <input
                  id="backgroundColorInput"
                  type="text"
                  value={appearance.background}
                  spellCheck={false}
                  aria-label="Background hex color"
                  onChange={(e) => setAppearance({ ...appearance, background: e.target.value })}
                />
              </div>

              <div className="appearance-setting appearance-setting--colors">
                <label htmlFor="foregroundColorInput">
                  <strong>Foreground</strong>
                  <small>Choose the main text color.</small>
                </label>
                <input
                  id="foregroundColorInput"
                  type="text"
                  value={appearance.foreground}
                  spellCheck={false}
                  aria-label="Foreground hex color"
                  onChange={(e) => setAppearance({ ...appearance, foreground: e.target.value })}
                />
              </div>

              <details className="appearance-advanced">
                <summary>Advanced</summary>
                <div>
                  <span>Restore Hava's original appearance settings.</span>
                  <button type="button" className="text-button" onClick={resetAppearance}>
                    Reset appearance
                  </button>
                </div>
              </details>
            </section>
          )}

          {section === 'ai' && (
            <section>
              <h3>AI &amp; Model</h3>
              <p className="settings-description">
                Configure your Groq model, temperature, length, and system personality.
              </p>
              <form className="ai-settings-form" onSubmit={handleSave}>
                <div className="field">
                  <div className="field__row">
                    <label htmlFor="aiModelSelect">Groq Model</label>
                    <button
                      className="text-button"
                      type="button"
                      onClick={onRefreshModels}
                    >
                      Refresh models
                    </button>
                  </div>
                  <select
                    id="aiModelSelect"
                    value={draftModel}
                    onChange={(e) => setDraftModel(e.target.value)}
                  >
                    {modelOptions.map((name) => {
                      const info = availableModels.find((m) => m.name === name)
                      return (
                        <option key={name} value={name}>
                          {info?.parameter_size ? `${name} (${info.parameter_size})` : name}
                        </option>
                      )
                    })}
                  </select>
                  <small className="field__hint">{availabilityText}</small>
                </div>

                <div className="field">
                  <div className="field__row">
                    <label htmlFor="temperatureInput">Temperature</label>
                    <span className="range-value">{Number(draftTemp).toFixed(1)}</span>
                  </div>
                  <input
                    id="temperatureInput"
                    type="range"
                    min="0"
                    max="2"
                    step="0.1"
                    value={draftTemp}
                    onChange={(e) => setDraftTemp(Number(e.target.value))}
                  />
                  <small className="field__hint">
                    Lower values are focused and factual; higher values are more creative.
                  </small>
                </div>

                <div className="field">
                  <span className="field-label">Response Length</span>
                  <div className="segmented-control" role="radiogroup" aria-label="Response Length">
                    {LENGTH_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className="segment-option"
                        role="radio"
                        aria-checked={draftLength === opt.id}
                        onClick={() => setDraftLength(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="field">
                  <div className="field__row">
                    <label htmlFor="systemPromptInput">System Prompt</label>
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => setDraftPrompt('')}
                    >
                      Reset default
                    </button>
                  </div>
                  <textarea
                    id="systemPromptInput"
                    rows={3}
                    maxLength={2000}
                    placeholder={defaultSystemPrompt}
                    value={draftPrompt}
                    onChange={(e) => setDraftPrompt(e.target.value)}
                  />
                  <small className="field__hint">{draftPrompt.length} / 2000</small>
                </div>

                <div className="ai-settings-footer">
                  <span
                    className={`form-status${statusSuccess ? ' is-success' : ''}`}
                    role="status"
                  >
                    {statusMessage}
                  </span>
                  <button
                    className="button button--primary"
                    type="submit"
                    disabled={saving}
                  >
                    Save preferences
                  </button>
                </div>
              </form>
            </section>
          )}

          {section === 'account' && (
            <section>
              <h3>Account</h3>
              <p className="settings-description">
                Your Hava account is managed securely by Supabase.
              </p>
              <div className="account-card">
                <Avatar name={profile?.name || 'Hava'} src={profile?.avatar} large />
                <div>
                  <strong>{profile?.name || 'Your account'}</strong>
                  <p>{profile?.email || '—'}</p>
                  <small>{profile?.providerLabel || 'Signed in with Supabase'}</small>
                </div>
              </div>
            </section>
          )}

          {section === 'preferences' && (
            <section>
              <h3>Preferences</h3>
              <p className="settings-description">Fine-tune your workspace behavior.</p>
              <label className="preference-row" htmlFor="autoScrollToggle">
                <span>
                  <strong>Auto-scroll replies</strong>
                  <small>Keep the newest Hava response in view.</small>
                </span>
                <input
                  id="autoScrollToggle"
                  type="checkbox"
                  role="switch"
                  checked={autoScroll}
                  onChange={(e) => onAutoScrollChange(e.target.checked)}
                />
              </label>
            </section>
          )}
        </div>
      </div>
    </dialog>
  )
}
