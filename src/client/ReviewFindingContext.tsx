import React, { useEffect, useRef, useState } from 'react'
import { MAX_ANSWER_CHARS, MAX_QUESTION_CHARS, MAX_MATERIAL_CHARS, MAX_SCOPE_NAME_CHARS, reviewMaterials, type ContractType, type FindingEvidence, type ReviewContextSnapshot } from '../review-context-types.ts'
import type { FindingFollowup } from '../session-types.ts'
import type { FollowupReviewResult, FollowupTarget } from '../workbench-protocol.ts'
import type { ContractCopilotClient } from './api.ts'
import { browserLocale, createTranslator, reviewContextCopy, reviewRuleOrigin } from './locale.ts'
import type { S as WorkbenchStyles } from './Workbench.tsx'

const copy = reviewContextCopy(browserLocale())
const label = createTranslator(browserLocale())
type Styles = Pick<typeof WorkbenchStyles, 'card' | 'muted' | 'input' | 'secondaryBtn'>
const readableText: React.CSSProperties = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }

/** Short source preview for the review pane; the complete text remains one disclosure away. */
export function evidenceExcerpt(text: string, limit = 180): string {
  const normalized = text.trim().replace(/\s+/gu, ' ')
  return normalized.length > limit ? `${normalized.slice(0, limit)}…` : normalized
}

const comparableEvidenceText = (text: string): string => text.normalize('NFC').replace(/\s+/gu, ' ').trim()

export function FindingSources({ context, sources, legalBasis, styles, open, duplicateTexts = [] }: {
  context: ReviewContextSnapshot
  sources?: FindingEvidence
  legalBasis?: string
  open?: boolean
  styles: Styles
  duplicateTexts?: readonly string[]
}): React.JSX.Element {
  const materials = reviewMaterials(context).filter(material => sources?.materialIds.includes(material.id))
  const rules = context.rules.filter(rule => sources?.rules.some(ref => ref.id === rule.id && ref.revision === rule.revision))
  return <details open={open} className="ccp-evidence" style={{ margin: '6px 0' }}>
    <summary>{copy.evidence} · {materials.length + rules.length}</summary>
    {sources?.documentLevel ? <div style={styles.muted}>{copy.documentLevelEvidence}</div> : null}
    {legalBasis ? <div style={{ ...styles.muted, ...readableText }}>{label('decision.legalBasis', { text: legalBasis })}</div> : null}
    {materials.length + rules.length === 0 ? <p style={styles.muted}>{copy.noLinkedEvidence}</p> : null}
    {materials.map(item => <details key={item.id} className="ccp-evidence-item">
      <summary><b>{item.id} · {copy.kinds[item.kind]} · {copy.statuses[item.status]}</b>
        {duplicateTexts.some(text => comparableEvidenceText(text) === comparableEvidenceText(item.text)) ? null
          : <span className="ccp-evidence-preview">{evidenceExcerpt(item.text)}</span>}</summary>
      <div className="ccp-evidence-full" style={readableText}>
        <div>{item.source}</div><div>{item.text}</div>
      </div>
    </details>)}
    {rules.map(rule => <details key={rule.id} className="ccp-evidence-item">
      <summary><b>{rule.title} · v{rule.revision}</b>
        <span className="ccp-evidence-preview">{evidenceExcerpt(rule.preferred)}</span></summary>
      <div className="ccp-evidence-full" style={readableText}>
        <div>{copy.preferred} · {rule.preferred}</div>
        {rule.fallback ? <div>{copy.fallback} · {rule.fallback}</div> : null}
        {rule.escalation ? <div>{copy.escalation} · {rule.escalation}</div> : null}
        <div>{copy.source} · {reviewRuleOrigin(rule)}</div>
      </div>
    </details>)}
  </details>
}

export function RememberDecision({ client, sessionId, approvedPlanHash, decidedAt, findingId, title, clientName, contractType, partyRole, styles }: {
  client: ContractCopilotClient
  sessionId: string
  approvedPlanHash: string
  decidedAt: string
  findingId: string
  title: string
  clientName: string
  contractType: ContractType
  partyRole: string
  styles: Styles
}): React.JSX.Element {
  const [draft, setDraft] = useState({ title: title.slice(0, MAX_SCOPE_NAME_CHARS), preferred: '', fallback: '', escalation: '' })
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [])
  const save = async (): Promise<void> => {
    if (!confirmed || !draft.title.trim() || !draft.preferred.trim() || request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true); setError('')
    try {
      await client.saveReviewedRule({ ...draft, sessionId, approvedPlanHash, decidedAt, findingId, confirmed: true }, controller.signal)
      if (!controller.signal.aborted) setSaved(true)
    } catch (cause) {
      if (!controller.signal.aborted) setError(String(cause))
    } finally {
      request.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <details style={{ marginTop: 8 }}>
    <summary>{saved ? copy.rememberSaved : copy.remember}</summary>
    {saved ? <p role="status">{copy.rememberSaved}</p> : <div style={styles.card}>
      <b style={readableText}>{clientName} · {copy.contracts[contractType]} · {partyRole}</b>
      <p style={styles.muted}>{copy.rememberHelp}</p>
      <label>{copy.rememberTitle}<input style={styles.input} value={draft.title} maxLength={MAX_SCOPE_NAME_CHARS}
        disabled={busy} onChange={event => { setConfirmed(false); setDraft({ ...draft, title: event.target.value }) }} /></label>
      {([['preferred', copy.rememberPreferred], ['fallback', copy.fallbackPosition], ['escalation', copy.escalationDetails]] as const).map(([field, name]) =>
        <label key={field}>{name}<textarea style={styles.input} rows={2} value={draft[field]} maxLength={MAX_MATERIAL_CHARS}
          disabled={busy} onChange={event => { setConfirmed(false); setDraft({ ...draft, [field]: event.target.value }) }} /></label>)}
      <label style={{ display: 'block' }}><input type="checkbox" disabled={busy} checked={confirmed}
        onChange={event => setConfirmed(event.target.checked)} /> {copy.rememberConfirm}</label>
      {error ? <p role="alert">{error}</p> : null}
      <button type="button" style={styles.secondaryBtn} disabled={busy || !confirmed || !draft.title.trim() || !draft.preferred.trim()}
        onClick={() => { void save() }}>{copy.save}</button>
    </div>}
  </details>
}

export type FollowupDraft = {
  readonly revision: number
  readonly question: string
  readonly source: string
  readonly answer: string
  readonly confirmed: boolean
}

export function isSavedFollowupDraft(draft: FollowupDraft | undefined, saved: FindingFollowup | undefined): boolean {
  if (!draft || !saved || saved.revision !== draft.revision + 1 || saved.question !== draft.question.trim()) return false
  const source = draft.source.trim()
  const answer = draft.answer.trim()
  return saved.answer ? draft.confirmed && saved.answer.source === source && saved.answer.text === answer : !source && !answer
}

export function FindingFollowupCard({ client, target, saved, suggestedQuestion, busy, styles, onStart, expanded, onToggle, draftCache }: {
  client: ContractCopilotClient
  target: Omit<FollowupTarget, 'expectedRevision'>
  saved?: FindingFollowup & { readonly roundId?: string }
  suggestedQuestion?: string
  busy: boolean
  styles: Styles
  onStart: (result: FollowupReviewResult) => void
  expanded: boolean
  draftCache?: Map<string, FollowupDraft>
  onToggle: () => void
}): React.JSX.Element {
  const [receipt, setReceipt] = useState<FindingFollowup>()
  const cacheKey = JSON.stringify([target.sessionId, target.sourcePlanHash, target.generation, target.findingId])
  const [cachedDraft, updateDraft] = useState<FollowupDraft | undefined>(() => draftCache?.get(cacheKey))
  const setDraft = (value: FollowupDraft | undefined): void => {
    if (value) draftCache?.set(cacheKey, value)
    else draftCache?.delete(cacheKey)
    updateDraft(value)
  }
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const operation = useRef<AbortController>()
  const followupPanel = useRef<HTMLDetailsElement>(null)
  useEffect(() => () => operation.current?.abort(), [])
  useEffect(() => {
    const panel = followupPanel.current
    if (expanded && panel?.getClientRects().length) {
      panel.querySelector('summary')?.scrollIntoView({ block: 'nearest' })
    }
  }, [expanded])

  const current = saved && (!receipt || saved.revision >= receipt.revision) ? saved : receipt
  const alreadySaved = isSavedFollowupDraft(cachedDraft, current)
  const draft = alreadySaved ? undefined : cachedDraft
  // An SSE update can unmount this card before the save response arrives.
  // Clear only the recovered draft whose content is present in the next version.
  useEffect(() => {
    if (!alreadySaved) return
    if (draftCache?.get(cacheKey) === cachedDraft) draftCache?.delete(cacheKey)
    updateDraft(previous => previous === cachedDraft ? undefined : previous)
  }, [alreadySaved, cacheKey, cachedDraft, draftCache])
  const roundId = current && saved?.revision === current.revision ? saved.roundId : undefined
  const view = draft ?? {
    revision: current?.revision ?? 0,
    question: current?.question ?? suggestedQuestion ?? '',
    source: current?.answer?.source ?? '',
    answer: current?.answer?.text ?? '',
    confirmed: Boolean(current?.answer),
  }
  const hasAnswer = Boolean(view.answer.trim() || view.source.trim())
  const canSave = Boolean(view.question.trim()) && (!hasAnswer || Boolean(view.source.trim() && view.answer.trim() && view.confirmed))
  const unavailable = busy || pending
  const stale = draft !== undefined && draft.revision !== (current?.revision ?? 0)
  const edit = (change: Partial<FollowupDraft>): void => {
    setDraft({ ...view, confirmed: false, ...change })
  }

  const run = async (action: (signal: AbortSignal) => Promise<void>): Promise<void> => {
    if (unavailable || operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setPending(true)
    setError('')
    try {
      await action(controller.signal)
    } catch (caught) {
      if (!controller.signal.aborted) setError(String(caught))
    } finally {
      operation.current = undefined
      if (!controller.signal.aborted) setPending(false)
    }
  }
  const save = (): Promise<void> => run(async signal => {
    if (!canSave) return
    const result = await client.saveFindingFollowup({
      ...target, expectedRevision: view.revision, question: view.question,
      ...(hasAnswer ? { answer: { source: view.source, text: view.answer, confirmed: true } } : {}),
    }, signal)
    if (signal.aborted) return
    setReceipt(result)
    setDraft(undefined)
  })
  const start = (): Promise<void> => run(async signal => {
    if (draft || !current?.answer) return
    const result = await client.startFollowupReview({ ...target, expectedRevision: current.revision }, signal)
    if (!signal.aborted) onStart(result)
  })

  return <details ref={followupPanel} open={expanded} style={{ marginTop: 8 }}>
    <summary onClick={event => { event.preventDefault(); onToggle() }}>{copy.caseFollowup}{draft ? ' · ' + label('decision.unsaved') : current ? ` · ${current.answer ? copy.answerConfirmed : copy.waitingAnswer}` : ''}</summary>
    <div style={styles.card}>
      <label>{copy.question}<textarea style={styles.input} rows={2} value={view.question} maxLength={MAX_QUESTION_CHARS}
        disabled={unavailable} onChange={event => edit({ question: event.target.value })} /></label>
      <label>{copy.followupSource}<input style={styles.input} value={view.source} maxLength={MAX_SCOPE_NAME_CHARS}
        disabled={unavailable} onChange={event => edit({ source: event.target.value })} /></label>
      <label>{copy.followupAnswer}<textarea style={styles.input} rows={3} value={view.answer} maxLength={MAX_ANSWER_CHARS}
        disabled={unavailable} onChange={event => edit({ answer: event.target.value })} /></label>
      {hasAnswer ? <label style={{ display: 'block' }}><input type="checkbox" checked={view.confirmed}
        disabled={unavailable} onChange={event => edit({ confirmed: event.target.checked })} /> {copy.confirmFollowupAnswer}</label> : null}
      {error ? <p role="alert">{error}</p> : null}
      {stale ? <p role="alert">{copy.followupEventStale}</p> : null}
      {current && !draft ? <div role="status" style={styles.muted}>{current.answer ? copy.answerConfirmed : copy.waitingAnswer}</div> : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        <button type="button" style={styles.secondaryBtn} disabled={unavailable || stale || !canSave || Boolean(current && !draft)}
          onClick={() => { void save() }}>{hasAnswer ? copy.saveFollowupAnswer : copy.saveQuestion}</button>
        {draft ? <button type="button" style={styles.secondaryBtn} disabled={unavailable}
          onClick={() => { setDraft(undefined); setError('') }}>{stale ? copy.reloadFollowup : copy.cancel}</button> : null}
        {current?.answer ? <button type="button" style={styles.secondaryBtn} disabled={unavailable || Boolean(draft)}
          onClick={() => { void start() }}>{roundId ? copy.openFollowupReview : copy.startFollowupReview}</button> : null}
      </div>
    </div>
  </details>
}
