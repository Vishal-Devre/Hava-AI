import { useCallback, useEffect, useRef, useState } from 'react'
import { AuthRequiredError, deleteDocument, fetchDocuments } from '../services/api'
import type { DocumentSummary } from '../types'
import { CloseIcon, DeleteIcon, FileIcon, RefreshIcon } from './Icons'
import { GlassModal } from './GlassPrimitives'
import './DocumentsDialog.css'

interface DocumentsDialogProps {
  open: boolean
  attachedDocumentIds: string[]
  onClose: () => void
  onError: (message: string) => void
  onAttachDocument: (document: DocumentSummary) => Promise<void>
  onDocumentDeleted: (document: DocumentSummary) => void
  onSelectUpload: (file: File) => void
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(value: string | null): string {
  if (!value) return 'Just now'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Recently uploaded'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function DocumentsDialog({
  open,
  attachedDocumentIds,
  onClose,
  onError,
  onAttachDocument,
  onDocumentDeleted,
  onSelectUpload,
}: DocumentsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [documents, setDocuments] = useState<DocumentSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [deleteCandidate, setDeleteCandidate] = useState<string | null>(null)

  const loadDocuments = useCallback(async () => {
    setLoading(true)
    setErrorMessage('')
    try {
      setDocuments(await fetchDocuments())
    } catch (error) {
      if (error instanceof AuthRequiredError) {
        setErrorMessage(error.message)
      } else {
        setErrorMessage(error instanceof Error ? error.message : 'Could not load documents.')
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      void loadDocuments()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open, loadDocuments])

  const handleUpload = async (file: File | undefined) => {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.pdf') || file.type !== 'application/pdf') {
      setErrorMessage('Select a PDF file to upload.')
      return
    }
    onSelectUpload(file)
    if (inputRef.current) inputRef.current.value = ''
    onClose()
  }

  const handleAttach = async (document: DocumentSummary) => {
    setBusy(true)
    setErrorMessage('')
    try {
      await onAttachDocument(document)
      setStatusMessage(`${document.filename} is attached to this conversation.`)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not attach this document.'
      setErrorMessage(message)
      if (!(error instanceof AuthRequiredError)) onError(message)
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (document: DocumentSummary) => {
    if (deleteCandidate !== document.id) {
      setDeleteCandidate(document.id)
      return
    }

    setBusy(true)
    setErrorMessage('')
    try {
      await deleteDocument(document.id)
      setDocuments((current) => current.filter((item) => item.id !== document.id))
      onDocumentDeleted(document)
      setDeleteCandidate(null)
      setStatusMessage(`${document.filename} was deleted.`)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not delete this document.'
      setErrorMessage(message)
      if (!(error instanceof AuthRequiredError)) onError(message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassModal
      ref={dialogRef}
      className="documents-dialog"
      aria-labelledby="documentsTitle"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose()
      }}
    >
      <header className="documents-dialog__header">
        <div>
          <p className="eyebrow">Knowledge base</p>
          <h2 id="documentsTitle">Your documents</h2>
        </div>
        <button className="icon-button" type="button" aria-label="Close documents" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      <div className="documents-dialog__body">
        <div className="documents-upload">
          <div className="documents-upload__copy">
            <FileIcon />
            <span>
              <strong>Add a PDF</strong>
              <small>We extract, chunk, and index its text for future search.</small>
            </span>
          </div>
          <input
            ref={inputRef}
            className="sr-only"
            type="file"
            accept=".pdf,application/pdf"
            aria-label="Choose a PDF to upload"
            disabled={busy}
            onChange={(event) => void handleUpload(event.currentTarget.files?.[0])}
          />
          <button
            className="button button--primary"
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? 'Working…' : 'Choose PDF'}
          </button>
        </div>

        {statusMessage && (
          <p className="documents-status" role="status">
            {busy && <span className="documents-progress" aria-hidden="true" />}
            {statusMessage}
          </p>
        )}
        {errorMessage && <p className="documents-error" role="alert">{errorMessage}</p>}

        <div className="documents-list-heading">
          <h3>Uploaded files</h3>
          <button
            className="icon-button"
            type="button"
            aria-label="Refresh documents"
            title="Refresh documents"
            disabled={loading || busy}
            onClick={() => void loadDocuments()}
          >
            <RefreshIcon />
          </button>
        </div>

        {loading ? (
          <p className="documents-empty" role="status">Loading documents…</p>
        ) : documents.length === 0 ? (
          <div className="documents-empty">
            <FileIcon />
            <p>No documents yet. Upload a PDF to get started.</p>
          </div>
        ) : (
          <ul className="documents-list">
            {documents.map((document) => (
              <li className="documents-item" key={document.id}>
                <FileIcon />
                <div className="documents-item__info">
                  <strong title={document.filename}>{document.filename}</strong>
                  <small>
                    {formatDate(document.created_at)} · {formatFileSize(document.file_size)}
                    {document.total_pages > 0 ? ` · ${document.total_pages} pages` : ''}
                  </small>
                </div>
                <span className={`documents-badge documents-badge--${document.processing_status}`}>
                  {document.processing_status}
                </span>
                <button
                  className="button documents-attach"
                  type="button"
                  disabled={
                    busy ||
                    document.processing_status !== 'completed' ||
                    attachedDocumentIds.includes(document.id)
                  }
                  onClick={() => void handleAttach(document)}
                >
                  {attachedDocumentIds.includes(document.id) ? 'Attached' : 'Attach'}
                </button>
                <button
                  className={`icon-button documents-delete${deleteCandidate === document.id ? ' is-confirming' : ''}`}
                  type="button"
                  aria-label={deleteCandidate === document.id ? `Confirm deletion of ${document.filename}` : `Delete ${document.filename}`}
                  title={deleteCandidate === document.id ? 'Click again to confirm' : 'Delete document'}
                  disabled={busy}
                  onBlur={() => {
                    if (deleteCandidate === document.id) setDeleteCandidate(null)
                  }}
                  onClick={() => void handleDelete(document)}
                >
                  {deleteCandidate === document.id ? 'Confirm' : <DeleteIcon />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </GlassModal>
  )
}
