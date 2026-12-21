import { createHash, randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertApprovedPlan, findingId as planFindingId, planFindings } from './plan-review.ts'
import { listReviewRules, ReviewContextError, saveReviewedClientRule } from './review-context.ts'
import { isClientPartyRole, MAX_MATERIAL_CHARS, MAX_SCOPE_NAME_CHARS } from './review-context-types.ts'
import type {
  ReviewExperienceCandidate,
  ReviewExperienceResult,
  ReviewExperienceSkipCode,
  ReviewRuleDecision,
  SkippedExperienceEntry,
} from './review-experience-types.ts'
import { SessionStore } from './session.ts'
import { planGeneration, type ContractSession } from './session-types.ts'

function candidateId(session: ContractSession, findingId: string, decidedAt: string): string {
  const review = session.planReview!
  return createHash('sha256').update(JSON.stringify([
    session.id, review.approvedPlanHash, planGeneration(review), findingId, decidedAt,
  ])).digest('hex')
}

function isCaseOnly(note: string): boolean {
  return /仅(?:限|适用(?:于)?)?(?:本案|本次|本合同|此案|此次|此单)|单次(?:通融|例外)|(?:本案|本次)(?:例外|特批)|不(?:作为|用于|可用于)(?:常规|通用|后续)|\b(?:this (?:case|contract|time) only|one[- ]time exception)\b/iu.test(note)
}

function usefulNote(note: string): boolean {
  const content = note.replace(/[\p{P}\p{S}\s]/gu, '')
  return content.length >= 4 && !/^(?:同意|已确认|按建议|同意建议|按照建议|已核实|agree|approved|accept|accepted)$/iu.test(content)
}

/**
 * Detects unresolved questions the lawyer has not yet verified.
 * Matches "待确认", "待核实", "问…是否", "需要确认" and similar phrasing.
 */
const PENDING_PATTERN = /[？?]|是否|能否|可否|(?:待|需[要]?|先|等[^，。]{0,6})(?:问|确认|核实|查)|待(?:定|确认|核实|问)/u

/** Detects one-time easing or concession that should not become a standard rule. */
const TEMPORARY_PATTERN = /先.{1,10}(?:也|再|暂)?(?:可以|行|接受|同意|通融|放宽)|(?:本次|此次|暂时|暂且)(?:同意|接受|放宽|通融|允许)|先.{0,8}(?:放宽|接受|同意|通融|让步)/u

/**
 * Detects statements about specific facts of this contract (dates, milestones,
 * amounts) without a generalizable processing requirement.
 */
const CASE_FACT_PATTERN = /(?:本(?:单|次|案|合同)|该(?:合同|单|次)|这份合同)(?:.{0,12})?(?:定于|约定|交期|截止|到期)|(?:\d{1,2}月\d{1,2}日|[一二三四五六七八九十]{1,3}月[一二三四五六七八九十]{1,3}日?|下?月.{0,6}(?:日|号)|定于.{0,8}(?:日|号|上线))|(?:本(?:单|次|案|合同)|该(?:单|合同)|这份合同).{0,16}(?:\d|[一二三四五六七八九十百千万亿]+)\s*(?:元|万元|亿元)/u

/** Detects generic management or attention language without a concrete processing step. */
const VAGUE_PATTERN = /^(?:加强|重视|注意|关注|完善|优化|提升|确保|落实|做好|保持|维持)/u

/** Detects explicit processing requirements (modal verb + action within 30 chars). */
const REQUIREMENT_PATTERN = /(?:须|必须|应(?:当|该)?|需要?|要求)(?:.{0,30})(?:提交|提供|完成|确认|签署|验收|审查|检查|核实|验证|报告|审核|联署|审批|盖章|签字|交付)/u
const UNCERTAIN_PATTERN = /(?:无需|不需要|不必|可以不|不能不|不得不|不应不|不须不|不能|不应|无须|可不).{0,30}(?:提交|提供|完成|确认|签署|验收|审查|检查|核实|验证|报告|审核|联署|审批|盖章|签字|交付)/u
const APPLICABILITY_PATTERN = /(?:前|后|时|期内|期间|若|如果|当|负责人|供应商|采购方|甲方|乙方|双方|委托方|受托方)/u
const SINGLE_MATTER_REQUIREMENT = /(?:本次|此次|这次|本单|此单|这单|本案|这案|这笔|本合同|这份合同|该合同).{0,24}(?:须|必须|应当|应该|需要|要求)/u

export type ExperienceClassification = {
  readonly code: ReviewExperienceSkipCode | 'reusable'
  readonly explanation: string
}

/** Classify a lawyer's review note into a reusability category with a structured reason. */
export function classifyReusability(note: string): ExperienceClassification {
  if (!usefulNote(note)) return { code: 'non-substantive', explanation: '内容过于简短或不构成实质审查意见。' }
  if (isCaseOnly(note)) return { code: 'case-only', explanation: '已标记为仅本案适用，不适合泛化为常规规则。' }
  if (PENDING_PATTERN.test(note)) return { code: 'pending-verification', explanation: '尚有未确认事项，核实后再决定是否可复用。' }
  if (TEMPORARY_PATTERN.test(note)) return { code: 'temporary-concession', explanation: '临时让步或通融，不应推广为常规做法。' }
  if (CASE_FACT_PATTERN.test(note)) return { code: 'case-fact', explanation: '包含单案事实或具体日期，请先分离再概括规则。' }
  if (SINGLE_MATTER_REQUIREMENT.test(note)) return { code: 'case-only', explanation: '这是本次交易的限定要求，不能直接推广为常规口径。' }
  if (UNCERTAIN_PATTERN.test(note)) return { code: 'vague', explanation: '存在否定表达，请人工确认适用条件与处理要求。' }
  if (VAGUE_PATTERN.test(note)) return { code: 'vague', explanation: '缺少具体处理要求，无法形成可操作规则。' }
  if (REQUIREMENT_PATTERN.test(note) && APPLICABILITY_PATTERN.test(note)) {
    return { code: 'reusable', explanation: '备注含处理要求和可识别的适用情境，请核对适用条件后提炼。' }
  }
  return { code: 'vague', explanation: '缺少明确的处理要求或适用条件。' }
}

type ExperienceMarker = { readonly candidateId: string; readonly status: 'case-only' | 'dismissed' }

function markerPath(sessionsDir: string): string {
  return path.join(sessionsDir, '.review-context', 'experience.json')
}

function loadMarkers(sessionsDir: string): readonly ExperienceMarker[] {
  const file = markerPath(sessionsDir)
  try {
    if (statSync(file).size > 4 * 1024 * 1024) throw new Error('oversized')
    const records: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(records) || records.length > 30000 || !records.every(record =>
      record && typeof record === 'object' && /^[a-f0-9]{64}$/u.test(record.candidateId)
      && (record.status === 'case-only' || record.status === 'dismissed'))
      || new Set(records.map(record => record.candidateId)).size !== records.length) throw new Error('invalid')
    return records as ExperienceMarker[]
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new ReviewContextError('EXPERIENCE_STORE_INVALID', '经验决定库无法读取，请检查本地存储。')
  }
}

function saveMarkers(sessionsDir: string, markers: readonly ExperienceMarker[]): void {
  const file = markerPath(sessionsDir)
  const temp = `${file}.${randomUUID()}.tmp`
  const data = `${JSON.stringify(markers)}\n`
  if (markers.length > 30000 || Buffer.byteLength(data) > 4 * 1024 * 1024) {
    throw new ReviewContextError('EXPERIENCE_LIMIT', '经验决定记录已达上限。')
  }
  try {
    writeFileSync(temp, data, { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
  } catch {
    try { unlinkSync(temp) } catch {}
    throw new ReviewContextError('EXPERIENCE_STORE_WRITE', '经验决定无法保存，请重试。')
  }
}

export function withReviewExperienceLock<T>(sessionsDir: string, sessionId: string,
  operation: (session: ContractSession) => T): T {
  const directory = path.join(sessionsDir, '.review-context')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const lock = path.join(directory, 'experience.lock')
  try {
    closeSync(openSync(lock, 'wx', 0o600))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new ReviewContextError('EXPERIENCE_LOCKED', '经验正在处理，请稍后刷新重试。')
    }
    throw error
  }
  try {
    const fresh = new SessionStore(sessionsDir).readSnapshot(sessionId)
    if (!fresh) throw new ReviewContextError('EXPERIENCE_STALE', '审查记录已删除或不可用，请刷新。')
    return operation(fresh)
  } finally {
    unlinkSync(lock)
  }
}

function approvedContext(session: ContractSession, expectedHash: unknown) {
  const review = session.planReview
  const client = session.reviewContext?.client
  const intake = session.intake
  if (!session.preflight || !client || !intake || !isClientPartyRole(intake.partyRole)
    || review?.status !== 'approved' || !review.approvedPlanHash || review.approvedPlanHash !== expectedHash) {
    throw new ReviewContextError('EXPERIENCE_STALE', '本轮批准方案或客户范围不可用，请刷新后重试。')
  }
  const plan = JSON.parse(assertApprovedPlan(session).toString('utf8')) as Record<string, unknown>
  const entries = planFindings(plan)
  return { review, client, intake: { ...intake, partyRole: intake.partyRole }, entries }
}

/** Resolve only the source stored by the Host, never a caller-selected case path or finding. */
export function readRuleDecision(sessionsDir: string, id: unknown, revision: unknown): ReviewRuleDecision {
  const stale = () => new ReviewContextError('EXPERIENCE_STALE', '原决定或口径已变化，无法核对。')
  const rule = listReviewRules(sessionsDir).find(item => item.id === id && item.revision === revision)
  const source = rule?.decisionSource
  if (!source || !rule?.binding || rule.scope !== 'client') throw stale()
  const session = new SessionStore(sessionsDir).readSnapshot(source.sessionId)
  if (!session || session.id !== source.sessionId) throw stale()
  const { review, client, intake, entries } = approvedContext(session, source.approvedPlanHash)
  if (client.id !== rule.binding.clientId || intake.partyRole !== rule.binding.partyRole
    || session.reviewContext?.contractType !== rule.contractType
    || source.generation !== undefined && source.generation !== planGeneration(review)) throw stale()
  const decision = review.decisions[source.findingId]
  if (!Object.hasOwn(review.decisions, source.findingId) || decision.findingId !== source.findingId
    || decision.disposition === 'omit' || decision.decidedAt !== source.decisionAt) throw stale()
  const retained = review.sourceFindings.map(planFindingId).filter(key => review.decisions[key]?.disposition !== 'omit')
  if (retained.length !== entries.length || new Set(retained).size !== retained.length) throw stale()
  const entry = entries[retained.indexOf(source.findingId)]
  if (!entry || (typeof entry.id === 'string' && entry.id.trim() !== source.findingId)) throw stale()
  const brief = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, MAX_SCOPE_NAME_CHARS) : undefined
  return {
    contractName: session.contractName, findingId: source.findingId, decidedAt: decision.decidedAt,
    disposition: decision.disposition, clause: brief(entry.clause ?? entry.clause_position), risk: brief(entry.risk ?? entry.title),
  }
}

export function reviewExperience(session: ContractSession, sessionsDir: string, expectedHash: unknown): ReviewExperienceResult {
  const { review, client, intake, entries } = approvedContext(session, expectedHash)
  const rules = listReviewRules(sessionsDir)
  const markers = loadMarkers(sessionsDir)
  const generation = planGeneration(review)
  const candidates: ReviewExperienceCandidate[] = []
  const skipped: SkippedExperienceEntry[] = []
  const comparisonRules = rules.filter(rule => rule.active && rule.binding?.clientId === client.id
    && rule.binding.partyRole === intake.partyRole && rule.contractType === session.reviewContext!.contractType)
  const retainedIds = (Array.isArray(review.sourceFindings) ? review.sourceFindings : []).map(planFindingId)
    .filter(id => review.decisions[id]?.disposition !== 'omit')
  if (retainedIds.length !== entries.length || new Set(retainedIds).size !== retainedIds.length) {
    throw new ReviewContextError('EXPERIENCE_STALE', '批准方案与审查决定不一致，请刷新后重新查看。')
  }
  for (const [findingId, decision] of Object.entries(review.decisions)) {
    const note = decision.note?.trim()
    if (decision.disposition === 'omit' || !note) continue
    const classification = classifyReusability(note)
    const approvedEntry = entries[retainedIds.indexOf(findingId)]
    if (!approvedEntry || typeof approvedEntry !== 'object' || Array.isArray(approvedEntry)) continue
    const finding = approvedEntry as Record<string, unknown>
    if (typeof finding.id === 'string' && finding.id.trim() !== findingId) continue
    const titleValue = [finding.risk, finding.title, finding.clause, finding.clause_position]
      .find(value => typeof value === 'string' && value.trim())
    const title = (typeof titleValue === 'string' ? titleValue.trim() : findingId).slice(0, MAX_SCOPE_NAME_CHARS)
    const id = candidateId(session, findingId, decision.decidedAt)
    const saved = rules.find(rule => rule.decisionSource?.sessionId === session.id
      && rule.decisionSource.findingId === findingId && rule.decisionSource.approvedPlanHash === review.approvedPlanHash
      && rule.decisionSource.decisionAt === decision.decidedAt
      && (rule.decisionSource.generation === undefined || rule.decisionSource.generation === generation))
    const marker = markers.find(entry => entry.candidateId === id)
    if (classification.code !== 'reusable' && !saved && !marker) {
      skipped.push({ findingId, title, note: note.slice(0, 20_000), reason: classification.code, explanation: classification.explanation })
      continue
    }
    const matches = comparisonRules.length > 0
    candidates.push({
      id, findingId, title, preferred: note.slice(0, MAX_MATERIAL_CHARS), decisionNote: note.slice(0, 20_000),
      rationale: classification.explanation,
      status: saved ? 'saved' : marker?.status ?? 'pending',
      ...(saved && { savedRule: { id: saved.id, revision: saved.revision, title: saved.title, active: saved.active } }),
      ...(matches && { matches }),
    })
  }
  return {
    candidates, skipped,
    ...(candidates.some(candidate => candidate.status === 'pending') && {
      rules: comparisonRules.map(({ id, revision, title, preferred, fallback, escalation }) =>
        ({ id, revision, title, preferred, fallback, escalation })),
    }),
  }
}

export function readReviewExperience(sessionsDir: string, sessionId: string, expectedHash: unknown): ReviewExperienceResult {
  const session = new SessionStore(sessionsDir).readSnapshot(sessionId)
  if (!session) throw new ReviewContextError('EXPERIENCE_STALE', '审查记录已删除或不可用，请刷新。')
  return reviewExperience(session, sessionsDir, expectedHash)
}

export function reviewExperienceBlocked(session: ContractSession, sessionsDir: string, findingId: string,
  preferred?: unknown, ...otherRuleTexts: unknown[]): boolean {
  return reviewExperienceBlockReason(session, sessionsDir, findingId, preferred, ...otherRuleTexts) !== null
}

export function reviewExperienceBlockReason(session: ContractSession, sessionsDir: string, findingId: string,
  preferred?: unknown, ...otherRuleTexts: unknown[]): 'case-only' | 'dismissed' | 'not-reusable' | null {
  const decision = session.planReview?.decisions[findingId]
  if (!decision) return null
  if (decision.note && isCaseOnly(decision.note)) return 'case-only'
  const compact = (value: string): string => value.normalize('NFKC').replace(/[\p{P}\p{S}\s]/gu, '').toLowerCase()
  const note = compact(decision.note ?? '')
  if (note.length >= 4 && [preferred, ...otherRuleTexts].some(text => typeof text === 'string'
    && classifyReusability(decision.note!).code !== 'reusable' && compact(text).includes(note))) return 'not-reusable'
  return loadMarkers(sessionsDir).find(entry => entry.candidateId === candidateId(session, findingId, decision.decidedAt))?.status ?? null
}

function reviewedMatchSelections(raw: unknown): { id: string; revision: number }[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 256) {
    throw new ReviewContextError('EXPERIENCE_COMPARE_REQUIRED', '同范围口径对比记录无效，请刷新后重新比较。')
  }
  const result = raw.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ReviewContextError('EXPERIENCE_COMPARE_REQUIRED', '同范围口径对比记录无效，请刷新后重新比较。')
    }
    const { id, revision, ...extra } = entry as Record<string, unknown>
    if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(id)
      || !Number.isSafeInteger(revision) || (revision as number) < 1 || Object.keys(extra).length > 0) {
      throw new ReviewContextError('EXPERIENCE_COMPARE_REQUIRED', '同范围口径对比记录无效，请刷新后重新比较。')
    }
    return { id, revision: revision as number }
  })
  if (new Set(result.map(entry => entry.id)).size !== result.length) {
    throw new ReviewContextError('EXPERIENCE_COMPARE_REQUIRED', '同范围口径对比记录重复，请刷新后重新比较。')
  }
  return result
}

export function decideReviewExperience(session: ContractSession, sessionsDir: string,
  input: Record<string, unknown>): ReviewExperienceResult {
  const context = approvedContext(session, input.approvedPlanHash)
  const candidate = reviewExperience(session, sessionsDir, input.approvedPlanHash).candidates.find(entry => entry.id === input.candidateId)
  if (!candidate) throw new ReviewContextError('EXPERIENCE_STALE', '这条经验已失效，请刷新后重新查看。')
  if (input.action === 'save') {
    if (candidate.status !== 'pending' && candidate.status !== 'saved') {
      throw new ReviewContextError('EXPERIENCE_DISMISSED', '该经验已标记为本案或忽略。')
    }
    const reviewedMatches = reviewedMatchSelections(input.reviewedMatches)
    const decision = context.review.decisions[candidate.findingId]!
    saveReviewedClientRule(sessionsDir, context.client, context.intake.partyRole, session.reviewContext!.contractType, {
      sessionId: session.id, findingId: candidate.findingId, approvedPlanHash: context.review.approvedPlanHash!,
      decisionAt: decision.decidedAt, confirmedAt: new Date().toISOString(), reviewer: context.intake.reviewer.author,
      generation: planGeneration(context.review), contractName: session.contractName.slice(0, MAX_SCOPE_NAME_CHARS),
      findingTitle: candidate.title,
    }, input, { rejectDuplicateTitle: true, reviewedMatches })
  } else if (input.action === 'case-only' || input.action === 'dismiss') {
    if (candidate.status === 'saved') throw new ReviewContextError('EXPERIENCE_SAVED', '该经验已保存，请在客户口径管理中停用。')
    const status = input.action === 'case-only' ? 'case-only' : 'dismissed'
    if (candidate.status !== status) {
      saveMarkers(sessionsDir, [
        ...loadMarkers(sessionsDir).filter(entry => entry.candidateId !== candidate.id),
        { candidateId: candidate.id, status },
      ])
    }
  } else {
    throw new ReviewContextError('EXPERIENCE_ACTION', '请选择保存、仅本案或忽略。')
  }
  return reviewExperience(session, sessionsDir, input.approvedPlanHash)
}
