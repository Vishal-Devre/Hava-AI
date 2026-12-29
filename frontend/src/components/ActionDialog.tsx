import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CloseIcon } from './Icons'
import { GlassInput, GlassModal } from './GlassPrimitives'
import './ActionDialog.css'

export interface ActionDialogConfig {
  title: string
  description?: string
  confirmLabel: string
  danger?: boolean
  showInput?: boolean
  inputValue?: string
  inputLabel?: string
  inputPlaceholder?: string
  inputMaxLength?: number
  confirmationText?: string
  onConfirm: (value: string) => Promise<boolean | void> | boolean | void
}

interface ActionDialogProps {
  config: ActionDialogConfig | null
  onClose: () => void
}

function ActionDialogBody({
  config,
  onClose,
}: {
  config: ActionDialogConfig
  onClose: () => void
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [value, setValue] = useState(config.inputValue || '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (config.showInput) {
      window.requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
  }, [config.showInput])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (
      config.showInput &&
      (!value.trim() || (config.confirmationText && value.trim() !== config.confirmationText))
    ) {
      inputRef.current?.focus()
      return
    }
    setBusy(true)
    try {
      const result = await config.onConfirm(value)
      if (result !== false) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="modal-dialog__form" onSubmit={handleSubmit}>
      <div className="modal-dialog__header">
        <h2 id="actionDialogTitle">{config.title}</h2>
        <button
          className="icon-button"
          type="button"
          aria-label="Close dialog"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>
      {config.description && (
        <p className="modal-dialog__description">{config.description}</p>
      )}
      {config.showInput && (
        <div className="field">
          <label htmlFor="actionDialogInput">{config.inputLabel || 'Title'}</label>
          <GlassInput
            ref={inputRef}
            id="actionDialogInput"
            type="text"
            maxLength={config.inputMaxLength ?? 80}
            autoComplete="off"
            placeholder={config.inputPlaceholder || 'Conversation title'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
      )}
      <div className="modal-dialog__actions">
        <button className="button button--secondary" type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          className={`button ${config.danger ? 'button--danger' : 'button--primary'}`}
          type="submit"
          disabled={
            busy ||
            Boolean(config.confirmationText && value.trim() !== config.confirmationText)
          }
        >
          {config.confirmLabel}
        </button>
      </div>
    </form>
  )
}

export function ActionDialog({ config, onClose }: ActionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (config && !dialog.open) {
      dialog.showModal()
    } else if (!config && dialog.open) {
      dialog.close()
    }
  }, [config])

  return (
    <GlassModal
      ref={dialogRef}
      className="modal-dialog"
      aria-labelledby="actionDialogTitle"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
    >
      {config && (
        <ActionDialogBody
          key={`${config.title}-${config.inputValue || ''}`}
          config={config}
          onClose={onClose}
        />
      )}
    </GlassModal>
  )
}
