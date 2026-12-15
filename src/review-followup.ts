import { createHash } from 'node:crypto'
import {
  MAX_ANSWER_CHARS, MAX_CONTEXT_CHARS, MAX_FOLLOWUP_MATERIALS, MAX_QUESTION_CHARS, MAX_SCOPE_NAME_CHARS,
  reviewContextChars, type ReviewContextSnapshot,
} from './review-context-types.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertApprovedPlan, hashPlanFile } from './plan-review.ts'
import { readReviewSourceBytes, removeReviewRun } from './review-draft.ts'
import { ReviewContextError } from './review-context.ts'
import type { SessionStore } from './session.ts'
import { planGeneration, type ContractSession, type FindingFollowup, type ReviewRoundSource } from './session-types.ts'

const MAX_FOLLOWUPS_PER_RECORD = 64

function field(value: unknown, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new ReviewContextError('FOLLOWUP_FIELD', '问题、来源或答复为空或超过长度上限。')
  }
  return value.trim()
}

function findingTarget(session: ContractSession, input: Record<string, unknown>) {
  const { preflight, intake, reviewContext, planReview } = session
  if (!preflight || !intake || !reviewContext || !planReview || !['plan_ready', 'delivered'].includes(session.state)) {
    throw new ReviewContextError('FOLLOWUP_UNAVAILABLE', '本轮审查或原风险项暂不可用，请刷新后重试。')
  }
  const findingId = field(input.findingId, 200)
  const generation = planGeneration(planReview)
  const finding = planReview.sourceFindings.find(entry => entry.id === findingId)
  if (input.sourcePlanHash !== planReview.sourcePlanHash || input.generation !== generation || !finding) {
    throw new ReviewContextError('FOLLOWUP_STALE', '审查方案已变化，请回到当前风险项重新填写。')
  }
  return { preflight, intake, reviewContext, finding, findingId, generation, sourcePlanHash: planReview.sourcePlanHash }
}

function excerpt(value: unknown, limit: number): string | undefined {
  return typeof value === 'string' && value.trim() ? Array.from(value.trim()).slice(0, limit).join('') : undefined
}

export function activeFindingFollowups(session: ContractSession): readonly FindingFollowup[] {
  const plan = session.planReview
  if (!plan || !session.findingFollowups) return []
  const generation = planGeneration(plan)
  return session.findingFollowups.filter(entry => entry.sourcePlanHash === plan.sourcePlanHash && entry.generation === generation)
}

export function saveFindingFollowup(store: SessionStore, session: ContractSession, input: Record<string, unknown>): FindingFollowup {
  const { findingId, generation, sourcePlanHash } = findingTarget(session, input)
  const entries = session.findingFollowups ?? []
  const previous = activeFindingFollowups(session).find(entry => entry.findingId === findingId)
  if (input.expectedRevision !== (previous?.revision ?? 0)) {
    throw new ReviewContextError('FOLLOWUP_STALE', '这条追问已在另一处更新，请刷新后核对。')
  }
  if (!previous && entries.length >= MAX_FOLLOWUPS_PER_RECORD) {
    throw new ReviewContextError('FOLLOWUP_LIMIT', '本记录的追问已达上限。')
  }
  const question = field(input.question, MAX_QUESTION_CHARS)
  let answer: FindingFollowup['answer']
  if (input.answer !== undefined) {
    if (!input.answer || typeof input.answer !== 'object' || Array.isArray(input.answer)) {
      throw new ReviewContextError('FOLLOWUP_FIELD', '请填写答复和可回查的来源。')
    }
    const raw = input.answer as Record<string, unknown>
    if (raw.confirmed !== true) throw new ReviewContextError('FOLLOWUP_UNCONFIRMED', '请先核对来源并确认答复。')
    const source = field(raw.source, MAX_SCOPE_NAME_CHARS)
    const text = field(raw.text, MAX_ANSWER_CHARS)
    answer = { source, text, confirmedAt: new Date().toISOString() }
  } else if (previous?.answer) {
    throw new ReviewContextError('FOLLOWUP_UNCONFIRMED', '这条追问已有确认答复，修改后请重新确认答复。')
  }
  const saved: FindingFollowup = { findingId, generation, sourcePlanHash, question,
    revision: (previous?.revision ?? 0) + 1, ...(answer && { answer }) }
  store.save({ ...session, findingFollowups: [...entries.filter(entry => entry !== previous), saved] })
  return saved
}

export function followupRoundId(sessionId: string, entry: FindingFollowup): string {
  return 'supplement-' + createHash('sha256').update(JSON.stringify([
    sessionId, entry.sourcePlanHash, entry.generation, entry.findingId, entry.revision,
  ])).digest('hex').slice(0, 28)
}

export function prepareFollowupRound(store: SessionStore, parent: ContractSession, input: Record<string, unknown>): {
  record: ContractSession
  existing: boolean
} {
  const { preflight, intake, reviewContext, finding, findingId, generation, sourcePlanHash } = findingTarget(parent, input)
  const followup = activeFindingFollowups(parent).find(entry => entry.findingId === findingId)
  if (!followup?.answer || followup.revision !== input.expectedRevision) {
    throw new ReviewContextError('FOLLOWUP_UNCONFIRMED', '请先保存当前追问已核对、有来源的答复，再发起复审。')
  }
  const id = followupRoundId(parent.id, followup)
  const existing = store.get(id)
  if (existing) return { record: existing, existing: true }
  if (parent.planReview?.status === 'approved') assertApprovedPlan(parent)
  else if (!parent.planPath || hashPlanFile(parent.planPath) !== sourcePlanHash) {
    throw new ReviewContextError('FOLLOWUP_STALE', '审查方案文件已变化，请从当前方案重新复审。')
  }
  const sourceBytes = readReviewSourceBytes(parent)
  const previous = reviewContext.followupMaterials ?? []
  if (previous.length >= MAX_FOLLOWUP_MATERIALS) {
    throw new ReviewContextError('FOLLOWUP_LIMIT', '连续补料已达本轮上限，可整理材料后新建审查。')
  }
  const snapshot: ReviewContextSnapshot = {
    ...reviewContext,
    followupMaterials: [...previous, {
      id: `F${previous.length + 1}`, kind: 'business', status: 'confirmed', origin: 'paste',
      source: followup.answer.source, text: `案内追问（原风险项 ${findingId}）：${followup.question}\n已核对答复：${followup.answer.text}`,
    }],
  }
  if (reviewContextChars(snapshot) > MAX_CONTEXT_CHARS) {
    throw new ReviewContextError('FOLLOWUP_LIMIT', '合并后的审查材料过长，请缩短答复后再试。')
  }
  const roundSource: ReviewRoundSource = {
    sessionId: parent.id, contractName: parent.contractName, findingId, sourcePlanHash, generation,
    answerRevision: followup.revision,
    anchor: {
      clause: excerpt(finding.clause ?? finding.clause_position, 200),
      quote: excerpt(finding.target_text ?? finding.search, 1200),
      risk: excerpt(finding.risk ?? finding.title, 300),
      suggestion: excerpt(finding.replacement_text ?? finding.recommended_text ?? finding.suggestion ?? finding.comment, 1000),
    },
  }
  const now = new Date().toISOString()
  const directory = store.importDirectory()
  const contractPath = path.join(directory, path.basename(parent.contractPath))
  const created: ContractSession = {
    version: 1, id, contractPath, contractKey: parent.contractKey,
    contractName: parent.contractName, state: 'intake_done', preflight, intake,
    reviewContext: snapshot, roundSource, outputs: {}, progressCounter: 1, lastInjectedCounter: 0,
    history: [{ at: now, tool: 'contract_copilot_followup_review', from: 'created', to: 'intake_done' }],
    createdAt: now, updatedAt: now,
  }
  mkdirSync(directory, { mode: 0o700 })
  let ownsSource = false
  try {
    writeFileSync(contractPath, sourceBytes, { flag: 'wx', mode: 0o600 })
    const record = store.createReviewRound(created)
    ownsSource = record === created
    return { record, existing: !ownsSource }
  } finally {
    if (!ownsSource) removeReviewRun(directory)
  }
}
