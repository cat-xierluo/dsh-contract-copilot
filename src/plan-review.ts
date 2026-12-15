/** Lawyer decision gate and deterministic plan projection. */

import { createHash } from 'node:crypto'
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type {
  ContractSession,
  FindingDecision,
  FindingDisposition,
  PlanReview,
  PlanReviewHistoryEntry,
} from './session-types.ts'

export interface FindingDecisionInput {
  readonly findingId: string
  readonly disposition: FindingDisposition
  readonly severity?: string
  readonly note?: string
}

interface PlanFile {
  readonly [key: string]: unknown
  readonly findings?: unknown[]
  readonly risks?: unknown[]
}

/** Domain failure with a stable RPC/tool error code. */
export class PlanReviewError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

export function reviewRiskLevel(value: unknown): 'P0' | 'P1' | 'P2' | undefined {
  const level = typeof value === 'string' ? value.trim().toUpperCase() : undefined
  return level === 'P0' || level === 'P1' || level === 'P2' ? level : undefined
}

/** Hash the exact persisted plan bytes so external edits invalidate approval. */
export function hashPlanFile(planPath: string): string {
  return createHash('sha256').update(readFileSync(planPath)).digest('hex')
}

/** Start a new lawyer-review cycle while retaining earlier audit entries. */
export function beginPlanReview(
  planPath: string,
  previous: PlanReview | undefined,
  now = new Date().toISOString(),
): PlanReview {
  const sourcePlanHash = hashPlanFile(planPath)
  const sourceFindings = planFindings(readPlan(planPath)).map(finding => ({ ...finding }))
  return {
    sourcePlanHash,
    sourceFindings,
    status: 'awaiting-decisions',
    decisions: {},
    history: [
      ...(previous?.history ?? []),
      { at: now, kind: 'plan-generated', planHash: sourcePlanHash },
    ],
  }
}

/** Require the current plan to be approved and unchanged before Python runs. */
export function assertApprovedPlan(session: ContractSession): Buffer {
  if (session.planPath === undefined || session.planReview?.status !== 'approved'
    || session.planReview.approvedPlanHash === undefined) {
    throw new PlanReviewError(
      'contract-copilot/plan-not-approved',
      '审查计划尚未经过律师逐项批准，不能生成修订版。',
    )
  }
  const bytes = readFileSync(session.planPath)
  if (createHash('sha256').update(bytes).digest('hex') !== session.planReview.approvedPlanHash) {
    throw new PlanReviewError(
      'contract-copilot/plan-changed',
      '获批后的审查计划已经变化，必须重新分析并批准。',
    )
  }
  return bytes
}

/** Approve every finding and atomically write the lawyer-projected plan. */
export function approvePlan(
  session: ContractSession,
  expectedSourcePlanHash: string,
  inputs: readonly FindingDecisionInput[],
  now = new Date().toISOString(),
): { readonly planPath: string; readonly planReview: PlanReview; readonly approvedFindings: number; readonly omittedFindings: number } {
  const planPath = session.planPath
  const review = session.planReview
  if (planPath === undefined || review === undefined) {
    throw new PlanReviewError('contract-copilot/plan-missing', '当前审查尚未生成可批准的计划。')
  }
  const source = readFileSync(planPath)
  if (review.sourcePlanHash !== expectedSourcePlanHash || createHash('sha256').update(source).digest('hex') !== expectedSourcePlanHash) {
    throw new PlanReviewError('contract-copilot/stale-plan', '工作台中的计划已经过期，请刷新后重新决定。')
  }

  const plan = parsePlan(source.toString('utf8'))
  const findings = planFindings(plan)
  const ids = findings.map((finding, index) => findingId(finding, index))
  const uniqueIds = new Set(ids)
  if (uniqueIds.size !== ids.length) {
    throw new PlanReviewError('contract-copilot/duplicate-finding-id', '审查计划包含重复 finding id，必须重新分析。')
  }

  const decisions = new Map<string, FindingDecisionInput>()
  for (const input of inputs) {
    validateDecisionInput(input)
    if (decisions.has(input.findingId)) {
      throw new PlanReviewError('contract-copilot/duplicate-decision', `finding ${input.findingId} 被重复决定。`)
    }
    if (!uniqueIds.has(input.findingId)) {
      throw new PlanReviewError('contract-copilot/unknown-finding', `finding 不存在: ${input.findingId}`)
    }
    decisions.set(input.findingId, input)
  }
  const undecided = ids.filter(id => !decisions.has(id))
  if (undecided.length > 0) {
    throw new PlanReviewError(
      'contract-copilot/incomplete-decisions',
      `仍有 ${undecided.length} 项未决定: ${undecided.join('、')}`,
    )
  }

  const audited: FindingDecision[] = ids.map((id) => {
    const input = decisions.get(id)
    if (input === undefined) throw new Error('unreachable: decision completeness checked')
    let severity = normalizedOptional(input.severity)
    if (session.preflight && severity !== undefined) {
      severity = reviewRiskLevel(severity)
      if (!severity) throw new PlanReviewError('contract-copilot/invalid-decision', '风险等级须为 P0、P1 或 P2。')
    }
    return {
      findingId: id,
      disposition: input.disposition,
      ...(severity === undefined ? {} : { severity }),
      ...(normalizedOptional(input.note) === undefined ? {} : { note: normalizedOptional(input.note) }),
      decidedAt: now,
      decidedBy: 'workbench-user',
    }
  })
  const auditedById = Object.fromEntries(audited.map(decision => [decision.findingId, decision]))
  const approvedFindings = findings.flatMap((finding, index) => {
    const decision = auditedById[findingId(finding, index)]
    if (decision === undefined || decision.disposition === 'omit') return []
    return [projectFinding(finding, decision, Boolean(session.preflight))]
  })
  const projectedPlan = replaceFindings(plan, approvedFindings)
  const changed = audited.some((decision, index) => decision.disposition !== 'accept'
    || (decision.severity !== undefined && decision.severity !== findings[index]?.severity))
  const finalPlan = session.preflight && changed ? refreshApprovedSummary(projectedPlan) : projectedPlan
  const approvedPlan = session.preflight ? {
    ...finalPlan,
    meta: { ...(typeof finalPlan.meta === 'object' && finalPlan.meta !== null ? finalPlan.meta : {}), review_state: '已逐项复核' },
  } : finalPlan
  const serialized = `${JSON.stringify(approvedPlan, null, 2)}\n`
  const approvedPlanHash = createHash('sha256').update(serialized).digest('hex')
  const approvedPath = session.preflight
    ? path.join(path.dirname(planPath), `approved-plan-${approvedPlanHash}.json`)
    : planPath
  atomicWrite(approvedPath, serialized)
  const historyEntry: PlanReviewHistoryEntry = {
    at: now,
    kind: 'plan-approved',
    sourcePlanHash: expectedSourcePlanHash,
    approvedPlanHash,
    decisions: audited,
  }
  return {
    planPath: approvedPath,
    planReview: {
      sourcePlanHash: expectedSourcePlanHash,
      sourceFindings: review.sourceFindings,
      status: 'approved',
      decisions: auditedById,
      approvedPlanHash,
      history: [...review.history, historyEntry],
    },
    approvedFindings: approvedFindings.length,
    omittedFindings: findings.length - approvedFindings.length,
  }
}

function readPlan(planPath: string): PlanFile {
  return parsePlan(readFileSync(planPath, 'utf8'))
}

function parsePlan(text: string): PlanFile {
  const value = JSON.parse(text) as unknown
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PlanReviewError('contract-copilot/invalid-plan', '审查计划必须是 JSON 对象。')
  }
  return value as PlanFile
}

export function planFindings(plan: PlanFile): Record<string, unknown>[] {
  const raw = Array.isArray(plan.findings) ? plan.findings : Array.isArray(plan.risks) ? plan.risks : []
  if (!raw.every(item => typeof item === 'object' && item !== null && !Array.isArray(item))) {
    throw new PlanReviewError('contract-copilot/invalid-plan', '审查计划 findings 格式无效。')
  }
  return raw as Record<string, unknown>[]
}

function replaceFindings(plan: PlanFile, findings: Record<string, unknown>[]): PlanFile {
  if (Array.isArray(plan.findings)) return { ...plan, findings }
  if (Array.isArray(plan.risks)) return { ...plan, risks: findings }
  return { ...plan, findings }
}

function refreshApprovedSummary(plan: PlanFile): PlanFile {
  const summary = plan.summary
  return {
    ...plan,
    summary: {
      ...(typeof summary === 'object' && summary !== null && !Array.isArray(summary) ? summary : {}),
      overall_risk: '以经确认的各项风险分级为准。',
      core_conclusion: '签署意见以审查人对最终合同版本的确认结果为准。',
      // The Skill derives recommendations from the retained findings when empty.
      key_recommendations: [],
    },
  }
}

export function findingId(finding: Record<string, unknown>, index: number): string {
  const raw = finding.id
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : `R${String(index + 1).padStart(3, '0')}`
}

function validateDecisionInput(input: FindingDecisionInput): void {
  if (input.findingId.trim() === '' || input.findingId.length > 200) {
    throw new PlanReviewError('contract-copilot/invalid-decision', 'findingId 格式无效。')
  }
  if (!(['accept', 'comment-only', 'report-only', 'omit'] as const).includes(input.disposition)) {
    throw new PlanReviewError('contract-copilot/invalid-decision', `不支持的处理方式: ${String(input.disposition)}`)
  }
  if (input.severity !== undefined && input.severity.length > 40) {
    throw new PlanReviewError('contract-copilot/invalid-decision', '风险等级超过长度上限。')
  }
  if (input.note !== undefined && input.note.length > 20_000) {
    throw new PlanReviewError('contract-copilot/invalid-decision', '律师备注超过长度上限。')
  }
}

function normalizedOptional(value: string | undefined): string | undefined {
  const normalized = value?.trim()
  return normalized === '' ? undefined : normalized
}

function projectFinding(finding: Record<string, unknown>, decision: FindingDecision, workbench: boolean): Record<string, unknown> {
  const projected = { ...finding }
  if (decision.severity !== undefined) projected.severity = decision.severity
  if (workbench) {
    const severity = reviewRiskLevel(projected.severity ?? projected.risk_level)
    if (!severity) throw new PlanReviewError('contract-copilot/invalid-plan', '审查项缺少有效风险等级，请重新分析。')
    projected.severity = severity
    projected.risk_level = severity
  }
  if (decision.disposition === 'comment-only') {
    projected.action = 'comment'
    delete projected.replacement_text
    delete projected.insert_text
    delete projected.force_edit
    delete projected.deterministic_edit
    delete projected.is_typo_fix
    delete projected.term_unification
  } else if (decision.disposition === 'report-only') {
    projected.action = 'report-only'
    delete projected.force_edit
    delete projected.deterministic_edit
  }
  return projected
}

function atomicWrite(file: string, content: string): void {
  const tmp = `${file}.decision-${process.pid}-${Date.now()}.tmp`
  writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 })
  try {
    renameSync(tmp, file)
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* the failed rename owns best-effort temp cleanup */ }
    throw error
  }
}
