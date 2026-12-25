import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Chip, EmptyState, Panel, Note, Disclosure } from './ui.jsx'

// The universal document panel (directive §7).
//
// It ingests files through the real ingestion engine, shows each document's
// honest support level and a preview, refuses unsupported formats with a
// clear reason, and never claims a capability its parser does not have.
// Ingested, referenceable documents are surfaced upward so they become @
// mention resources in the prompt composer — that is the document-aware
// generation link (directive §8): a referenced document's extracted text is
// the context, distinct from ingestion, understanding and generation.
//
// The ingestion engine is loaded lazily so its code splits into its own chunk
// and does not bloat the initial application bundle (directive §13).

let enginePromise = null
/** Load (and cache) the document engine as a separate chunk. */
function getEngine() {
  if (!enginePromise) enginePromise = import('../documents.js').catch(error => { enginePromise = null; throw error })
  return enginePromise
}

const supportTone = (support) => (support === 'full' ? 'ok' : support === 'metadata' ? 'info' : 'warn')

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

const EMPTY_DOCS = Object.freeze([])
let documentSequence = 0

export default function DocumentsPanel({ docs: initialDocs = EMPTY_DOCS, onDocsChange }) {
  const [docs, setDocs] = useState(initialDocs)
  const [engineReady, setEngineReady] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const reading = useRef(false), readers = useRef(new Set()), mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; for (const reader of readers.current) reader.abort() } }, [])
  const inputRef = useRef(null)

  // Load the engine in the background on mount.
  useEffect(() => {
    let alive = true
    getEngine().then(() => { if (alive) setEngineReady(true) }).catch(() => { if (alive) setError('The local document parser could not load. Retry an upload explicitly or reload this page.') })
    return () => { alive = false }
  }, [])

  // Controlled sync: if the parent passes a newer docs list, adopt it.
  useEffect(() => {
    if (initialDocs !== docs) setDocs(initialDocs)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDocs])

  const publish = useCallback((next) => {
    setDocs(next)
    onDocsChange?.(next)
  }, [onDocsChange])

  const ingestFiles = useCallback(async (fileList) => {
    if (reading.current) return
    const files = Array.from(fileList)
    if (!files.length) return
    if (files.length + docs.length > 20 || files.some(file => file.size > 10 * 1024 * 1024)
      || [...files, ...docs].reduce((sum, file) => sum + (file.size ?? 0), 0) > 50 * 1024 * 1024) {
      setError('Upload at most 20 files, 10 MiB per file and 50 MiB total. No files were read.'); return
    }
    reading.current = true; setBusy(true); setError('')
    try {
      const { ingestDocument } = await getEngine()
      const ingested = []
      for (const file of files) {
        if (!mounted.current) return
        const buffer = await new Promise((resolve, reject) => {
          const reader = new FileReader(); readers.current.add(reader)
          const finish = () => readers.current.delete(reader)
          reader.onload = () => { finish(); resolve(reader.result) }
          reader.onerror = reader.onabort = () => { finish(); reject(Error('A file could not be read. No new files were added.')) }
          reader.readAsArrayBuffer(file)
        })
        const doc = ingestDocument({ buffer: new Uint8Array(buffer), filename: file.name })
        documentSequence += 1
        ingested.push({ ...doc, id: `document-${globalThis.crypto?.randomUUID?.() ?? documentSequence}`, kind: file.type || doc.mime })
      }
      if (mounted.current) publish([...docs, ...ingested])
    } catch { if (mounted.current) setError('Document ingestion failed. No new files were added; existing documents are kept. Retry explicitly.') }
    finally { reading.current = false; if (mounted.current) setBusy(false) }
  }, [docs, publish])

  const onDrop = (event) => {
    event.preventDefault()
    setDragOver(false)
    if (event.dataTransfer?.files?.length) ingestFiles(event.dataTransfer.files)
  }

  const remove = (id) => publish(docs.filter((doc) => doc.id !== id))

  // Referenceable documents become @ mention resources.
  const referenceable = docs.filter((doc) => doc.text != null && doc.text.trim()).length

  return (
    <Panel
      title="Documents"
      eyebrow="Universal ingestion"
      actions={<button className="btn" type="button" disabled={busy} onClick={() => inputRef.current?.click()}>Upload</button>}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        disabled={busy}
        className="prompt-file-input"
        onChange={(event) => { if (event.target.files?.length) ingestFiles(event.target.files); event.target.value = '' }}
        aria-hidden="true"
        tabIndex={-1}
      />
      <div
        className={`documents-drop${dragOver ? ' over' : ''}`}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click() }}
      >
        <strong>Drop files or click to upload</strong>
        <span className="small muted">{engineReady ? 'Identified by content, parsed where a parser exists, never overwritten.' : 'Preparing ingestion…'}</span>
      </div>

      <Note terse="Stays in this browser. Uploading is not permission to send." label="Details" detail="Files stay in this browser until you explicitly reference extracted text in a request. Limits: 20 files, 10 MiB each, 50 MiB total. Uploading is not permission to send context." />
      {busy ? <p role="status">Reading documents locally…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {docs.length ? (
        <>
          <div className="row" style={{ margin: '10px 0', flexWrap: 'wrap' }}>
            <Chip tone="info">{docs.length} files</Chip>
            <Chip tone="ok">{referenceable} referenceable</Chip>
            <Chip tone="warn">{docs.length - referenceable} metadata / unsupported</Chip>
          </div>
          <div className="documents-list">
            {docs.map((doc) => (
              <article className="document-item" key={doc.id} data-support={doc.support}>
                <div className="row between">
                  <div className="row" style={{ gap: 8 }}>
                    <strong>{doc.filename}</strong>
                    <Chip tone={supportTone(doc.support)} dot={false}>{doc.label}</Chip>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <small className="muted">{formatBytes(doc.size)}</small>
                    <button className="btn ghost small" type="button" disabled={busy} onClick={() => remove(doc.id)}>Remove</button>
                  </div>
                </div>
                <div className="row small muted" style={{ gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                  <span>{doc.mime}</span>
                  {doc.dimensions ? <span>· {doc.dimensions.width}×{doc.dimensions.height}px</span> : null}
                </div>
                {doc.warnings?.map((warning, i) => <p key={i} className="small" style={{ color: 'var(--coral-strong)', margin: '4px 0 0' }}>{warning}</p>)}
                {doc.text != null ? (
                  <p className="small document-preview">{(doc.text.replace(/\s+/g, ' ').trim().slice(0, 240) || '(empty)')}{doc.text.replace(/\s+/g, ' ').trim().length > 240 ? '…' : ''}</p>
                ) : null}
                {doc.support === 'full' && doc.text != null && doc.text.trim() ? (
                  <p className="small" style={{ color: 'var(--accent-strong)', margin: '4px 0 0' }}>Referenceable — use @{doc.filename.replace(/\.[^.]+$/, '')} in a prompt.</p>
                ) : null}
              </article>
            ))}
          </div>
        </>
      ) : (
        <EmptyState title="No documents yet">Upload a file to ingest it. Supported formats are parsed; others are identified and reported honestly.</EmptyState>
      )}
    </Panel>
  )
}
