/** Pure client projections for lawyer decisions and workbench progress. */

import { planGeneration, type AutomationStatus, type FindingDisposition } from '../session-types.ts'
import type { FindingDecisionRequest, SessionDetail } from '../workbench-protocol.ts'

/** Old records without a source or delivery digest cannot prove that saved UI state is still applicable. */
export function documentVersionIsVerifiable(
  session: SessionDetail['session'] | undefined,
  variant: 'source' | 'draft' | 'reviewed',
): boolean {
  if (variant === 'reviewed') return Boolean(session?.outputs.hashes?.reviewed)
  return Boolean(session?.preflight?.sourceHash)
}

/** Only whitespace-insensitive equality hides a duplicate; different wording stays visible. */
export function isDuplicateCommentText(text: string | undefined, commentText?: string): boolean {
  const comparable = (value: string): string => value.normalize('NFC')
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '').replace(/\s+/gu, ' ').trim()
  return text !== undefined && commentText !== undefined && comparable(text) === comparable(commentText)
}

export interface FindingDecisionDraft {
  readonly disposition?: FindingDisposition
  readonly severity?: string
  readonly note?: string
}

/** One compact row in the review queue; the active row expands into a detail card. */
export interface ReviewQueueRow {
  readonly id: string
  readonly index: number
  readonly finding: Record<string, unknown>
  readonly disposition?: FindingDisposition
  readonly decided: boolean
  readonly title?: string
  readonly severity?: string
}

/** Project findings into stable queue rows using the same fallback ids as approval. */
export function reviewQueueRows(
  findings: Array<Record<string, unknown>>,
  drafts: Record<string, FindingDecisionDraft>,
): ReviewQueueRow[] {
  return findings.map((finding, index) => {
    const id = findingId(finding, index)
    const disposition = drafts[id]?.disposition
    return {
      id,
      index,
      finding,
      disposition,
      decided: disposition !== undefined,
      title: findingTitle(finding),
      severity: drafts[id]?.severity || findingText(finding, 'severity'),
    }
  })
}

/**
 * Next undecided item after the active one, wrapping once. Skip the active
 * item even when it is the last undecided one.
 */
export function nextReviewFindingId(
  findings: Array<Record<string, unknown>>,
  drafts: Record<string, FindingDecisionDraft>,
  activeId?: string,
): string | undefined {
  const ids = findings.map((finding, index) => findingId(finding, index))
  if (ids.length === 0) return undefined
  const hasActive = activeId !== undefined && ids.includes(activeId)
  const start = hasActive ? ids.indexOf(activeId!) : 0
  for (let offset = hasActive ? 1 : 0; offset < ids.length; offset += 1) {
    const id = ids[(start + offset) % ids.length]
    if (drafts[id]?.disposition === undefined) return id
  }
  return undefined
}

/** Previous queue item, wrapping once; undefined when the plan has no findings. */
export function previousReviewFindingId(
  findings: Array<Record<string, unknown>>,
  activeId?: string,
): string | undefined {
  const ids = findings.map((finding, index) => findingId(finding, index))
  if (ids.length === 0) return undefined
  const start = activeId === undefined ? 0 : Math.max(0, ids.indexOf(activeId))
  return ids[(start - 1 + ids.length) % ids.length]
}

/** Filtering never re-adds a decided row to the pending count. */
export function visibleReviewRows(rows: readonly ReviewQueueRow[], filter: 'all' | 'pending'): ReviewQueueRow[] {
  return rows.filter(row => filter === 'all' || !row.decided)
}

/** Whether the page holds decisions that differ from the persisted plan. */
export function hasUnsavedDecisions(
  drafts: Record<string, FindingDecisionDraft>,
  persisted: Record<string, FindingDecisionDraft>,
): boolean {
  for (const [id, draft] of Object.entries(drafts)) {
    const saved = persisted[id]
    const note = draft.note?.trim() || undefined
    const savedNote = saved?.note?.trim() || undefined
    const severity = draft.severity || undefined
    const savedSeverity = saved?.severity || undefined
    if (!saved) {
      if (draft.disposition !== undefined || severity !== undefined || note !== undefined) return true
      continue
    }
    if (draft.disposition !== saved.disposition || severity !== savedSeverity || note !== savedNote) return true
  }
  for (const id of Object.keys(persisted)) {
    if (!Object.hasOwn(drafts, id)) return true
  }
  return false
}

/** Return whether persisted automation state supersedes an in-flight notice. */
export function automationNoticeSettled(status: AutomationStatus | undefined): boolean {
  return status === 'waiting-decisions' || status === 'delivered'
}

/** Return the zero-based workbench phase, or the phase count after delivery. */
export function phaseIndex(session: SessionDetail['session']): number {
  const stage = guideStage(session)
  if (stage !== undefined) {
    switch (stage) {
      case 'setup': return 0
      case 'analysis-ready':
      case 'analyzing':
      case 'analysis-failed': return 1
      case 'drafting':
      case 'draft-failed': return 1
      case 'review': return 2
      case 'delivery-ready':
      case 'delivering':
      case 'delivery-failed': return 3
      case 'delivered': return 5
    }
  }
  switch (session.state) {
    case 'created': return 0
    case 'intake_done': return 1
    case 'plan_ready': return session.planReview?.status === 'approved' ? 3 : 2
    case 'applying':
    case 'rejected': return 3
    case 'failed': return session.planReview?.status === 'approved' ? 3 : 1
    case 'applied':
    case 'partial': return 4
    case 'delivered': return 5
  }
}

/** Where a workbench-first review stands and what the lawyer should do next. */
export type GuideStage =
  | 'setup'
  | 'analysis-ready'
  | 'analyzing'
  | 'drafting'
  | 'review'
  | 'analysis-failed'
  | 'draft-failed'
  | 'delivery-ready'
  | 'delivering'
  | 'delivery-failed'
  | 'delivered'

/** Return the current guide stage; legacy records keep their original sections. */
export function guideStage(session: SessionDetail['session']): GuideStage | undefined {
  if (!session.preflight) return undefined
  const status = session.automation?.status
  const approved = session.planReview?.status === 'approved'
  const draft = session.draft?.sourcePlanHash === session.planReview?.sourcePlanHash
    ? session.draft?.status
    : undefined
  if (status === 'running-analysis') return 'analyzing'
  switch (session.state) {
    case 'created': return 'setup'
    case 'intake_done': return status === 'failed' ? 'analysis-failed' : 'analysis-ready'
    case 'plan_ready':
      if (approved) return status === 'running-delivery' ? 'delivering' : status === 'failed' ? 'delivery-failed' : 'delivery-ready'
      if (draft === 'rendering') return 'drafting'
      if (draft === 'ready' || draft === 'partial') return 'review'
      return 'draft-failed'
    case 'applying':
    case 'applied':
      return 'delivering'
    case 'partial':
    case 'rejected':
    case 'failed': return 'analysis-failed'
    case 'delivered': return 'delivered'
  }
}

/** Stable identity of one review plan; in-progress decisions survive everything else. */
export function decisionPlanKey(session: SessionDetail['session']): string | undefined {
  const plan = session.planReview
  if (plan === undefined) return undefined
  const generation = planGeneration(plan)
  return JSON.stringify([session.id, session.preflight?.sourceHash ?? null, plan.sourcePlanHash, plan.status, generation])
}

/** Count the findings whose pending draft differs from "accept as suggested". */
export function decisionChangeCounts(
  findings: Array<Record<string, unknown>>,
  drafts: Record<string, FindingDecisionDraft>,
): { readonly omit: number; readonly commentOnly: number; readonly reportOnly: number; readonly severity: number } {
  const counts = { omit: 0, commentOnly: 0, reportOnly: 0, severity: 0 }
  for (const [index, finding] of findings.entries()) {
    const draft = drafts[findingId(finding, index)]
    if (draft?.disposition === 'omit') counts.omit += 1
    if (draft?.disposition === 'comment-only') counts.commentOnly += 1
    if (draft?.disposition === 'report-only') counts.reportOnly += 1
    if (draft?.severity && draft.severity !== findingText(finding, 'severity')) counts.severity += 1
  }
  return counts
}

/** Return a persisted finding id or the same deterministic fallback used by analyze. */
export function findingId(finding: Record<string, unknown>, index: number): string {
  return typeof finding.id === 'string' && finding.id.trim() ? finding.id.trim() : `R${String(index + 1).padStart(3, '0')}`
}

/** Normalize one finding field for compact display. */
export function findingText(finding: Record<string, unknown>, key: string): string | undefined {
  const value = finding[key]
  if (Array.isArray(value)) return value.map(String).join('；')
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** Match the report renderer's title precedence for canonical and alias plans. */
export function findingTitle(finding: Record<string, unknown>): string | undefined {
  return findingText(finding, 'title') ?? findingText(finding, 'risk')
}

/** Build an approval request only when every displayed finding has a decision. */
export function decisionRequests(
  findings: Array<Record<string, unknown>>,
  drafts: Record<string, FindingDecisionDraft>,
): FindingDecisionRequest[] | undefined {
  const requests: FindingDecisionRequest[] = []
  for (const [index, finding] of findings.entries()) {
    const id = findingId(finding, index)
    const draft = drafts[id]
    if (draft?.disposition === undefined) return undefined
    requests.push({
      findingId: id,
      disposition: draft.disposition,
      ...(draft.severity === undefined || draft.severity === '' ? {} : { severity: draft.severity }),
      ...(draft.note === undefined || draft.note.trim() === '' ? {} : { note: draft.note.trim() }),
    })
  }
  return requests
}
