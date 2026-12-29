import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { useTheme } from '../contexts/ThemeContext'
import type {
  AISettings,
  AccentPreference,
  DocumentSummary,
  FontSizePreference,
  HighContrastPreference,
  MemorySummary,
  OllamaModelInfo,
  ResponseLength,
  SettingsSection,
  ThemePreference,
  UserProfile,
} from '../types'
import {
  deleteDocument,
  deleteMemory,
  fetchConversation,
  fetchConversations,
  fetchDocuments,
  fetchMemories,
} from '../services/api'
import type { ActionDialogConfig } from './ActionDialog'
import { Avatar } from './Avatar'
import { CloseIcon, FileIcon, ModelIcon, SlidersIcon, SunIcon, UserIcon } from './Icons'
import { GlassModal } from './GlassPrimitives'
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
  enterToSend: boolean
  voiceLanguage: string
  onSectionChange: (section: SettingsSection) => void
  onClose: () => void
  onAutoScrollChange: (enabled: boolean) => void
  onEnterToSendChange: (enabled: boolean) => void
  onVoiceLanguageChange: (language: string) => void
  onUpdateProfileName: (name: string) => Promise<void>
  onSignOut: () => Promise<void>
  onDeleteAccount: () => Promise<void>
  onClearAllChats: () => Promise<void>
  onDocumentDeleted: (document: DocumentSummary) => void
  onRequestConfirmation: (config: ActionDialogConfig) => void
  onNotifyError: (message: string) => void
  onRefreshModels: () => void
  onSaveAiSettings: (next: AISettings) => Promise<{ ok: boolean; message: string }>
}

const THEME_OPTIONS: Array<{ id: ThemePreference; label: string }> = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
]

const ACCENT_OPTIONS: Array<{ id: AccentPreference; label: string; color: string }> = [
  { id: 'ice-blue', label: 'Ice Blue', color: '#78aee8' },
  { id: 'violet', label: 'Violet', color: '#9b7be0' },
  { id: 'amber', label: 'Amber', color: '#c58a31' },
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
  enterToSend,
  voiceLanguage,
  onSectionChange,
  onClose,
  onAutoScrollChange,
  onEnterToSendChange,
  onVoiceLanguageChange,
  onUpdateProfileName,
  onSignOut,
  onDeleteAccount,
  onClearAllChats,
  onDocumentDeleted,
  onRequestConfirmation,
  onNotifyError,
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
  const [profileName, setProfileName] = useState(profile?.name || '')
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileStatus, setProfileStatus] = useState('')
  const [memories, setMemories] = useState<MemorySummary[]>([])
  const [documents, setDocuments] = useState<DocumentSummary[]>([])
  const [memoriesError, setMemoriesError] = useState('')
  const [documentsError, setDocumentsError] = useState('')
  const [dataLoading, setDataLoading] = useState(open && section === 'data')

  useEffect(() => {
    if (!open || section !== 'data') return
    let active = true
    Promise.all([
      fetchMemories()
        .then((items) => {
          if (active) setMemories(items)
        })
        .catch((error: unknown) => {
          if (active) setMemoriesError(error instanceof Error ? error.message : 'Could not load saved memories.')
        }),
      fetchDocuments()
        .then((items) => {
          if (active) setDocuments(items)
        })
        .catch((error: unknown) => {
          if (active) setDocumentsError(error instanceof Error ? error.message : 'Could not load uploaded PDFs.')
        }),
    ]).finally(() => {
      if (active) setDataLoading(false)
    })
    return () => {
      active = false
    }
  }, [open, section])

  const handleOpenSection = (nextSection: SettingsSection) => {
    if (nextSection === 'data' && section !== 'data') {
      setDataLoading(true)
      setMemoriesError('')
      setDocumentsError('')
    }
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

  const handleSignOut = async () => {
    try {
      await onSignOut()
    } catch (error) {
      onNotifyError(error instanceof Error ? error.message : 'Could not sign out.')
    }
  }

  return (
    <GlassModal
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
          <button
            className={section === 'data' ? 'is-active' : undefined}
            type="button"
            onClick={() => handleOpenSection('data')}
          >
            <FileIcon />
            Data &amp; Memory
          </button>
        </aside>

        <div className="settings-content">
          {section === 'appearance' && (
            <section>
              <h3>Appearance</h3>
              <p className="settings-description">Choose the colors and contrast Hava uses on this device.</p>

              <div className="appearance-setting appearance-setting--heading">
                <strong>Visual style</strong>
                <small>Preview the chat in each display mode.</small>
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
                    <span className={`theme-preview theme-preview--${option.id}`} aria-hidden="true">
                      <span className="theme-preview__sidebar" />
                      <span className="theme-preview__chat">
                        <i />
                        <i />
                        <i />
                        <b />
                      </span>
                    </span>
                    <strong>{option.label}</strong>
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

              <div className="appearance-setting">
                <div className="appearance-setting__copy">
                  <strong>Accent</strong>
                  <small>Ice Blue is the default highlight color.</small>
                </div>
                <div className="accent-swatches" role="radiogroup" aria-label="Accent color">
                  {ACCENT_OPTIONS.map((accent) => (
                    <button
                      key={accent.id}
                      type="button"
                      className="accent-swatch"
                      style={{ '--swatch-color': accent.color } as CSSProperties}
                      role="radio"
                      aria-label={accent.label}
                      aria-checked={appearance.accent === accent.id}
                      title={accent.label}
                      onClick={() => setAppearance({ ...appearance, accent: accent.id })}
                    />
                  ))}
                </div>
              </div>

              <ToggleRow
                id="reduceTransparencyToggle"
                label="Reduce transparency"
                description="Use more solid surfaces throughout Hava."
                checked={appearance.reduceTransparency}
                onChange={(checked) => setAppearance({ ...appearance, reduceTransparency: checked })}
              />
              <ToggleRow
                id="reduceMotionToggle"
                label="Reduce motion"
                description="Minimize animations and transitions."
                checked={appearance.reduceMotion}
                onChange={(checked) => setAppearance({ ...appearance, reduceMotion: checked })}
              />

              <div className="appearance-setting appearance-setting--select">
                <label htmlFor="fontSizeSelect">
                  <strong>Font size</strong>
                  <small>Adjust the scale of the interface.</small>
                </label>
                <select
                  id="fontSizeSelect"
                  value={appearance.fontSize}
                  onChange={(e) =>
                    setAppearance({
                      ...appearance,
                      fontSize: e.target.value as FontSizePreference,
                    })
                  }
                >
                  <option value="small">Small</option>
                  <option value="default">Default</option>
                  <option value="large">Large</option>
                </select>
              </div>

              <div className="appearance-reset">
                <span>Restore all appearance settings to their defaults.</span>
                <button type="button" className="text-button" onClick={resetAppearance}>
                  Reset to default
                </button>
              </div>
            </section>
          )}

          {section === 'ai' && (
            <section>
              <h3>AI &amp; Model</h3>
              <p className="settings-description">
                Choose your model, response length, and custom instructions.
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
                    <label htmlFor="systemPromptInput">Custom instructions</label>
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
              <form
                className="account-settings-form"
                onSubmit={async (event) => {
                  event.preventDefault()
                  setProfileSaving(true)
                  setProfileStatus('')
                  try {
                    await onUpdateProfileName(profileName)
                    setProfileStatus('Profile name saved.')
                  } catch (error) {
                    setProfileStatus(error instanceof Error ? error.message : 'Could not save your profile name.')
                  } finally {
                    setProfileSaving(false)
                  }
                }}
              >
                <div className="field">
                  <label htmlFor="profileNameInput">Profile name</label>
                  <input
                    id="profileNameInput"
                    maxLength={80}
                    value={profileName}
                    onChange={(event) => setProfileName(event.target.value)}
                  />
                </div>
                <div className="account-settings-form__footer">
                  <span className="form-status" role="status">{profileStatus}</span>
                  <button className="button button--primary" type="submit" disabled={profileSaving}>
                    Save name
                  </button>
                </div>
              </form>
              <div className="account-actions">
                <button className="button button--secondary" type="button" onClick={() => void handleSignOut()}>
                  Sign out
                </button>
                <button
                  className="button button--danger"
                  type="button"
                  onClick={() =>
                    onRequestConfirmation({
                      title: 'Delete account',
                      description: 'This permanently deletes your account and its data. Type DELETE MY ACCOUNT to confirm.',
                      confirmLabel: 'Delete account',
                      danger: true,
                      showInput: true,
                      inputLabel: 'Type DELETE MY ACCOUNT',
                      inputPlaceholder: 'DELETE MY ACCOUNT',
                      inputMaxLength: 80,
                      confirmationText: 'DELETE MY ACCOUNT',
                      onConfirm: async () => {
                        try {
                          await onDeleteAccount()
                          return true
                        } catch (error) {
                          onNotifyError(error instanceof Error ? error.message : 'Could not delete your account.')
                          return false
                        }
                      },
                    })
                  }
                >
                  Delete account
                </button>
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
              <label className="preference-row" htmlFor="enterToSendToggle">
                <span>
                  <strong>Enter to send</strong>
                  <small>Use Enter to send and Shift+Enter for a new line.</small>
                </span>
                <input
                  id="enterToSendToggle"
                  type="checkbox"
                  role="switch"
                  checked={enterToSend}
                  onChange={(e) => onEnterToSendChange(e.target.checked)}
                />
              </label>
              <div className="appearance-setting appearance-setting--select">
                <label htmlFor="voiceLanguageSelect">
                  <strong>Voice language</strong>
                  <small>Language used by your browser's speech recognition.</small>
                </label>
                <select
                  id="voiceLanguageSelect"
                  value={voiceLanguage}
                  onChange={(e) => onVoiceLanguageChange(e.target.value)}
                >
                  <option value="">Browser default ({navigator.language || 'English'})</option>
                  <option value="en-US">English (US)</option>
                  <option value="en-GB">English (UK)</option>
                  <option value="es-ES">Spanish</option>
                  <option value="fr-FR">French</option>
                  <option value="de-DE">German</option>
                  <option value="hi-IN">Hindi</option>
                  <option value="ja-JP">Japanese</option>
                  <option value="pt-BR">Portuguese</option>
                </select>
              </div>
            </section>
          )}

          {section === 'data' && (
            <section>
              <h3>Data &amp; Memory</h3>
              <p className="settings-description">Review saved memories, uploaded PDFs, and your chat history.</p>

              <div className="data-section">
                <h4>Saved memories</h4>
                {dataLoading && <p className="data-empty">Loading memories…</p>}
                {memoriesError && <p className="data-error" role="status">{memoriesError}</p>}
                {!dataLoading && !memoriesError && memories.length === 0 && (
                  <p className="data-empty">No saved memories.</p>
                )}
                {memories.map((memory) => (
                  <div className="data-item" key={memory.id}>
                    <div>
                      <strong>{memory.category}</strong>
                      <p>{memory.content}</p>
                    </div>
                    <button
                      className="text-button data-item__delete"
                      type="button"
                      onClick={() =>
                        onRequestConfirmation({
                          title: 'Delete saved memory?',
                          description: 'This memory will no longer be used to personalize responses.',
                          confirmLabel: 'Delete',
                          danger: true,
                          onConfirm: async () => {
                            try {
                              await deleteMemory(memory.id)
                              setMemories((items) => items.filter((item) => item.id !== memory.id))
                              return true
                            } catch (error) {
                              onNotifyError(error instanceof Error ? error.message : 'Could not delete this memory.')
                              return false
                            }
                          },
                        })
                      }
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>

              <div className="data-section">
                <h4>Uploaded PDFs</h4>
                {dataLoading && <p className="data-empty">Loading PDFs…</p>}
                {documentsError && <p className="data-error" role="status">{documentsError}</p>}
                {!dataLoading && !documentsError && documents.length === 0 && (
                  <p className="data-empty">No uploaded PDFs.</p>
                )}
                {documents.map((document) => (
                  <div className="data-item" key={document.id}>
                    <div>
                      <strong>{document.filename}</strong>
                      <p>{document.total_pages} pages · {document.total_chunks} indexed sections</p>
                    </div>
                    <button
                      className="text-button data-item__delete"
                      type="button"
                      onClick={() =>
                        onRequestConfirmation({
                          title: 'Delete uploaded PDF?',
                          description: `"${document.filename}" and its stored file and searchable content will be deleted.`,
                          confirmLabel: 'Delete PDF',
                          danger: true,
                          onConfirm: async () => {
                            try {
                              await deleteDocument(document.id)
                              setDocuments((items) => items.filter((item) => item.id !== document.id))
                              onDocumentDeleted(document)
                              return true
                            } catch (error) {
                              onNotifyError(error instanceof Error ? error.message : 'Could not delete this PDF.')
                              return false
                            }
                          },
                        })
                      }
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>

              <div className="data-section data-section--chats">
                <h4>Chats</h4>
                <p className="data-empty">Export a copy of your chats or permanently clear all chat history.</p>
                <div className="data-actions">
                  <button className="button button--secondary" type="button" onClick={() => void exportChats(onNotifyError)}>
                    Export chats
                  </button>
                  <button
                    className="button button--danger"
                    type="button"
                    onClick={() =>
                      onRequestConfirmation({
                        title: 'Clear all chats?',
                        description: 'All conversations and their messages will be permanently deleted.',
                        confirmLabel: 'Clear all chats',
                        danger: true,
                        onConfirm: async () => {
                          try {
                            await onClearAllChats()
                            return true
                          } catch (error) {
                            onNotifyError(error instanceof Error ? error.message : 'Could not clear chat history.')
                            return false
                          }
                        },
                      })
                    }
                  >
                    Clear all chats
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </GlassModal>
  )
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  onChange,
}: {
  id: string
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="preference-row" htmlFor={id}>
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  )
}

async function exportChats(onError: (message: string) => void) {
  try {
    const conversations = await fetchConversations()
    const chats = await Promise.all(
      conversations.map(async (conversation) => {
        const detail = await fetchConversation(conversation.session_id)
        return detail
          ? {
              title: conversation.title || 'New conversation',
              created_at: detail.created_at,
              messages: detail.messages,
            }
          : null
      }),
    )
    const content = JSON.stringify(
      { exported_at: new Date().toISOString(), conversations: chats.filter(Boolean) },
      null,
      2,
    )
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `hava-chats-${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    URL.revokeObjectURL(url)
  } catch (error) {
    onError(error instanceof Error ? error.message : 'Could not export chats.')
  }
}
