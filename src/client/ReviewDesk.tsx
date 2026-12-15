import React, { useEffect, useRef, useState } from 'react'
import { planGeneration, type FindingDisposition } from '../session-types.ts'
import type { SessionDetail, FollowupReviewResult } from '../workbench-protocol.ts'
import type { ContractCopilotClient } from './api.ts'
import { browserLocale, createTranslator } from './locale.ts'
import { FindingFollowupCard, FindingSources, type FollowupDraft } from './ReviewFindingContext.tsx'
import { decisionChangeCounts, findingText, isDuplicateCommentText, nextReviewFindingId, type ReviewQueueRow, type FindingDecisionDraft, visibleReviewRows } from './decision-model.ts'
import type { S } from './Workbench.tsx'

const t = createTranslator(browserLocale())
const statuses: FindingDisposition[] = ['accept', 'comment-only', 'report-only', 'omit']
const disposition = (d?: FindingDisposition): string => d === 'omit' ? t('desk.exclude') : d ? t(`disposition.${d}`) : t('decision.undecided')
const priority = (s?: string): string => s === 'P0' ? t('desk.high') : s === 'P1' ? t('desk.medium') : s === 'P2' ? t('desk.general') : s || '—'
const clause = (r: ReviewQueueRow): string => findingText(r.finding, 'clause') ?? r.id
const title = (r: ReviewQueueRow): string => r.title ?? t('decision.unnamedRisk')
export const pendingLabel = t('desk.pending')
export const focusLabel = t('desk.locate')
export const unavailableLabel = t('desk.notFound')
export const globalLabel = t('desk.whole')
export const documentPreviewLabel = t('desk.wordLayout')

export interface IndexProps {
  rows: ReviewQueueRow[]
  active?: ReviewQueueRow
  pendingOnly: boolean
  filter: (value: boolean) => void
  pick: (id: string) => void
}
export function ReviewIndex({ rows, active, pendingOnly, filter, pick }: IndexProps): React.JSX.Element {
  const list = visibleReviewRows(rows, pendingOnly ? 'pending' : 'all')
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }) }, [active?.id, pendingOnly])
  return <aside aria-label={t('decision.filterAria')} className="ccp-index">
    <div className="ccp-index-head"><strong>{t('desk.riskList')}</strong>
      <button className="ccp-sub" aria-pressed={pendingOnly} onClick={() => filter(!pendingOnly)}>
        {pendingOnly ? t('decision.filterAll', { count: rows.length }) : t('decision.filterPending', { count: rows.filter(r => !r.decided).length })}
      </button>
    </div>
    <div className="ccp-index-list">
      {list.map(r => <button type="button" key={r.id} data-item={r.id} ref={r.id === active?.id ? selected : undefined}
        aria-pressed={r.id === active?.id} onClick={() => pick(r.id)}>
        <span>{clause(r)}　{disposition(r.disposition)}</span><b>{title(r)}</b>
      </button>)}
      {!list.length && <p>{t(rows.length ? 'decision.queueEmptyPending' : 'decision.emptyQueue')}</p>}
    </div>
  </aside>
}

/** Select a risk without competing for space with the document controls. */
export function ReviewPicker({ rows, active, pendingOnly, filter, pick }: IndexProps): React.JSX.Element | null {
  const visible = visibleReviewRows(rows, pendingOnly ? 'pending' : 'all')
  if (!active) return null
  return <div className="ccp-picker">
    <select aria-label={t('decision.panelTitle')} value={visible.some(row => row.id === active.id) ? active.id : ''}
      onChange={event => pick(event.target.value)}>
      {!visible.some(row => row.id === active.id) && <option value="" disabled>{t('desk.viewing')} · {clause(active)}</option>}
      {visible.map(row => <option key={row.id} value={row.id}>{clause(row)} · {disposition(row.disposition)}</option>)}
    </select>
    <button type="button" className="ccp-sub" aria-pressed={pendingOnly} onClick={() => filter(!pendingOnly)}>
      {pendingOnly ? t('decision.filterAll', { count: rows.length }) : t('decision.filterPending', { count: rows.filter(row => !row.decided).length })}
    </button>
  </div>
}

type Drafts = Record<string, FindingDecisionDraft>
type Props = IndexProps & {
  client: ContractCopilotClient
  detail: SessionDetail
  drafts: Drafts
  styles: typeof S
  setDrafts: React.Dispatch<React.SetStateAction<Drafts>>
  onLocate: (id: string, text: string) => void
  onFollowupReview: (result: FollowupReviewResult) => void
  expandedFollowup?: string
  toggleFollowup: (key: string) => void
  followups: Map<string, FollowupDraft>
  busy: boolean
  extra: React.ReactNode
  reminder: React.ReactNode
  focusId?: string
  onApprove: () => void
  notice?: string
  toolsOpen: boolean
  onToolsOpen: (open: boolean) => void
  picker?: React.ReactNode
  index?: React.ReactNode
  commentPanel?: React.ReactNode
  commentText?: string
  selectedCommentId?: string
  readingComment?: boolean
  onReturnToFinding?: () => void
  paneVisible?: boolean
  commentFocusSeq?: number
  layoutKey?: string
}

export function ReviewDesk(props: Props): React.JSX.Element {
  const { rows, active, drafts, setDrafts, detail, busy, pick, styles, pendingOnly, filter } = props
  const decisionBlocked = busy || props.readingComment
  const commentText = props.commentText
  const { session, findings } = detail
  const [bulk, setBulk] = useState<Drafts>()
  const [checking, setChecking] = useState<Drafts>()
  const [confirmed, setConfirmed] = useState<Drafts>()
  const panel = useRef<HTMLDivElement>(null)
  const complete = rows.every(r => r.decided)
  const summary = complete && (checking === drafts || !rows.length)
  const omissions = rows.filter(r => r.disposition === 'omit')
  const ok = !omissions.length || confirmed === drafts
  const next = nextReviewFindingId(findings, drafts, active?.id)
  const edited = rows.filter(r => {
    const draft = drafts[r.id]
    return draft?.note?.trim() || (r.disposition && r.disposition !== 'accept')
      || (draft?.severity && draft.severity !== findingText(r.finding, 'severity'))
  })
  const applyAll = (): void => {
    if (decisionBlocked) return
    setBulk(undefined)
    setDrafts(Object.fromEntries(rows.map(r => [r.id, { disposition: 'accept', severity: findingText(r.finding, 'severity') }])))
  }
  const choose = (id: string): void => {
    setChecking(undefined)
    setConfirmed(undefined)
    setBulk(undefined)
    pick(id)
  }
  const patch = (change: FindingDecisionDraft): void => {
    if (!active || decisionBlocked) return
    setConfirmed(undefined)
    setChecking(undefined)
    setDrafts(old => ({ ...old, [active.id]: { ...old[active.id], ...change } }))
  }
  useEffect(() => {
    setBulk(undefined)
    setChecking(undefined)
    setConfirmed(undefined)
  }, [props.focusId])
  useEffect(() => {
    const node = panel.current
    if (!node) return
    const comment = node.querySelector('[data-review-comments]')
    if (comment) {
      const top = comment.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop - 8
      node.scrollTop = Math.max(0, top)
    } else node.scrollTop = 0
    if (props.focusId || summary || props.toolsOpen) node.focus({ preventScroll: true })
  }, [active?.id, summary, props.focusId, props.toolsOpen, props.selectedCommentId, props.paneVisible,
    props.commentFocusSeq, props.layoutKey])
  const id = active?.id ?? ''
  const draft = drafts[id]
  const plan = session.planReview!
  const generation = planGeneration(plan)
  const followupKey = JSON.stringify([session.id, plan.sourcePlanHash, generation, id])
  const finding = active?.finding ?? {}
  const quote = findingText(finding, 'target_text') ?? findingText(finding, 'search')
  const replacement = findingText(finding, 'replacement_text') ?? findingText(finding, 'recommended_text')
  const fix = findingText(finding, 'suggestion') ?? findingText(finding, 'fix')
  const reason = findingText(finding, 'description') ?? findingText(finding, 'severity_reason')
  const basis = findingText(finding, 'legal_basis')
  const evidence = detail.findingEvidence && Object.hasOwn(detail.findingEvidence, id) ? detail.findingEvidence[id] : undefined
  const counts = decisionChangeCounts(findings, drafts)
  const excluded = omissions.map(r => clause(r) + ' · ' + title(r)).join(t('desk.separator'))
  const recommendation = fix && fix !== reason ? fix : replacement && replacement !== reason ? replacement : ''
  const proposedText = replacement && replacement !== recommendation ? replacement : ''
  const duplicatesComment = (text: string | undefined): boolean => isDuplicateCommentText(text, commentText)
  return <div className="ccp-desk" aria-label={t('decision.panelTitle')}>
    {props.index}
    {props.picker}
    <div className="ccp-detail" tabIndex={-1} ref={panel} data-review-finding={!summary && !props.toolsOpen ? id : undefined}>
      {props.toolsOpen ? <div className="ccp-review-tools">{props.commentPanel}{props.extra}</div>
      : summary ? <div className="ccp-summary">
        {props.commentPanel}
        <h2>{t('desk.checkAll')}</h2>
        <p>{t('decision.lockHint')}</p>
        {rows.length === 0 && <p>{t('decision.emptyQueue')}</p>}
        {rows.map(row => <button type="button" key={row.id} onClick={() => choose(row.id)}>
          <span>{clause(row)} · {title(row)}</span><strong>{disposition(row.disposition)} · {row.severity}</strong>
        </button>)}
        {counts.omit + counts.commentOnly + counts.reportOnly + counts.severity > 0 && <p>{t('decision.omitSummary', counts)}</p>}
      </div> : active ? <>
        {props.reminder}
        <div key={id} className="ccp-detail-body">
          <div className="ccp-section-head">
            <b className="ccp-clause">{clause(active)}</b>
            <span className="ccp-tone" data-tone={active.severity === 'P0' ? 'danger' : active.severity === 'P1' ? 'warning' : 'neutral'}>{priority(active.severity)} · {active.severity}</span>
          </div>
          <h2>{title(active)}</h2>
          {pendingOnly && active.decided && <p className="ccp-dim">{t('desk.reviewing')} · {disposition(active.disposition)}</p>}
          {reason && reason !== title(active) && !duplicatesComment(reason) && <p>{reason}</p>}
          {recommendation && !duplicatesComment(recommendation) && <div className="ccp-recommendation">{recommendation}</div>}
          {proposedText && <details className="ccp-proposed-text">
            <summary>{t('decision.proposedText')}</summary>
            <div className="ccp-amend">{proposedText}</div>
          </details>}
          {session.reviewContext ? <FindingSources context={session.reviewContext} sources={evidence} legalBasis={basis} styles={styles}
            duplicateTexts={[reason, recommendation, commentText].filter((text): text is string => text !== undefined)}
            open={Boolean(evidence?.materialIds.length || evidence?.rules.length)} />
            : basis && <p>{t('decision.legalBasis', { text: basis })}</p>}
          {!session.reviewContext && !basis ? <p className="ccp-dim">{t('desk.noBasis')}</p> : null}
          {props.notice && <p role="status" className="ccp-caution">{props.notice}</p>}
          {quote && !evidence?.documentLevel && finding.action !== 'report-only' && <button type="button" className="ccp-sub ccp-clause-link"
            title={quote} onClick={() => props.onLocate(id, quote)}>{t('decision.locateSource')} ↗</button>}
          {props.commentPanel}
          <details open={draft?.note ? true : undefined}><summary>{t('desk.details')}</summary>
            <div className="ccp-decision-fields">
              <select aria-label={t('decision.severityAria', { findingId: id })} style={styles.input} value={draft?.severity ?? active.severity ?? ''} disabled={busy}
                onChange={event => patch({ severity: event.target.value })}><option value="">{t('decision.keepSeverity')}</option>
                {['P0','P1','P2'].map(value => <option key={value} value={value}>{value}</option>)}
              </select>
              <textarea rows={2} aria-label={t('decision.noteAria', { findingId: id })} style={styles.input} value={draft?.note ?? ''} placeholder={t('decision.notePlaceholder')} disabled={busy}
                onChange={event => patch({ note: event.target.value })} />
            </div>
          </details>
          {session.reviewContext && <FindingFollowupCard key={followupKey} client={props.client}
            expanded={props.expandedFollowup === followupKey} draftCache={props.followups}
            onToggle={() => props.toggleFollowup(followupKey)}
            target={{ sessionId: session.id, sourcePlanHash: plan.sourcePlanHash, generation, findingId: id }}
            saved={detail.findingFollowups?.find(entry => entry.findingId === id)}
            suggestedQuestion={detail.suggestedQuestions && Object.hasOwn(detail.suggestedQuestions, id) ? detail.suggestedQuestions[id] : undefined}
            busy={busy} styles={styles} onStart={props.onFollowupReview} />}
        </div>
      </> : null}
    </div>
    {!props.toolsOpen && <div className="ccp-actions">
      {summary ? <>
        {omissions.length > 0 && <label className="ccp-caution">
          <strong>{t('decision.omissions', { count: omissions.length })}</strong>
          <span className="ccp-omissions">{excluded}</span>
          <input type="checkbox" checked={ok} disabled={busy} onChange={event => setConfirmed(event.target.checked ? drafts : undefined)} />
          {t('decision.confirmOmissions')}
        </label>}
        <button type="button" className="ccp-primary" disabled={!ok || decisionBlocked} onClick={props.onApprove}>{t('decision.finalize')}</button>
        {active && <button type="button" className="ccp-sub" onClick={() => choose(id)}>{t('decision.returnToFinding')}</button>}
      </> : bulk === drafts ? <div role="alertdialog" aria-label={t('decision.acceptAll')}>
        <p>{t('decision.setAllConfirm', { count: edited.length })}</p>
        <button type="button" autoFocus className="ccp-sub" onClick={() => setBulk(undefined)}>{t('list.cancel')}</button>
        <button type="button" className="ccp-primary" disabled={decisionBlocked} onClick={applyAll}>{t('decision.setAllApply')}</button>
      </div> : active && <>
        <div className="ccp-section-head"><b className="ccp-decision-target" data-review-decision-target={id}
          title={title(active)}>{t('decision.targetLabel', { clause: clause(active) })}</b>
          <button type="button" className="ccp-sub" disabled={decisionBlocked || !active.decided} onClick={() => patch({ disposition: undefined })}>{t('desk.undo')}</button>
        </div>
        {props.readingComment ? <div className="ccp-comment-return">
          <span>{t('decision.returnBeforeChoosing')}</span>
          <button type="button" className="ccp-sub" onClick={props.onReturnToFinding}>{t('decision.returnToFinding')}</button>
        </div> : null}
        <div className="ccp-disposition-grid" role="group" aria-label={t('decision.dispositionAria', { findingId: id })}>
          {statuses.map(value => <button type="button" key={value} className="ccp-choice" aria-pressed={active.disposition === value}
            disabled={decisionBlocked} onClick={() => patch({ disposition: value })}>{disposition(value)}</button>)}
        </div>
        {active.disposition === 'omit' && <span className="ccp-dim">{t('decision.omitHint')}</span>}
        <div className="ccp-section-head">
          <button type="button" className="ccp-sub" disabled={busy || active.index === 0} onClick={() => choose(rows[active.index - 1].id)}>← {t('decision.previous')}</button>
          {complete ? <button type="button" className="ccp-primary" disabled={decisionBlocked}
            onClick={() => { setChecking(drafts); setConfirmed(undefined) }}>{t('desk.confirm')} →</button>
            : next ? <button type="button" className="ccp-primary" disabled={busy} onClick={() => choose(next)}>{t('desk.next')} →</button>
              : <span className="ccp-dim">{t('desk.last')}</span>}
        </div>
      </>}
    </div>}
    {props.toolsOpen && !summary && rows.length > 0 && <div className="ccp-actions">
      <button type="button" className="ccp-sub" disabled={decisionBlocked} onClick={() => { props.onToolsOpen(false); if (edited.length) setBulk(drafts); else applyAll() }}>{t('decision.acceptAll')}</button>
    </div>}
  </div>
}
