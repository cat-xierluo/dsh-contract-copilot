import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  CLIENT_PARTY_ROLES, CONTRACT_TYPES, MATERIAL_INPUTS, MATERIAL_KINDS, MATERIAL_STATUSES,
  MAX_CONTEXT_CHARS, MAX_FOLLOWUP_MATERIALS, MAX_MATERIAL_CHARS, MAX_REVIEW_MATERIALS,
  MAX_REVIEW_RULE_SELECTIONS, MAX_SCOPE_NAME_CHARS, reviewContextChars, reviewMaterials, reviewRuleMatches, sameReviewScope,
  type ContractType, type ReviewContextSnapshot, type ReviewMaterialInput,
  type ReviewRule, type ReviewRuleInput, type ReviewRuleSelection, type ReviewClientBinding,
  type ReviewClient, type ReviewClientInput, type ReviewDecisionSource, type FindingEvidence,
} from './review-context-types.ts'

const MAX_RULES = 256
const MAX_RULE_STORE_BYTES = 4 * 1024 * 1024
const RULE_DIRECTORY = '.review-context'
const RULE_FILE = 'rules.json'
const CLIENT_FILE = 'clients.json'

const ERROR_MESSAGES: Record<string, string> = {
  INVALID_INPUT: '审查上下文填写有误或超过长度限制，请检查并收短材料或口径。',
  STORE_INVALID: '审查口径库损坏或无法读取，请检查本地存储。',
  STORE_WRITE_FAILED: '无法保存审查口径，请检查本地存储后重试。',
  STORE_LOCKED: '审查口径正在保存，请稍后重试；若问题持续，请确认所有宿主已停止后检查残留锁。',
  STORE_UNLOCK_FAILED: '审查口径可能已保存，但锁未能释放；请刷新并检查本地存储。',
  RULE_STALE: '审查口径已变更，请刷新口径后重新选择。',
  CLIENT_MISMATCH: '委托方档案已失效或与本轮输入不一致，请重新选择。',
  MEMORY_EXISTS: '该决定已保存到客户档案，可在客户口径管理中查看或修改。',
  EXPERIENCE_COMPARE_REQUIRED: '同范围客户口径已变化或尚未逐条核对，请刷新并比较完整的首选、退让和升级条件后再确认。',
  EVIDENCE_INVALID: '审查项引用了本轮以外或无效的材料或口径，请重新提交。',
  RULE_LIMIT: '审查口径库已达上限，请精简口径后重试。',
  RULE_MISMATCH: '审查口径已停用或不适用，请检查委托方、行业和合同类型。',
  SCREENSHOT_UNCONFIRMED: '请核对并确认截图识别文字后再继续。',
  CONTEXT_LIMIT: '审查上下文过长，请收短材料或减少选用口径。',
}

export class ReviewContextError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(ERROR_MESSAGES[code] ?? message)
    this.name = 'ReviewContextError'
    this.code = `REVIEW_CONTEXT_${code}`
  }
}

function fail(code: string, message: string): never {
  throw new ReviewContextError(code, message)
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_INPUT', 'Invalid review context input')
  return value as Record<string, unknown>
}

function text(value: unknown, max: number, required = true): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail('INVALID_INPUT', 'Invalid or oversized review context text')
  return value
}

function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (typeof value !== 'string' || !choices.includes(value as T)) fail('INVALID_INPUT', 'Invalid review context option')
  return value as T
}

function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(value)) {
    fail('INVALID_INPUT', 'Invalid review context identity')
  }
  return value
}

function clientBinding(value: unknown): ReviewClientBinding {
  const item = object(value)
  return { clientId: uuid(item.clientId), partyRole: choice(item.partyRole, CLIENT_PARTY_ROLES) }
}

function decisionProvenance(value: unknown): ReviewDecisionSource {
  const item = object(value)
  const approvedPlanHash = text(item.approvedPlanHash, 64)
  if (!/^[0-9a-f]{64}$/u.test(approvedPlanHash)) fail('INVALID_INPUT', 'Invalid plan hash')
  return {
    sessionId: text(item.sessionId, 200), findingId: text(item.findingId, 200), approvedPlanHash,
    reviewer: text(item.reviewer, 200), decisionAt: text(item.decisionAt, 40), confirmedAt: text(item.confirmedAt, 40),
    ...(item.generation === undefined ? {} : {
      generation: Number.isSafeInteger(item.generation) && (item.generation as number) >= 0
        ? item.generation as number : fail('INVALID_INPUT', 'Invalid generation'),
    }),
    ...(item.contractName === undefined ? {} : { contractName: text(item.contractName, MAX_SCOPE_NAME_CHARS) }),
    ...(item.findingTitle === undefined ? {} : { findingTitle: text(item.findingTitle, MAX_SCOPE_NAME_CHARS) }),
  }
}

function selection(value: unknown): ReviewRuleSelection {
  const item = object(value)
  if (Object.keys(item).some((key) => key !== 'id' && key !== 'revision') || !Number.isSafeInteger(item.revision) || (item.revision as number) < 1) {
    fail('INVALID_INPUT', 'Invalid rule selection')
  }
  return { id: uuid(item.id), revision: item.revision as number }
}

function ruleInput(value: unknown): ReviewRuleInput {
  const item = object(value)
  if (typeof item.active !== 'boolean') fail('INVALID_INPUT', 'Invalid rule state')
  return {
    scope: choice(item.scope, ['client', 'industry'] as const),
    scopeName: text(item.scopeName, MAX_SCOPE_NAME_CHARS),
    contractType: choice(item.contractType, CONTRACT_TYPES),
    title: text(item.title, MAX_SCOPE_NAME_CHARS),
    preferred: text(item.preferred, MAX_MATERIAL_CHARS),
    fallback: text(item.fallback, MAX_MATERIAL_CHARS, false),
    escalation: text(item.escalation, MAX_MATERIAL_CHARS, false),
    source: text(item.source, MAX_SCOPE_NAME_CHARS),
    active: item.active,
  }
}

function readLibrary<T extends { id: string }>(sessionsDir: string, fileName: string, decode: (item: Record<string, unknown>) => T): T[] {
  const file = path.join(sessionsDir, RULE_DIRECTORY, fileName)
  try {
    if (statSync(file).size > MAX_RULE_STORE_BYTES) fail('STORE_INVALID', 'Review rule storage is invalid')
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(parsed) || parsed.length > MAX_RULES) fail('STORE_INVALID', 'Review rule storage is invalid')
    const ids = new Set<string>()
    return parsed.map((entry) => {
      const item = decode(object(entry))
      if (ids.has(item.id)) fail('STORE_INVALID', 'Review library storage is invalid')
      ids.add(item.id)
      return item
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    fail('STORE_INVALID', 'Review rule storage is invalid or unavailable')
  }
}

export function listReviewRules(sessionsDir: string): readonly ReviewRule[] {
  return readLibrary(sessionsDir, RULE_FILE, item => {
    const rule = ruleInput(item)
    const identity = selection({ id: item.id, revision: item.revision })
    const binding = item.binding === undefined ? undefined : clientBinding(item.binding)
    const decisionSource = item.decisionSource === undefined ? undefined : decisionProvenance(item.decisionSource)
    if ((binding && rule.scope !== 'client') || (decisionSource && !binding)) fail('STORE_INVALID', 'Invalid rule scope')
    return { ...rule, ...identity, ...(binding && { binding }), ...(decisionSource && { decisionSource }) }
  })
}

function clientInput(item: Record<string, unknown>): ReviewClientInput {
  return { name: text(item.name, MAX_SCOPE_NAME_CHARS).trim(), background: text(item.background, 1000, false).trim() }
}

export function listReviewClients(sessionsDir: string): readonly ReviewClient[] {
  return readLibrary(sessionsDir, CLIENT_FILE, item => ({ id: uuid(item.id), ...clientInput(item) }))
}

export function createReviewClient(sessionsDir: string, payload: unknown): ReviewClient {
  const client = { id: randomUUID(), ...clientInput(object(payload)) }
  return writeLibrary(sessionsDir, CLIENT_FILE, () => {
    const clients = [...listReviewClients(sessionsDir)]
    if (clients.length >= MAX_RULES) fail('RULE_LIMIT', 'Review client limit reached')
    return { entries: [...clients, client], result: client }
  })
}

function requireReviewClient(sessionsDir: string, clientId: unknown): ReviewClient {
  const id = uuid(clientId)
  const client = listReviewClients(sessionsDir).find(item => item.id === id)
  if (!client) fail('CLIENT_MISMATCH', 'The selected client no longer exists')
  return client
}

function writeLibrary<T>(sessionsDir: string, fileName: string, update: () => { entries: readonly T[]; result: T }): T {
  const directory = path.join(sessionsDir, RULE_DIRECTORY)
  const file = path.join(directory, fileName)
  const lock = file.replace(/\.json$/u, '.lock')
  try {
    mkdirSync(sessionsDir, { recursive: true, mode: 0o700 })
    mkdirSync(directory, { recursive: true, mode: 0o700 })
  } catch {
    fail('STORE_WRITE_FAILED', 'Could not save review rules')
  }
  try {
    closeSync(openSync(lock, 'wx', 0o600))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('STORE_LOCKED', 'Review rule storage is locked')
    fail('STORE_WRITE_FAILED', 'Could not save review rules')
  }
  try {
    const { entries, result } = update()
    const content = `${JSON.stringify(entries, null, 2)}\n`
    if (Buffer.byteLength(content) > MAX_RULE_STORE_BYTES) fail('RULE_LIMIT', 'Review rule storage limit reached')
    const tmp = `${file}.${randomUUID()}.tmp`
    try {
      writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      renameSync(tmp, file)
    } catch {
      try { unlinkSync(tmp) } catch {}
      fail('STORE_WRITE_FAILED', 'Could not save review rules')
    }
    return result
  } finally {
    try {
      unlinkSync(lock)
    } catch {
      fail('STORE_UNLOCK_FAILED', 'Could not release review rule lock')
    }
  }
}

export function saveReviewRule(sessionsDir: string, payload: unknown): ReviewRule {
  const input = object(payload)
  const rule = ruleInput(input.rule)
  const previous = input.previous === undefined ? undefined : selection(input.previous)
  const bindClient = input.bindClient === undefined ? undefined : clientBinding(input.bindClient)
  return writeLibrary(sessionsDir, RULE_FILE, () => {
    const rules = [...listReviewRules(sessionsDir)]
    const index = previous ? rules.findIndex(entry => entry.id === previous.id) : -1
    const old = rules[index]
    if (previous && (!old || old.revision !== previous.revision || old.revision >= Number.MAX_SAFE_INTEGER)) {
      fail('RULE_STALE', 'Review rule changed or no longer exists')
    }
    if (bindClient && (rule.scope !== 'client' || (old && (old.binding || old.scope !== 'client')))) {
      fail('CLIENT_MISMATCH', 'This rule cannot be rebound')
    }
    const binding = old?.binding ?? bindClient
    const client = binding ? requireReviewClient(sessionsDir, binding.clientId) : undefined
    const result: ReviewRule = {
      ...rule,
      ...(old?.decisionSource && { decisionSource: old.decisionSource, source: old.source }),
      ...(client && binding && { scope: 'client', scopeName: client.name, binding }),
      ...(old?.binding && { contractType: old.contractType }),
      id: old?.id ?? randomUUID(), revision: (old?.revision ?? 0) + 1,
    }
    if (old) rules[index] = result
    else {
      if (rules.length >= MAX_RULES) fail('RULE_LIMIT', 'Review rule limit reached')
      rules.push(result)
    }
    return { entries: rules, result }
  })
}

export function saveReviewedClientRule(sessionsDir: string, client: ReviewClient, partyRole: ReviewClientBinding['partyRole'],
  contractType: ContractType, source: ReviewDecisionSource, input: Record<string, unknown>,
  options?: { readonly rejectDuplicateTitle?: boolean; readonly reviewedMatches?: readonly { id: string; revision: number }[] }): ReviewRule {
  if (input.confirmed !== true) fail('INVALID_INPUT', 'The reviewer must confirm this rule')
  const rule = ruleInput({
    scope: 'client', scopeName: client.name, active: true, contractType,
    title: input.title, preferred: input.preferred, fallback: input.fallback, escalation: input.escalation,
    source: `复核决定 ${source.findingId}`.slice(0, MAX_SCOPE_NAME_CHARS),
  })
  return writeLibrary(sessionsDir, RULE_FILE, () => {
    const currentClient = requireReviewClient(sessionsDir, client.id)
    const rules = listReviewRules(sessionsDir)
    const old = rules.find(item => item.decisionSource?.sessionId === source.sessionId
      && item.decisionSource.approvedPlanHash === source.approvedPlanHash && item.decisionSource.findingId === source.findingId
      && item.decisionSource.decisionAt === source.decisionAt
      && (item.decisionSource.generation === undefined || item.decisionSource.generation === source.generation))
    if (old) {
      if (old.revision !== 1 || old.title !== rule.title || old.preferred !== rule.preferred
        || old.fallback !== rule.fallback || old.escalation !== rule.escalation) fail('MEMORY_EXISTS', 'Review decision already saved')
      return { entries: rules, result: old }
    }
    if (options?.reviewedMatches) {
      const key = (entry: { id: string; revision: number }) => `${entry.id}:${entry.revision}`
      const actual = rules.filter(item => item.active && item.binding?.clientId === currentClient.id
        && item.binding.partyRole === partyRole && item.contractType === contractType).map(key).sort()
      const reviewed = options.reviewedMatches.map(key).sort()
      if (JSON.stringify(actual) !== JSON.stringify(reviewed)) {
        fail('EXPERIENCE_COMPARE_REQUIRED', '同范围客户口径已变化，请刷新并逐条比较后再确认。')
      }
    }
    if (options?.rejectDuplicateTitle && rules.some(item => item.active && item.binding?.clientId === client.id
      && item.binding.partyRole === partyRole && item.contractType === contractType && sameReviewScope(item.title, rule.title))) {
      fail('MEMORY_CONFLICT', '已有同主题客户口径，请在口径管理中核对后修改标题或保留原口径。')
    }
    if (rules.length >= MAX_RULES) fail('RULE_LIMIT', 'Review rule limit reached')
    const result = { ...rule, id: randomUUID(), revision: 1, binding: { clientId: client.id, partyRole }, decisionSource: source }
    return { entries: [...rules, result], result }
  })
}

export function snapshotReviewContext(sessionsDir: string, raw: unknown, clientName: string, partyRole?: string): ReviewContextSnapshot {
  const input = object(raw)
  const contractType: ContractType = choice(input.contractType, CONTRACT_TYPES)
  const industry = text(input.industry, MAX_SCOPE_NAME_CHARS, false)
  const client = input.clientId === undefined ? undefined : requireReviewClient(sessionsDir, input.clientId)
  if (client && clientName && !sameReviewScope(clientName, client.name)) fail('CLIENT_MISMATCH', 'Selected client does not match the review setup')
  if (!Array.isArray(input.materials) || input.materials.length > MAX_REVIEW_MATERIALS || !Array.isArray(input.rules) || input.rules.length > MAX_REVIEW_RULE_SELECTIONS) fail('INVALID_INPUT', 'Invalid review context list')
  const materials = input.materials.map((value, index) => {
    const item = object(value)
    const origin = choice(item.origin, MATERIAL_INPUTS)
    if (origin === 'screenshot' && item.transcriptionChecked !== true) fail('SCREENSHOT_UNCONFIRMED', 'Screenshot transcription must be confirmed')
    if (item.transcriptionChecked !== undefined && typeof item.transcriptionChecked !== 'boolean') fail('INVALID_INPUT', 'Invalid transcription confirmation')
    const material: ReviewMaterialInput = {
      kind: choice(item.kind, MATERIAL_KINDS), status: choice(item.status, MATERIAL_STATUSES), origin,
      source: text(item.source, MAX_SCOPE_NAME_CHARS), text: text(item.text, MAX_MATERIAL_CHARS),
      ...(item.transcriptionChecked === undefined ? {} : { transcriptionChecked: item.transcriptionChecked as boolean }),
    }
    return { ...material, id: `M${index + 1}` }
  })
  const selections = input.rules.map(selection)
  const seen = new Set<string>()
  const available = selections.length ? listReviewRules(sessionsDir) : []
  const rules = selections.map((selected) => {
    if (seen.has(selected.id)) fail('INVALID_INPUT', 'Duplicate review rule selection')
    seen.add(selected.id)
    const rule = available.find((entry) => entry.id === selected.id)
    if (!rule || rule.revision !== selected.revision) fail('RULE_STALE', 'Review rule changed or no longer exists')
    if (!reviewRuleMatches(rule, { contractType, clientName, industry, clientId: client?.id, partyRole })) fail('RULE_MISMATCH', 'Review rule is inactive or outside the selected scope')
    return { ...rule }
  })
  if (reviewContextChars({ industry, client, materials, rules }) > MAX_CONTEXT_CHARS) fail('CONTEXT_LIMIT', 'Review context is too large')
  return { contractType, industry, materials, rules, ...(client && { client }) }
}

export function resolveFindingEvidence(context: ReviewContextSnapshot | undefined, raw: unknown): FindingEvidence | undefined {
  if (raw === undefined) return undefined
  const item = object(raw)
  const ids = item.materialIds
  const rules = item.rules
  if (Object.keys(item).some(key => key !== 'materialIds' && key !== 'rules' && key !== 'documentLevel')
    || (item.documentLevel !== undefined && typeof item.documentLevel !== 'boolean')
    || !Array.isArray(ids) || ids.length > MAX_REVIEW_MATERIALS + MAX_FOLLOWUP_MATERIALS
    || !Array.isArray(rules) || rules.length > MAX_REVIEW_RULE_SELECTIONS) fail('EVIDENCE_INVALID', 'Invalid evidence lists')
  const availableMaterials = context ? reviewMaterials(context) : []
  const materialIds = ids.map(id => {
    if (typeof id !== 'string' || !availableMaterials.some(material => material.id === id)) fail('EVIDENCE_INVALID', 'Unknown material')
    return id
  })
  const ruleRefs = rules.map(rawRule => {
    const ref = selection(rawRule)
    if (!context?.rules.some(rule => rule.id === ref.id && rule.revision === ref.revision)) fail('EVIDENCE_INVALID', 'Unknown rule revision')
    return ref
  })
  if (new Set(materialIds).size !== materialIds.length || new Set(ruleRefs.map(ref => ref.id)).size !== ruleRefs.length) {
    fail('EVIDENCE_INVALID', 'Duplicate evidence reference')
  }
  return materialIds.length || ruleRefs.length || item.documentLevel === true
    ? { materialIds, rules: ruleRefs, ...(item.documentLevel === true && { documentLevel: true as const }) }
    : undefined
}
