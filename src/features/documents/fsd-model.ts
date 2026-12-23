// The FSD Creator's document model, shared by the page and the server.
// Sources are read whole, the AI writes the document in Markdown, and the app turns it into these blocks.

export const FSD_TEMPLATE_NAME = 'FSD Template 052026 - NEW'

export const FSD_SOURCE_KINDS = ['BRD', 'Meeting notes', 'Supporting document', 'Chat'] as const
export type FsdSourceKind = (typeof FSD_SOURCE_KINDS)[number]
export type FsdSource = { id: string; name: string; kind: FsdSourceKind; text: string }

/** How much the creator takes in. A source is never cut short: a larger one is refused with a clear message. */
export const FSD_LIMITS = {
  sources: 20,
  sourceChars: 200000,
  totalChars: 300000,
  features: 10,
  instructions: 8000,
} as const

export type FsdBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
export type FsdSection = { id: string; number: string; title: string; blocks: FsdBlock[] }
export type FsdOpenItem = { id: string; section: string; question: string; owner?: string }
export type FsdFeaturePlan = { name: string; summary: string }

/** What the first writing step returns: the shared sections, the features to detail, and open items. */
export type FsdCoreResult = {
  sections: FsdSection[]
  features: FsdFeaturePlan[]
  openItems: Omit<FsdOpenItem, 'id'>[]
  provider: string
  model: string
}
/** What one feature's writing step returns. */
export type FsdFeatureResult = { blocks: FsdBlock[]; openItems: Omit<FsdOpenItem, 'id'>[] }

export type FsdDocument = {
  sections: FsdSection[]
  features: FsdFeaturePlan[]
  openItems: FsdOpenItem[]
  /** Features whose writing failed; their sections say so and can be rewritten. */
  failedFeatures: string[]
  provider: string
  model: string
  generatedAt: string
}

/** The shared sections the first writing step produces, in document order. */
export const FSD_CORE_SECTIONS = [
  ['summary', '1.1', 'Executive Summary'],
  ['scope', '1.2', 'Scope Definition'],
  ['audience', '1.3', 'Document Audience'],
  ['business', '3', 'Business Requirements'],
  ['functional', '4', 'Functional Requirements'],
  ['acceptance', '4.1', 'Acceptance Criteria'],
  ['reference', '4.2', 'Interface and Data Reference'],
  ['assumptions', '6.1', 'Assumptions'],
  ['limitations', '6.2', 'Limitations and Constraints'],
] as const
export type FsdCoreSectionId = (typeof FSD_CORE_SECTIONS)[number][0]

/** Group headings shown above the first section of each group. */
export const FSD_GROUP_HEADINGS: Record<string, string> = {
  summary: '1. Introduction',
  'feature-1': '5. Software Features',
  assumptions: '6. Assumptions and Limitations',
}

export type FsdFocus = { id: string; name: string; instructions: string }
export const FSD_FOCUS: FsdFocus[] = [
  {
    id: 'standard',
    name: 'Standard Business Analyst',
    instructions:
      'Clear, formal business language. Implementable requirements and measurable acceptance criteria. Cover normal, alternate, error and cancellation paths.',
  },
  {
    id: 'qa',
    name: 'QA & UAT ready',
    instructions:
      'Stress testable acceptance criteria, boundary values, roles and permissions, invalid inputs, error messages and recovery.',
  },
  {
    id: 'integration',
    name: 'API & integration',
    instructions:
      'Stress interfaces, message and field layouts, input/output mappings, validation, timeouts, retries, idempotency and error codes.',
  },
  {
    id: 'retail',
    name: 'Retail / POS',
    instructions:
      'Stress POS, MMS, report and Lynexus behavior, online/offline variations, tenders, discounts, permissions and reconciliation.',
  },
]

export const FSD_NOTICE = `The information contained in this document is proprietary to IRipple, Inc. The information in this document shall not be reproduced, shown or disclosed outside the IRipple, Inc. without written permission. Information contained in this document is highly sensitive and of a competitive nature.

NO WARRANTIES OF ANY NATURE ARE EXTENDED BY THIS DOCUMENT. Any product and related material disclosed herein are only furnished pursuant and subject to the terms and conditions of a duly executed license or agreement to purchase services or equipment. The only warranties made by IRipple, Inc. if any, with respect to the products, programs or services described in this document are set forth in such license or agreement. IRipple, Inc. cannot accept any financial or other responsibility that may be the result of your use of the information in this document, including but not limited to direct, indirect, special or consequential damages.

You should be very careful to ensure the use of this information and/or software material complies with the laws, rules, and regulations of the jurisdictions with respect to which it is used. The information contained herein is subject to change without notice. Revisions may be issued to advise of such changes and/or additions.`

export type FsdDetails = {
  client: string
  feature: string
  product: string
  reference: string
  version: string
  date: string
  author: string
  irippleBA: string
  iripplePM: string
  clientName1: string
  clientTitle1: string
  clientName2: string
  clientTitle2: string
}
export const FSD_REQUIRED_DETAILS = ['client', 'feature', 'product', 'version', 'date', 'author'] as const

/** Concise states each fact once and keeps a typical FSD near 20 pages; detailed adds a process table per scenario. */
export type FsdDetailLevel = 'concise' | 'detailed'
export const FSD_DETAIL_LEVELS: { id: FsdDetailLevel; name: string; hint: string }[] = [
  {
    id: 'concise',
    name: 'Concise (about 20 pages)',
    hint: 'Each fact once; one process table per feature plus a table of exception scenarios.',
  },
  { id: 'detailed', name: 'Detailed', hint: 'A full process table for every scenario. Facts are still not repeated.' },
]

export type FsdDraft = {
  details: FsdDetails
  detail: FsdDetailLevel
  projectName?: string
  fileNameOverride?: string
  sources: FsdSource[]
  focusId: string
  instructions: string
  /** Optional feature names, one per line. Empty lets the AI choose the features from the sources. */
  featureNames: string
  pasteName: string
  pasteText: string
  pasteKind: FsdSourceKind
  document: FsdDocument | null
  /** The input revision the document was written from. */
  documentRevision: number
  revision: number
}

export function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function emptyFsdDraft(): FsdDraft {
  return {
    details: {
      client: '',
      feature: '',
      product: 'BARTER XI',
      reference: '',
      version: '1.0',
      date: todayKey(),
      author: '',
      irippleBA: '',
      iripplePM: '',
      clientName1: '',
      clientTitle1: '',
      clientName2: '',
      clientTitle2: '',
    },
    detail: 'concise',
    projectName: '',
    sources: [],
    focusId: 'standard',
    instructions: '',
    featureNames: '',
    pasteName: '',
    pasteText: '',
    pasteKind: 'Chat',
    document: null,
    documentRevision: -1,
    revision: 0,
  }
}

export function fsdReference(d: FsdDetails) {
  return (
    d.reference.trim() ||
    `FSD-${
      d.client
        .replace(/[^a-z0-9]/gi, '')
        .toUpperCase()
        .slice(0, 20) || 'CLIENT'
    }-${d.date.slice(0, 4)}-${d.date.slice(5).replace('-', '')}-01`
  )
}

/** Short client code for process names: initials of a multi-word name, else its first letters. */
export function fsdClientCode(client: string) {
  const words = client.toUpperCase().match(/[A-Z0-9]+/g) || []
  const code = words.length > 1 ? words.map(w => w[0]).join('') : words[0] || ''
  return code.slice(0, 6) || 'CLIENT'
}

/** Feature names typed by the person, one per line, without blanks or repeats. */
export function plannedFeatureNames(value: string) {
  const names: string[] = []
  for (const line of value.split('\n')) {
    const name = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()
    if (name && !names.some(n => n.toLowerCase() === name.toLowerCase())) names.push(name.slice(0, 120))
  }
  return names.slice(0, FSD_LIMITS.features)
}

/** Whole document: shared sections, one section per feature, open items and the app-managed sections. */
export function assembleFsdDocument(
  details: FsdDetails,
  sources: FsdSource[],
  core: FsdCoreResult,
  features: { plan: FsdFeaturePlan; result?: FsdFeatureResult; error?: string }[],
): FsdDocument {
  const coreSection = (id: FsdCoreSectionId) => core.sections.find(s => s.id === id)!
  const featureSections: FsdSection[] = features.map((f, i) => ({
    id: `feature-${i + 1}`,
    number: `5.${i + 1}`,
    title: f.plan.name,
    blocks: f.result?.blocks.length
      ? f.result.blocks
      : [
          {
            type: 'paragraph',
            text: `TBD — This feature could not be written${f.error ? ` (${f.error})` : ''}. Use Rewrite on this section to try again.`,
          },
        ],
  }))
  const openItems = mergeOpenItems([
    ...core.openItems,
    ...features.flatMap((f, i) =>
      (f.result?.openItems || []).map(item => ({ ...item, section: item.section || `5.${i + 1} ${f.plan.name}` })),
    ),
  ])
  const sections: FsdSection[] = [
    coreSection('summary'),
    coreSection('scope'),
    coreSection('audience'),
    historySection(details),
    coreSection('business'),
    coreSection('functional'),
    coreSection('acceptance'),
    coreSection('reference'),
    ...featureSections,
    coreSection('assumptions'),
    coreSection('limitations'),
    openItemsSection(openItems),
    acknowledgementSection(details),
    referencesSection(sources),
  ]
  return {
    sections,
    features: features.map(f => f.plan),
    openItems,
    failedFeatures: features.filter(f => !f.result?.blocks.length).map(f => f.plan.name),
    provider: core.provider,
    model: core.model,
    generatedAt: new Date().toISOString(),
  }
}

/** Numbers open items OI-01, OI-02…, dropping repeats of the same question. */
export function mergeOpenItems(items: Omit<FsdOpenItem, 'id'>[]): FsdOpenItem[] {
  const seen = new Set<string>()
  const merged: FsdOpenItem[] = []
  for (const item of items) {
    const question = item.question.trim()
    const key = question
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    merged.push({ id: '', section: item.section.trim(), question, ...(item.owner ? { owner: item.owner.trim() } : {}) })
  }
  return merged.map((item, i) => ({ ...item, id: `OI-${String(i + 1).padStart(2, '0')}` }))
}

export function openItemsSection(items: FsdOpenItem[]): FsdSection {
  return {
    id: 'open-items',
    number: '7',
    title: 'Open Items',
    blocks: items.length
      ? [
          {
            type: 'paragraph',
            text: 'These questions need an answer from the client or another party. Each is marked TBD or (Proposed) where it affects the document.',
          },
          items.some(i => i.owner)
            ? {
                type: 'table',
                headers: ['ID', 'Owner', 'Topic', 'Open item'],
                rows: items.map(i => [i.id, i.owner || 'TBD', i.section, i.question]),
              }
            : {
                type: 'table',
                headers: ['ID', 'Section', 'Open item'],
                rows: items.map(i => [i.id, i.section, i.question]),
              },
        ]
      : [{ type: 'paragraph', text: 'No open items were raised.' }],
  }
}

export function historySection(d: FsdDetails): FsdSection {
  return {
    id: 'history',
    number: '2',
    title: 'Document History',
    blocks: [
      {
        type: 'table',
        headers: ['Version', 'Date', 'Author', 'Description'],
        rows: [[d.version, d.date, d.author, 'Initial draft for review']],
      },
    ],
  }
}

export function acknowledgementSection(d: FsdDetails): FsdSection {
  return {
    id: 'acknowledgement',
    number: '8',
    title: 'Acknowledgement',
    blocks: [
      {
        type: 'paragraph',
        text: `By signing this document, authorized representatives of IRIPPLE, INC. and ${d.client || 'the client'} confirm their review and acceptance of the requirements, scope, assumptions and limitations. Approval is pending until signatures and dates are completed.`,
      },
    ],
  }
}

export function referencesSection(sources: FsdSource[]): FsdSection {
  return {
    id: 'references',
    number: '9',
    title: 'References',
    blocks: [
      {
        type: 'table',
        headers: ['Source ID', 'Document', 'Type'],
        rows: sources.map(s => [s.id, s.name, s.kind]),
      },
    ],
  }
}

/** The functional requirements table as plain text, for the feature step's context. */
export function functionalContext(sections: FsdSection[]) {
  return sectionText(sections, 'functional')
}

/** "1.1 Executive Summary", "2. Document History". */
export function fsdSectionTitle(s: Pick<FsdSection, 'number' | 'title'>) {
  return `${s.number}${s.number.includes('.') ? '' : '.'} ${s.title}`.trim()
}

/** Sections whose content the app writes itself; they are not rewritten by the AI. */
export const FSD_APP_SECTIONS = new Set(['history', 'open-items', 'acknowledgement', 'references'])

/** A line, cell or item the AI offered as a suggestion rather than a sourced fact. */
export function isProposed(text: string) {
  return /^\s*\(?proposed\b/i.test(text)
}

/** The document with one feature's section written again, and its open items replaced. */
export function withFeatureRewritten(document: FsdDocument, index: number, result: FsdFeatureResult): FsdDocument {
  const id = `feature-${index + 1}`
  const section = document.sections.find(s => s.id === id)
  if (!section) return document
  const prefix = `${section.number} `
  const openItems = mergeOpenItems([
    ...document.openItems.filter(item => !item.section.startsWith(prefix)),
    ...result.openItems.map(item => ({ ...item, section: item.section || `${prefix}${section.title}` })),
  ])
  return {
    ...document,
    openItems,
    failedFeatures: document.failedFeatures.filter(name => name !== section.title),
    sections: document.sections.map(s =>
      s.id === id ? { ...s, blocks: result.blocks } : s.id === 'open-items' ? openItemsSection(openItems) : s,
    ),
  }
}

/** The document with its open items replaced by a consolidated list. */
export function withOpenItems(document: FsdDocument, items: Omit<FsdOpenItem, 'id'>[]): FsdDocument {
  const openItems = mergeOpenItems(items)
  if (!openItems.length) return document
  return {
    ...document,
    openItems,
    sections: document.sections.map(s => (s.id === 'open-items' ? openItemsSection(openItems) : s)),
  }
}

/** A section's text as Markdown-like plain text, for another writing step's context. */
export function sectionText(sections: FsdSection[], id: string, max = 60000) {
  const section = sections.find(s => s.id === id)
  if (!section) return ''
  return section.blocks
    .map(b =>
      b.type === 'table'
        ? [b.headers, ...b.rows].map(r => `| ${r.map(c => c.replace(/\n/g, ' ')).join(' | ')} |`).join('\n')
        : b.type === 'list'
          ? b.items.map(i => `- ${i}`).join('\n')
          : b.type === 'heading'
            ? `#### ${b.text}`
            : b.text,
    )
    .join('\n\n')
    .slice(0, max)
}
