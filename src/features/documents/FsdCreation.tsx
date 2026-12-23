import { useEffect, useRef, useState } from 'react'
import { Download, FileText, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { announceGeneratedDocument } from './documentDrive'
import DocumentReset from './DocumentReset'
import { useDocumentOperation } from './useDocumentOperation'
import type { Client, Project } from '../../shared/types'
import { isClosedProject } from '../tasks/lifecycle'
import { documentOutputName, suggestedDocumentStem } from './documentFilename'
import {
  acknowledgementSection,
  assembleFsdDocument,
  emptyFsdDraft,
  FSD_APP_SECTIONS,
  FSD_DETAIL_LEVELS,
  FSD_FOCUS,
  FSD_GROUP_HEADINGS,
  FSD_LIMITS,
  FSD_NOTICE,
  FSD_REQUIRED_DETAILS,
  FSD_SOURCE_KINDS,
  FSD_TEMPLATE_NAME,
  functionalContext,
  fsdReference,
  fsdSectionTitle,
  historySection,
  isProposed,
  plannedFeatureNames,
  sectionText,
  withFeatureRewritten,
  withOpenItems,
  type FsdBlock,
  type FsdCoreResult,
  type FsdDetails,
  type FsdDocument,
  type FsdDraft,
  type FsdDetailLevel,
  type FsdFeatureResult,
  type FsdOpenItem,
  type FsdSection,
  type FsdSource,
  type FsdSourceKind,
} from './fsd-model'
import { readFsdSource } from './fsd-sources'
import { APP_LABEL } from '../../shared/version'
import './fsd.css'
import DocumentProcessingPanel from './DocumentProcessingPanel'
import { requestJson } from '../../shared/http'

type Provider = { enabled: boolean; name?: string; model?: string }
type Stage = 'reading' | 'core' | 'features' | 'export'

const STORAGE_PREFIX = 'ba-fsd-v2:'
/** Features are written a few at a time, so a long document finishes sooner without flooding the provider. */
const FEATURE_CONCURRENCY = 3

const request = <T,>(path: string, body?: unknown, signal?: AbortSignal) =>
  requestJson<T>(`/api/documents/fsd/${path}`, {
    body: body || undefined,
    signal,
    fallback: 'The FSD request failed. Your inputs are kept.',
  })

function nextSourceId(sources: FsdSource[]) {
  const top = Math.max(0, ...sources.map(s => Number(s.id.replace(/^SRC-/, '')) || 0))
  return `SRC-${String(top + 1).padStart(3, '0')}`
}
const totalChars = (sources: FsdSource[]) => sources.reduce((sum, s) => sum + s.text.length, 0)
const DETAIL_LABELS: Record<string, string> = {
  client: 'Client',
  feature: 'Document title',
  product: 'Product',
  version: 'Revision',
  date: 'Document date',
  author: 'Prepared by',
}

function loadDraft(key: string): FsdDraft {
  try {
    sessionStorage.removeItem(key.replace(STORAGE_PREFIX, 'ba-fsd-v1:'))
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
    if (saved?.details && Array.isArray(saved.sources)) {
      const empty = emptyFsdDraft()
      return { ...empty, ...saved, details: { ...empty.details, ...saved.details } }
    }
  } catch {
    /* A blocked or damaged store starts a fresh draft. */
  }
  return emptyFsdDraft()
}

/** Runs the jobs a few at a time and returns their results in order. */
async function inBatches<T>(count: number, run: (index: number) => Promise<T>) {
  const results: T[] = new Array(count)
  let next = 0
  const worker = async () => {
    while (next < count) {
      const index = next++
      results[index] = await run(index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(FEATURE_CONCURRENCY, count) }, worker))
  return results
}

export default function FsdCreation({
  clients,
  projects,
  canGenerate,
  templateReady,
  draftKey,
  active,
}: {
  clients: Client[]
  projects: Project[]
  canGenerate: boolean
  templateReady: boolean
  draftKey: string
  active: boolean
}) {
  const storageKey = `${STORAGE_PREFIX}${draftKey}`
  const [draft, setDraft] = useState<FsdDraft>(() => loadDraft(storageKey))
  const [provider, setProvider] = useState<Provider | null>(null)
  const [providerError, setProviderError] = useState('')
  const [busy, setBusy] = useState('')
  const [stage, setStage] = useState<Stage>('reading')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saveError, setSaveError] = useState('')
  const [uploadKind, setUploadKind] = useState<FsdSourceKind>('BRD')
  const [editing, setEditing] = useState(false)
  const [rewriting, setRewriting] = useState('')
  const operation = useDocumentOperation()
  const fileInput = useRef<HTMLInputElement>(null)
  const draftRef = useRef(draft)
  const retry = useRef<() => void>(() => {})
  draftRef.current = draft

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(draft))
      setSaveError('')
    } catch {
      setSaveError('Browser storage is full or blocked. Your draft stays while this page is open.')
    }
  }, [draft, storageKey])

  useEffect(() => {
    if (!active) return
    let alive = true
    request<Provider>('provider')
      .then(value => {
        if (!alive) return
        setProvider(value)
        setProviderError('')
      })
      .catch(e => {
        if (!alive) return
        setProvider(null)
        setProviderError(e.message)
      })
    return () => {
      alive = false
    }
  }, [active])

  // "Use in FSD Creator" on the BRD page hands its output over through session storage.
  useEffect(() => {
    if (!active) return
    const handoffKey = `ba-brd-handoff:${draftKey}`
    let raw = ''
    try {
      raw = sessionStorage.getItem(handoffKey) || ''
    } catch {
      return
    }
    if (!raw) return
    try {
      const handoff = JSON.parse(raw) as { name?: string; text?: string; reference?: string }
      const text = String(handoff.text || '').trim()
      if (!text) throw new Error('The BRD handoff did not contain any text.')
      const current = draftRef.current
      if (!current.sources.some(s => s.kind === 'BRD' && s.text === text)) {
        if (
          current.sources.length >= FSD_LIMITS.sources ||
          totalChars(current.sources) + text.length > FSD_LIMITS.totalChars
        )
          throw new Error('The BRD would exceed the source limit. Remove a source and use “Use in FSD Creator” again.')
        const source: FsdSource = {
          id: nextSourceId(current.sources),
          name: String(handoff.name || handoff.reference || 'BRD Creator output').slice(0, 200),
          kind: 'BRD',
          text,
        }
        setDraft(d => ({ ...d, sources: [...d.sources, source], revision: d.revision + 1 }))
      }
      sessionStorage.removeItem(handoffKey)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the BRD Creator output.')
    }
  }, [active, draftKey])

  useEffect(() => {
    const preventLoss = (e: BeforeUnloadEvent) => {
      if (busy) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', preventLoss)
    return () => window.removeEventListener('beforeunload', preventLoss)
  }, [busy])

  /** Changes to inputs move the revision on; a document written from older inputs is flagged, not discarded. */
  const patch = (values: Partial<FsdDraft>, content = true) =>
    setDraft(d => ({ ...d, ...values, revision: content ? d.revision + 1 : d.revision }))
  const detail = (key: keyof FsdDetails, value: string) => patch({ details: { ...draft.details, [key]: value } })
  const editSource = (id: string, values: Partial<FsdSource>) =>
    patch({ sources: draft.sources.map(s => (s.id === id ? { ...s, ...values } : s)) })

  const suggestedFileName = suggestedDocumentStem('FSD', draft.details.client, draft.projectName)
  const fileName = draft.fileNameOverride ?? suggestedFileName
  const focus = FSD_FOCUS.find(f => f.id === draft.focusId) || FSD_FOCUS[0]
  const featureNames = plannedFeatureNames(draft.featureNames)
  const chars = totalChars(draft.sources)
  const missing = [
    ...FSD_REQUIRED_DETAILS.filter(key => !draft.details[key].trim()).map(key => `Enter ${DETAIL_LABELS[key]}`),
    ...(draft.sources.some(s => s.text.trim()) ? [] : ['Add a BRD, notes or pasted requirements']),
    ...(chars > FSD_LIMITS.totalChars ? [`Sources are over ${FSD_LIMITS.totalChars.toLocaleString()} characters`] : []),
    ...(draft.pasteText.trim() ? ['Add or clear the pasted text'] : []),
  ]
  const stale = Boolean(draft.document) && draft.documentRevision !== draft.revision
  const writeInput = (d: FsdDraft) => ({
    details: d.details,
    sources: d.sources.filter(s => s.text.trim()),
    focus: (FSD_FOCUS.find(f => f.id === d.focusId) || FSD_FOCUS[0]).instructions,
    instructions: d.instructions,
    featureNames: plannedFeatureNames(d.featureNames),
    detail: d.detail,
  })

  async function addFiles(files: File[]) {
    if (!files.length || busy) return
    const job = operation.begin()
    setStage('reading')
    setError('')
    setNotice('')
    const added: FsdSource[] = []
    const failed: string[] = []
    try {
      for (const file of files) {
        const current = [...draftRef.current.sources, ...added]
        if (current.length >= FSD_LIMITS.sources) {
          failed.push(`${file.name}: the ${FSD_LIMITS.sources}-source limit is reached.`)
          continue
        }
        setBusy(`Reading ${file.name}…`)
        try {
          const text = await readFsdSource(file, message => job.isCurrent() && setBusy(message))
          if (!job.isCurrent()) return
          if (totalChars(current) + text.length > FSD_LIMITS.totalChars) {
            failed.push(
              `${file.name}: all sources together would pass ${FSD_LIMITS.totalChars.toLocaleString()} characters.`,
            )
            continue
          }
          added.push({ id: nextSourceId(current), name: file.name, kind: uploadKind, text })
        } catch (e) {
          failed.push(e instanceof Error ? e.message : `${file.name} could not be read.`)
        }
      }
      if (added.length) setDraft(d => ({ ...d, sources: [...d.sources, ...added], revision: d.revision + 1 }))
      if (failed.length) {
        retry.current = () => fileInput.current?.click()
        setError(failed.join(' '))
      }
    } finally {
      if (job.isCurrent()) setBusy('')
    }
  }

  function addPaste() {
    const text = draft.pasteText.trim()
    if (!text || busy) return
    if (draft.sources.length >= FSD_LIMITS.sources) return setError(`Use up to ${FSD_LIMITS.sources} sources.`)
    if (chars + text.length > FSD_LIMITS.totalChars)
      return setError(`All sources together would pass ${FSD_LIMITS.totalChars.toLocaleString()} characters.`)
    const source: FsdSource = {
      id: nextSourceId(draft.sources),
      name: draft.pasteName.trim() || `${draft.pasteKind} ${draft.sources.length + 1}`,
      kind: draft.pasteKind,
      text,
    }
    patch({ sources: [...draft.sources, source], pasteText: '', pasteName: '' })
    setError('')
  }

  async function writeFeature(
    input: ReturnType<typeof writeInput>,
    core: Pick<FsdCoreResult, 'features' | 'sections'> & { openItems: Omit<FsdOpenItem, 'id'>[] },
    index: number,
    signal: AbortSignal,
  ) {
    // Each feature sees what is already written, so it refers to it instead of repeating it.
    const body = {
      ...input,
      plan: core.features,
      index,
      functional: functionalContext(core.sections),
      reference: sectionText(core.sections, 'reference'),
      raised: core.openItems.filter(item => !item.section.startsWith(`5.${index + 1} `)).map(item => item.question),
    }
    try {
      return await request<FsdFeatureResult>('feature', body, signal)
    } catch (e) {
      if (signal.aborted) throw e
      // One quiet retry: a busy provider usually answers the second time.
      return await request<FsdFeatureResult>('feature', body, signal)
    }
  }

  /** Open items from every step, merged into one short list. If the merge fails, the full list stays. */
  async function mergeOpenItems(document: FsdDocument, details: FsdDetails, signal: AbortSignal) {
    if (document.openItems.length < 2) return document
    setBusy('Merging open items…')
    try {
      const { items } = await request<{ items: Omit<FsdOpenItem, 'id'>[] }>(
        'open-items',
        { details, items: document.openItems.map(({ section, question }) => ({ section, question })) },
        signal,
      )
      return items.length ? withOpenItems(document, items) : document
    } catch (e) {
      if (signal.aborted) throw e
      return document
    }
  }

  async function generate() {
    if (busy || missing.length) return
    const job = operation.begin()
    const snapshot = draftRef.current
    const input = writeInput(snapshot)
    retry.current = () => void generate()
    setError('')
    setNotice('')
    setEditing(false)
    setStage('core')
    setBusy('Reading every source and writing the shared sections…')
    try {
      const core = await request<FsdCoreResult>('core', input, job.signal)
      if (!job.isCurrent()) return
      setProvider({ enabled: true, name: core.provider, model: core.model })
      setStage('features')
      let done = 0
      setBusy(`Writing ${core.features.length} feature section${core.features.length === 1 ? '' : 's'}…`)
      const features = await inBatches(core.features.length, async index => {
        const plan = core.features[index]
        try {
          const result = await writeFeature(input, core, index, job.signal)
          return { plan, result }
        } catch (e) {
          if (job.signal.aborted) throw e
          return { plan, error: e instanceof Error ? e.message : 'the AI did not answer' }
        } finally {
          done++
          if (job.isCurrent()) setBusy(`Written ${done} of ${core.features.length} feature sections…`)
        }
      })
      if (!job.isCurrent()) return
      let document = assembleFsdDocument(snapshot.details, input.sources, core, features)
      document = await mergeOpenItems(document, snapshot.details, job.signal)
      if (!job.isCurrent()) return
      setDraft(d => ({ ...d, document, documentRevision: snapshot.revision }))
      if (document.failedFeatures.length)
        setNotice(
          `Written, except ${document.failedFeatures.join(', ')}. Use Rewrite on ${document.failedFeatures.length === 1 ? 'that section' : 'those sections'} to try again.`,
        )
    } catch (e) {
      if (job.isCurrent()) setError(e instanceof Error ? e.message : 'The FSD could not be written.')
    } finally {
      if (job.isCurrent()) setBusy('')
    }
  }

  async function rewriteFeature(section: FsdSection) {
    const current = draftRef.current
    const document = current.document
    if (busy || !document) return
    const index = Number(section.id.replace('feature-', '')) - 1
    const job = operation.begin()
    retry.current = () => void rewriteFeature(section)
    setError('')
    setRewriting(section.id)
    setStage('features')
    setBusy(`Rewriting ${section.number} ${section.title}…`)
    try {
      const result = await writeFeature(writeInput(current), document, index, job.signal)
      if (!job.isCurrent()) return
      setDraft(d => (d.document ? { ...d, document: withFeatureRewritten(d.document, index, result) } : d))
      setNotice('')
    } catch (e) {
      if (job.isCurrent()) setError(e instanceof Error ? e.message : 'The section could not be rewritten.')
    } finally {
      if (job.isCurrent()) {
        setBusy('')
        setRewriting('')
      }
    }
  }

  async function exportFsd() {
    const document = draft.document
    if (!document || busy || !templateReady) return
    const job = operation.begin()
    retry.current = () => void exportFsd()
    setError('')
    setStage('export')
    setBusy('Preparing the Word document…')
    try {
      // Cover details are taken as they are now, so a corrected name or date needs no rewrite.
      const sections = document.sections.map(s =>
        s.id === 'history'
          ? historySection(draft.details)
          : s.id === 'acknowledgement'
            ? acknowledgementSection(draft.details)
            : s,
      )
      const result = await request<{ fileData: string; fileName: string; mimeType: string }>(
        'export',
        { details: draft.details, sections, fileName: documentOutputName(fileName, 'docx', suggestedFileName) },
        job.signal,
      )
      if (!job.isCurrent()) return
      const bytes = Uint8Array.from(atob(result.fileData), c => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType }))
      const a = window.document.createElement('a')
      a.href = url
      a.download = result.fileName
      window.document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      announceGeneratedDocument('fsd', result)
    } catch (e) {
      if (job.isCurrent()) setError(e instanceof Error ? e.message : 'The Word document could not be made.')
    } finally {
      if (job.isCurrent()) setBusy('')
    }
  }

  function reset() {
    operation.cancel()
    try {
      sessionStorage.removeItem(storageKey)
    } catch {
      /* The save effect reports storage problems. */
    }
    if (fileInput.current) fileInput.current.value = ''
    setDraft(emptyFsdDraft())
    setBusy('')
    setError('')
    setNotice('')
    setEditing(false)
    setRewriting('')
    setStage('reading')
  }

  function editBlock(sectionId: string, blockIndex: number, next: FsdBlock) {
    setDraft(d =>
      d.document
        ? {
            ...d,
            document: {
              ...d.document,
              sections: d.document.sections.map(s =>
                s.id === sectionId ? { ...s, blocks: s.blocks.map((b, i) => (i === blockIndex ? next : b)) } : s,
              ),
            },
          }
        : d,
    )
  }

  const detailsField = (key: keyof FsdDetails, label: string, type = 'text', required = false) => (
    <label key={key}>
      {label}
      {required ? ' *' : ''}
      <input type={type} maxLength={180} value={draft.details[key]} onChange={e => detail(key, e.target.value)} />
    </label>
  )
  const stages =
    stage === 'export'
      ? ['Checking the document', 'Applying the template', 'Making the Word file']
      : ['Reading sources', 'Writing shared sections', 'Writing feature sections', 'Ready to review']
  const activeStage = stage === 'reading' ? 0 : stage === 'core' ? 1 : stage === 'features' ? 2 : 1

  return (
    <div className="fsd-creator">
      <div className="fsd-topline">
        <div>
          <span className="fsd-eyebrow">DOCUMENT CREATION</span>
          <h2>FSD Document Creator</h2>
          <p>Add your sources and get a complete specification. Anything the sources leave out is marked TBD.</p>
        </div>
        <span className="fsd-template-badge">
          <FileText size={16} />
          {templateReady ? FSD_TEMPLATE_NAME : 'Template required'}
        </span>
      </div>
      <DocumentReset label="FSD" onReset={reset} disabled={!canGenerate} />
      <div className="fsd-status">
        <span>
          {provider?.enabled
            ? `Document Agent: ${provider.name} · ${provider.model}`
            : providerError ||
              'The Document Agent isn’t available for this account. Internal Admin sets up AI and turns it on for each account.'}
        </span>
        <span>
          {saveError ? 'Draft held in this page' : 'Draft kept in this browser tab'} · App v{APP_LABEL}
        </span>
      </div>
      {saveError && (
        <p className="fsd-warning" role="status">
          {saveError}
        </p>
      )}
      <DocumentProcessingPanel
        state={error ? 'error' : busy ? 'working' : 'idle'}
        title={error ? 'Something went wrong' : busy}
        detail={
          error ||
          (stage === 'core'
            ? 'Every source is read in full. Long sources can take a few minutes.'
            : stage === 'features'
              ? 'Each feature is written with every source in view.'
              : '')
        }
        stages={stages}
        activeStage={activeStage}
        onRetry={error ? () => retry.current() : undefined}
      />
      <fieldset disabled={!canGenerate || Boolean(busy)} className="fsd-fieldset">
        <div className="fsd-columns">
          <div className="fsd-input-column">
            <section className="fsd-card">
              <h3>1. Document details</h3>
              <div className="fsd-fields">
                <label>
                  Client *
                  <input
                    list={`fsd-clients-${draftKey}`}
                    value={draft.details.client}
                    maxLength={180}
                    onChange={e => detail('client', e.target.value)}
                  />
                  <datalist id={`fsd-clients-${draftKey}`}>
                    {[...clients]
                      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
                      .map(c => (
                        <option key={c.id} value={c.name} />
                      ))}
                  </datalist>
                </label>
                <label>
                  Project name (filename)
                  <input
                    list={`fsd-projects-${draftKey}`}
                    value={draft.projectName || ''}
                    maxLength={180}
                    onChange={e => patch({ projectName: e.target.value }, false)}
                    placeholder="Choose a project or enter its name"
                  />
                  <datalist id={`fsd-projects-${draftKey}`}>
                    {projects
                      .filter(p => !isClosedProject(p))
                      .map(p => (
                        <option key={p.id} value={p.name} />
                      ))}
                  </datalist>
                </label>
                {detailsField('feature', 'Document title', 'text', true)}
                {detailsField('product', 'Product', 'text', true)}
                {detailsField('author', 'Prepared by', 'text', true)}
                {detailsField('date', 'Document date', 'date', true)}
                {detailsField('version', 'Revision', 'text', true)}
                <label className="fsd-full">
                  Document reference
                  <input
                    value={draft.details.reference}
                    maxLength={180}
                    placeholder={fsdReference(draft.details)}
                    onChange={e => detail('reference', e.target.value)}
                  />
                </label>
                <label className="fsd-full">
                  Filename (without .docx)
                  <input
                    aria-label="FSD filename"
                    value={fileName}
                    maxLength={150}
                    onChange={e => patch({ fileNameOverride: e.target.value }, false)}
                    onBlur={() => {
                      if (!draft.fileNameOverride?.trim()) patch({ fileNameOverride: undefined }, false)
                    }}
                  />
                  <small>Download: {documentOutputName(fileName, 'docx', suggestedFileName)}</small>
                </label>
              </div>
              <details>
                <summary>Signatories</summary>
                <p>Signature and date lines stay blank for approval.</p>
                <div className="fsd-fields">
                  {detailsField('irippleBA', 'iRipple Business Analyst')}
                  {detailsField('iripplePM', 'iRipple Project Manager')}
                  {detailsField('clientName1', 'Client signatory 1')}
                  {detailsField('clientTitle1', 'Position 1')}
                  {detailsField('clientName2', 'Client signatory 2')}
                  {detailsField('clientTitle2', 'Position 2')}
                </div>
              </details>
            </section>
            <section className="fsd-card">
              <h3>2. Sources</h3>
              <label>
                Add files as
                <select value={uploadKind} onChange={e => setUploadKind(e.target.value as FsdSourceKind)}>
                  {FSD_SOURCE_KINDS.map(k => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label className="fsd-dropzone">
                <Plus size={26} />
                <strong>Add the BRD, specifications, samples or screenshots</strong>
                <span>PDF, DOCX, XLSX, TXT, MD, CSV, JSON or images · 10 MB each</span>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  accept=".pdf,.docx,.xlsx,.xlsm,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff"
                  onChange={e => {
                    const files = Array.from(e.target.files || []) as File[]
                    e.target.value = ''
                    void addFiles(files)
                  }}
                />
              </label>
              <small>
                {draft.sources.length} of {FSD_LIMITS.sources} sources · {chars.toLocaleString()} of{' '}
                {FSD_LIMITS.totalChars.toLocaleString()} characters. Every source is sent whole to the Document Agent.
                Scans and screenshots are read with English OCR, so check their text below.
              </small>
              {draft.sources.some(s => s.text.includes('[Extraction warning:')) && (
                <div className="fsd-alert">
                  Some sources were read with OCR. Open them and correct the text where it differs from the original.
                </div>
              )}
              <div className="fsd-source-list">
                {draft.sources.map(source => (
                  <details key={source.id}>
                    <summary>
                      <FileText size={15} />
                      <span>
                        {source.id} · {source.name}
                      </span>
                      <small>
                        {source.kind} · {source.text.length.toLocaleString()} characters
                        {!source.text.trim() && ' · no text'}
                      </small>
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`Remove ${source.name}`}
                        onClick={e => {
                          e.preventDefault()
                          e.stopPropagation()
                          patch({ sources: draft.sources.filter(s => s.id !== source.id) })
                        }}
                      >
                        <Trash2 size={14} />
                        Remove
                      </button>
                    </summary>
                    <div className="fsd-source-actions">
                      <label>
                        Name
                        <input
                          value={source.name}
                          maxLength={200}
                          onChange={e => editSource(source.id, { name: e.target.value })}
                        />
                      </label>
                      <label>
                        Type
                        <select
                          value={source.kind}
                          onChange={e => editSource(source.id, { kind: e.target.value as FsdSourceKind })}
                        >
                          {FSD_SOURCE_KINDS.map(k => (
                            <option key={k}>{k}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label>
                      Extracted text (correct it here if needed)
                      <textarea
                        rows={10}
                        maxLength={FSD_LIMITS.sourceChars}
                        value={source.text}
                        onChange={e => editSource(source.id, { text: e.target.value })}
                      />
                    </label>
                  </details>
                ))}
              </div>
              <details className="fsd-paste" open={!draft.sources.length}>
                <summary>Paste notes, answers or requirements</summary>
                <div className="fsd-fields">
                  <label>
                    Source name
                    <input
                      value={draft.pasteName}
                      maxLength={200}
                      placeholder="Client answers — 21 Dec"
                      onChange={e => patch({ pasteName: e.target.value }, false)}
                    />
                  </label>
                  <label>
                    Type
                    <select
                      value={draft.pasteKind}
                      onChange={e => patch({ pasteKind: e.target.value as FsdSourceKind }, false)}
                    >
                      {FSD_SOURCE_KINDS.map(k => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <textarea
                  aria-label="Pasted requirements"
                  placeholder="Paste the text here…"
                  rows={6}
                  maxLength={FSD_LIMITS.sourceChars}
                  value={draft.pasteText}
                  onChange={e => patch({ pasteText: e.target.value }, false)}
                />
                <button type="button" className="secondary" disabled={!draft.pasteText.trim()} onClick={addPaste}>
                  <Plus size={15} />
                  Add to sources
                </button>
              </details>
            </section>
          </div>
          <div className="fsd-controls-column">
            <section className="fsd-card">
              <h3>3. How to write it</h3>
              <label>
                Length
                <select value={draft.detail} onChange={e => patch({ detail: e.target.value as FsdDetailLevel })}>
                  {FSD_DETAIL_LEVELS.map(level => (
                    <option key={level.id} value={level.id}>
                      {level.name}
                    </option>
                  ))}
                </select>
                <small>{FSD_DETAIL_LEVELS.find(level => level.id === draft.detail)?.hint}</small>
              </label>
              <label>
                Writing focus
                <select value={draft.focusId} onChange={e => patch({ focusId: e.target.value })}>
                  {FSD_FOCUS.map(f => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <small>{focus.instructions}</small>
              </label>
              <label>
                Features for section 5 (optional, one per line)
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={draft.featureNames}
                  placeholder={
                    'Leave blank to let the AI choose from the sources, e.g.\nCard sale through the ECR terminal\nQR payment'
                  }
                  onChange={e => patch({ featureNames: e.target.value })}
                />
              </label>
              <label>
                Extra instructions (optional)
                <textarea
                  rows={5}
                  maxLength={FSD_LIMITS.instructions}
                  value={draft.instructions}
                  placeholder="Terminology, emphasis, what to cover in more depth…"
                  onChange={e => patch({ instructions: e.target.value })}
                />
              </label>
            </section>
            <section className="fsd-card fsd-generate-card">
              <h3>4. Generate</h3>
              <p>
                The FSD is written from every source in full: shared sections first, then one section per feature.
                Missing facts become TBD and are listed under Open Items.
              </p>
              {missing.length > 0 && (
                <div className="fsd-preview-prerequisites" role="status">
                  <strong>Before generating:</strong>
                  <ul>
                    {missing.map(item => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              <button
                type="button"
                className="primary fsd-primary"
                disabled={missing.length > 0 || !provider?.enabled}
                onClick={() => void generate()}
              >
                <Sparkles size={16} />
                {draft.document ? 'Generate again' : 'Generate FSD'}
              </button>
              {featureNames.length > 0 && (
                <small>
                  Section 5 will have {featureNames.length} feature{featureNames.length === 1 ? '' : 's'}:{' '}
                  {featureNames.join(', ')}.
                </small>
              )}
            </section>
          </div>
        </div>
      </fieldset>
      {notice && (
        <p className="fsd-warning" role="status">
          {notice}
        </p>
      )}
      {draft.document && (
        <FsdPreview
          document={draft.document}
          details={draft.details}
          stale={stale}
          editing={editing}
          busy={Boolean(busy)}
          canEdit={canGenerate}
          rewriting={rewriting}
          templateReady={templateReady}
          onToggleEdit={() => setEditing(v => !v)}
          onEdit={editBlock}
          onRewrite={section => void rewriteFeature(section)}
          onExport={() => void exportFsd()}
        />
      )}
    </div>
  )
}

function FsdPreview({
  document,
  details,
  stale,
  editing,
  busy,
  canEdit,
  rewriting,
  templateReady,
  onToggleEdit,
  onEdit,
  onRewrite,
  onExport,
}: {
  document: FsdDocument
  details: FsdDetails
  stale: boolean
  editing: boolean
  busy: boolean
  canEdit: boolean
  rewriting: string
  templateReady: boolean
  onToggleEdit: () => void
  onEdit: (sectionId: string, blockIndex: number, next: FsdBlock) => void
  onRewrite: (section: FsdSection) => void
  onExport: () => void
}) {
  const tbd = document.sections.reduce(
    (sum, s) => sum + s.blocks.reduce((n, b) => n + (JSON.stringify(b).match(/\bTBD\b/g)?.length || 0), 0),
    0,
  )
  return (
    <section className="fsd-preview-panel">
      <div className="fsd-preview-toolbar">
        <div>
          <h3>FSD preview</h3>
          <small>
            {document.provider} · {document.model} · {new Date(document.generatedAt).toLocaleString()} ·{' '}
            {document.openItems.length} open item{document.openItems.length === 1 ? '' : 's'} · {tbd} TBD
          </small>
        </div>
        <div className="fsd-preview-actions">
          <button type="button" className="secondary" disabled={busy || !canEdit} onClick={onToggleEdit}>
            <Pencil size={14} />
            {editing ? 'Finish editing' : 'Edit text'}
          </button>
          <button type="button" className="primary" disabled={busy || !canEdit || !templateReady} onClick={onExport}>
            <Download size={16} />
            Download .docx
          </button>
        </div>
      </div>
      {stale && (
        <p className="fsd-warning" role="status">
          Sources or settings changed after this draft. Generate again to include the changes, or download it as it is.
        </p>
      )}
      {!templateReady && (
        <p className="fsd-warning">
          An Administrator must set up the FSD template in Settings → Templates to download.
        </p>
      )}
      <div className="fsd-paper">
        <div className="fsd-paper-header">
          <strong>iRipple</strong>
          <b>FEATURE SPECIFICATION DOCUMENT</b>
          <small>
            Document Version:
            <br />
            {fsdReference(details)}
          </small>
        </div>
        <div className="fsd-cover">
          <h2>{details.product}</h2>
          <h2>{details.feature}</h2>
          <p>Agreed and Approved by:</p>
          <div className="fsd-signatories">
            <div>
              <b>IRIPPLE, INC.</b>
              <p>{details.irippleBA || 'Name'} — Business Analyst</p>
              <p>{details.iripplePM || 'Name'} — Project Manager</p>
            </div>
            <div>
              <b>{details.client}</b>
              <p>
                {details.clientName1 || 'Name'} — {details.clientTitle1 || 'Position'}
              </p>
              <p>
                {details.clientName2 || 'Name'} — {details.clientTitle2 || 'Position'}
              </p>
            </div>
          </div>
        </div>
        <details>
          <summary>Proprietary Data Notice</summary>
          <p className="fsd-preserve">{FSD_NOTICE}</p>
        </details>
        <details>
          <summary>Table of Contents</summary>
          {document.sections.map(s => (
            <p key={s.id}>{fsdSectionTitle(s)}</p>
          ))}
        </details>
        {document.sections.map(section => (
          <section className="fsd-preview-section" key={section.id}>
            {FSD_GROUP_HEADINGS[section.id] && <h2>{FSD_GROUP_HEADINGS[section.id]}</h2>}
            <div className="fsd-section-head">
              <h3>{fsdSectionTitle(section)}</h3>
              {section.id.startsWith('feature-') && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || !canEdit}
                  onClick={() => onRewrite(section)}
                >
                  <RefreshCw size={14} className={rewriting === section.id ? 'fsd-spin' : ''} />
                  {rewriting === section.id ? 'Rewriting…' : 'Rewrite'}
                </button>
              )}
            </div>
            {section.blocks.map((block, bi) => (
              <PreviewBlock
                key={bi}
                block={block}
                label={`${section.number} ${section.title}`}
                editing={editing && !FSD_APP_SECTIONS.has(section.id)}
                onChange={next => onEdit(section.id, bi, next)}
              />
            ))}
          </section>
        ))}
      </div>
    </section>
  )
}

const marked = (text: string) =>
  `fsd-preserve${isProposed(text) ? ' fsd-proposed' : ''}${/^\s*TBD\b/.test(text) ? ' fsd-tbd' : ''}`

function PreviewBlock({
  block,
  label,
  editing,
  onChange,
}: {
  block: FsdBlock
  label: string
  editing: boolean
  onChange: (next: FsdBlock) => void
}) {
  if (block.type === 'heading')
    return editing ? (
      <input
        className="fsd-heading-input"
        aria-label={`${label} heading`}
        value={block.text}
        onChange={e => onChange({ ...block, text: e.target.value })}
      />
    ) : (
      <h4>{block.text}</h4>
    )
  if (block.type === 'paragraph')
    return editing ? (
      <textarea
        aria-label={label}
        rows={Math.min(20, Math.max(3, block.text.split('\n').length + 1))}
        value={block.text}
        onChange={e => onChange({ ...block, text: e.target.value })}
      />
    ) : (
      <p className={marked(block.text)}>{block.text}</p>
    )
  if (block.type === 'list') {
    if (editing)
      return (
        <textarea
          aria-label={`${label} list, one item per line`}
          rows={Math.min(20, block.items.length + 2)}
          value={block.items.join('\n')}
          onChange={e => onChange({ ...block, items: e.target.value.split('\n') })}
        />
      )
    const items = block.items.map((item, i) => (
      <li key={i} className={marked(item)}>
        {item}
      </li>
    ))
    return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>
  }
  return (
    <div className="fsd-table-scroll">
      <table>
        <thead>
          <tr>
            {block.headers.map((header, hi) => (
              <th key={hi}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, ri) => (
            <tr key={ri}>
              {row.map((cell, ci) => (
                <td key={ci}>
                  {editing ? (
                    <textarea
                      aria-label={`${label}, ${block.headers[ci]}, row ${ri + 1}`}
                      rows={Math.min(12, Math.max(2, cell.split('\n').length + 1))}
                      value={cell}
                      onChange={e =>
                        onChange({
                          ...block,
                          rows: block.rows.map((r, i) =>
                            i === ri ? r.map((c, j) => (j === ci ? e.target.value : c)) : r,
                          ),
                        })
                      }
                    />
                  ) : (
                    <span className={marked(cell)}>{cell}</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
