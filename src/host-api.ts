/** Authenticated Host data plane for the embedded Contract Copilot workbench. */

import { renderPages, WordLayoutError } from './review-pages.ts'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import { clientRequestSchema, RpcId } from '@deepseek-ai/dsh-client-connection'
import type {
  ConnectionRpcFailure,
  ConnectionRpcResult,
  HostConnectionHandle,
} from '@deepseek-ai/dsh-client-connection'
import type { PluginConfig } from './config.ts'
import { AgentCoordinatorError, ContractAgentCoordinator } from './agent-coordinator.ts'
import { extractDocxParts, parseCommentsXml, renderDocumentWithAnchors } from './docx-view.ts'
import { hasBlockers, resolveIntakeFields } from './intake-fields.ts'
import { expandHome, normalizeContractKey } from './paths.ts'
import { approvePlan, assertApprovedPlan, PlanReviewError, type FindingDecisionInput } from './plan-review.ts'
import { createReviewClient, listReviewClients, listReviewRules, ReviewContextError, saveReviewedClientRule, saveReviewRule, snapshotReviewContext } from './review-context.ts'
import { wordEngineAssetResponse, wordEngineAssets, wordEngineRoutePath } from './word-engine-assets.ts'
import { isClientPartyRole } from './review-context-types.ts'
import { recognizeReviewContextImage, ReviewContextImageError } from './review-context-image.ts'
import { assertDraftApproval, currentDraft, readReviewDocument, readReviewSourceBytes, removeReviewRun, ReviewDraftError } from './review-draft.ts'
import { activeFindingFollowups, followupRoundId, prepareFollowupRound, saveFindingFollowup } from './review-followup.ts'
import { decideReviewExperience, readReviewExperience, reviewExperienceBlockReason, withReviewExperienceLock } from './review-experience.ts'
import { readReviewSource, ReviewSourceError } from './review-source.ts'
import type { ContractSession, DecisionAnswers, SessionStore } from './session.ts'
import { SessionRecordError } from './session.ts'
import { findContractMemory, readReviewerProfile, readReviewMemory } from './skill-config.ts'
import {
  WORKBENCH_CONTEXT_IMAGE_PATH,
  WORKBENCH_DOWNLOAD_PATH,
  WORKBENCH_PAGES_PATH,
  WORKBENCH_EVENTS_PATH,
  WORKBENCH_IMPORT_PATH,
  WORKBENCH_RPC_CHANNEL,
  WORKBENCH_RPC_PREFIX,
  WORKBENCH_RPC_ENDPOINTS,
  type DocumentView,
  type ApprovePlanResult,
  type FollowupReviewResult,
  type RecheckResult,
  type SessionDetail,
  type StartReviewResult,
  type WorkbenchRpcEndpoint,
  type WorkbenchState,
} from './workbench-protocol.ts'

const SESSION_ID_PATTERN = /^[^\u0000-\u001F\u007F/\\]{1,200}$/u
const MAX_PATH_LENGTH = 4096
const MAX_ANSWER_FIELDS = 64
const MAX_ANSWER_TEXT_LENGTH = 20_000
const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

class WorkbenchRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** Register workbench routes when the Web profile provides both HTTP services. */
export function registerHostApi(
  ctx: Context,
  config: PluginConfig,
  store: SessionStore,
  coordinator: ContractAgentCoordinator,
): void {
  if (!config.workbench.enabled) return
  // 0.1.7-rc.2 generic rpc.handle loses the caller's webServer scope under
  // Cordis service shadowing. Exact /api routes use the official authenticated
  // carrier without that path. Own each returned disposer explicitly here.
  ctx.inject(['connection', 'webServer'], (connectionCtx) => {
    const connection = connectionCtx.connection as HostConnectionHandle
    for (const endpoint of WORKBENCH_RPC_ENDPOINTS) {
      connectionCtx.effect(() => connection.fetch.register({
        path: `${WORKBENCH_RPC_CHANNEL}/${WORKBENCH_RPC_PREFIX}${endpoint}`,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: request => workbenchRpcResponse(request, endpoint, config, store, coordinator),
      }))
    }
    connectionCtx.effect(() => connection.fetch.register({
      path: WORKBENCH_EVENTS_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: request => Promise.resolve(workbenchEventsResponse(request, store)),
    }))
    connectionCtx.effect(() => connection.fetch.register({
      path: WORKBENCH_DOWNLOAD_PATH,
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: request => Promise.resolve(workbenchDownloadResponse(request, store)),
    }))
    connectionCtx.effect(() => connection.fetch.register({
      path: WORKBENCH_PAGES_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => workbenchPagesResponse(request, store),
    }))
    connectionCtx.effect(() => connection.fetch.register({
      path: WORKBENCH_IMPORT_PATH,
      methods: ['POST'],
      requestBody: 'streaming',
      fetch: request => workbenchImportResponse(request, config, store),
    }))
    for (const asset of wordEngineAssets()) {
      connectionCtx.effect(() => connection.fetch.register({
        path: wordEngineRoutePath(asset),
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: request => wordEngineAssetResponse(asset, request),
      }))
    }
    connectionCtx.effect(() => connection.fetch.register({
      path: WORKBENCH_CONTEXT_IMAGE_PATH,
      methods: ['POST'],
      requestBody: 'streaming',
      fetch: workbenchContextImageResponse,
    }))
  })
}

export async function workbenchContextImageResponse(request: Request): Promise<Response> {
  const headers = { 'cache-control': 'private, no-store' }
  try {
    return Response.json(success({ text: await recognizeReviewContextImage(request) }), { headers })
  } catch (error) {
    if (error instanceof ReviewContextImageError) {
      return Response.json({ ok: false, error: rpcFailure(error.code, error.message) }, {
        status: error.status, headers,
      })
    }
    return Response.json({
      ok: false, error: rpcFailure('contract-copilot/context-image-unavailable', '暂时无法识别截图，请手动粘贴相关文字。'),
    }, { status: 500, headers })
  }
}

export async function workbenchImportResponse(request: Request, config: PluginConfig, store: SessionStore): Promise<Response> {
  const expectedHost = request.headers.get('x-cc-expected-host')
  if (expectedHost !== null && expectedHost !== store.instanceId) {
    return Response.json(failure(new ReviewSourceError('HOST_MISMATCH', '工作台实例已变化，本次文件未导入，请刷新后重试。')), { status: 409 })
  }
  const directory = store.importDirectory()
  let staged = false
  try {
    const { contractName, contractPath, preflight } = await readReviewSource(request, config, directory)
    staged = true
    if (request.signal.aborted) throw new ReviewSourceError('UPLOAD_ABORTED', '文件上传已取消。')
    const session = store.create(contractPath, contractName, preflight)
    return Response.json(success<StartReviewResult>({
      sessionId: session.id, contractName, missing: [], nextStep: '合同已读取。请核对原文并确认本轮审查设置。',
    }))
  } catch (error) {
    if (staged) removeReviewRun(directory)
    const status = error instanceof ReviewSourceError
      ? ({ FILE_TOO_LARGE: 413, INVALID_CONTENT_TYPE: 415, METHOD_NOT_ALLOWED: 405, UPLOAD_TIMEOUT: 408, UPLOAD_FAILED: 500 } as Record<string, number>)[error.code] ?? 400
      : 500
    const safeError = error instanceof ReviewSourceError ? error : new ReviewSourceError('UPLOAD_FAILED', '保存审查记录失败，请重试。')
    return Response.json(failure(safeError), { status })
  }
}

/** Keep Connection's RPC envelope and schema on the official exact Fetch carrier. */
export async function workbenchRpcResponse(
  request: Request,
  endpoint: WorkbenchRpcEndpoint,
  config: PluginConfig,
  store: SessionStore,
  coordinator?: ContractAgentCoordinator,
): Promise<Response> {
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    return new Response('content type must be application/json', { status: 415 })
  }
  let body: unknown
  try { body = await request.json() }
  catch { return new Response('body is not JSON', { status: 400 }) }
  const parsed = clientRequestSchema.safeParse(body)
  if (!parsed.success) {
    const rawId = body !== null && typeof body === 'object' ? (body as { rpcId?: unknown }).rpcId : undefined
    return Response.json({
      type: 'server-response',
      rpcId: RpcId(typeof rawId === 'string' ? rawId : 'invalid-request'),
      result: { ok: false, error: { code: 'gateway/bad-request', message: 'invalid client-request message', details: { issues: parsed.error.issues } } },
    })
  }
  const message = parsed.data
  const result = message.method === `${WORKBENCH_RPC_PREFIX}${endpoint}`
    ? await handleWorkbenchRpc(config, store, endpoint, message.payload, coordinator)
    : { ok: false, error: { code: 'gateway/bad-request', message: 'method does not match endpoint', details: {} } }
  return Response.json({ type: 'server-response', rpcId: message.rpcId, result })
}

/** Dispatch one authenticated workbench JSON request. */
export async function handleWorkbenchRpc(
  config: PluginConfig,
  store: SessionStore,
  endpoint: string,
  payload: unknown,
  coordinator?: ContractAgentCoordinator,
): Promise<ConnectionRpcResult<unknown>> {
  try {
    const input = recordPayload(payload)
    if (input.expectedHostId !== undefined && input.expectedHostId !== store.instanceId) {
      throw new WorkbenchRequestError('contract-copilot/host-mismatch', '工作台实例已变化，请刷新后重试。')
    }
    switch (endpoint as WorkbenchRpcEndpoint) {
      case 'review-clients':
        return success(listReviewClients(config.sessionsDir))
      case 'create-review-client':
        return success(createReviewClient(config.sessionsDir, input))
      case 'save-reviewed-rule': {
        return success(withReviewExperienceLock(config.sessionsDir, sessionIdFrom(input), session => {
          const review = session.planReview
          const context = session.reviewContext
          const intake = session.intake
          const findingId = stringField(input, 'findingId')
          const decision = review && Object.hasOwn(review.decisions, findingId) ? review.decisions[findingId] : undefined
          if (!session.preflight || !context?.client || !intake || !isClientPartyRole(intake.partyRole)
            || review?.status !== 'approved' || !review.approvedPlanHash
            || review.approvedPlanHash !== input.approvedPlanHash || !decision || decision.decidedAt !== input.decidedAt || decision.disposition === 'omit') {
            throw new ReviewContextError('MEMORY_NOT_READY', '请确认委托方档案和代表立场，并从本案当前已批准的复核决定保存。')
          }
          const blocked = reviewExperienceBlockReason(session, config.sessionsDir, findingId,
            input.preferred, input.fallback, input.escalation, input.title)
          if (blocked === 'not-reusable') {
            throw new ReviewContextError('EXPERIENCE_NOT_REUSABLE', '原备注含单案事实、待核实或临时处理，请重新概括适用条件和处理要求；无法确认时仅保留在本案。')
          }
          if (blocked) {
            throw new ReviewContextError('EXPERIENCE_DISMISSED', '该经验已标记为本案或忽略。')
          }
          assertApprovedPlan(session)
          return saveReviewedClientRule(config.sessionsDir, context.client, intake.partyRole, context.contractType, {
            sessionId: session.id, findingId, approvedPlanHash: review.approvedPlanHash, decisionAt: decision.decidedAt,
            confirmedAt: new Date().toISOString(), reviewer: intake.reviewer.author,
          }, input, { rejectDuplicateTitle: true })
        }))
      }
      case 'review-rules':
        return success(listReviewRules(config.sessionsDir))
      case 'review-experience':
        return success(readReviewExperience(config.sessionsDir, sessionIdFrom(input), input.approvedPlanHash))
      case 'decide-review-experience':
        return success(withReviewExperienceLock(config.sessionsDir, sessionIdFrom(input),
          session => decideReviewExperience(session, config.sessionsDir, input)))
      case 'save-review-rule':
        return success(saveReviewRule(config.sessionsDir, input))
      case 'state':
        return success<WorkbenchState>(workbenchState(store))
      case 'detail':
        return success(sessionDetail(store, sessionIdFrom(input)))
      case 'document':
        return success(documentView(config, requireSession(store, sessionIdFrom(input)), input.source === true))
      case 'remove': {
        const id = sessionIdFrom(input)
        if (requireCoordinator(coordinator).isBusy(id)) {
          throw new WorkbenchRequestError('contract-copilot/agent-busy', '记录正在执行，请等待结束或停止 Agent 后再删除。')
        }
        store.remove(id, stringField(input, 'expectedUpdatedAt'))
        return success(workbenchState(store))
      }
      case 'restore':
        store.restore(sessionIdFrom(input))
        return success(workbenchState(store))
      case 'answers': {
        const session = requireSession(store, sessionIdFrom(input))
        if (session.preflight) throw new WorkbenchRequestError('contract-copilot/use-review-setup', '请从本轮审查设置提交。')
        store.save({ ...session, pendingAnswers: answersFrom(input.fields) })
        return success({ ok: true as const })
      }
      case 'approve': {
        const session = requireSession(store, sessionIdFrom(input))
        if (session.preflight) {
          assertNotBusy(coordinator, session.id)
          if (session.state !== 'plan_ready' || session.planReview?.status !== 'awaiting-decisions') {
            throw new ReviewDraftError('draft-changed', '当前版本不能再次审批，请刷新。')
          }
          assertDraftApproval(session, input.draftId)
        }
        const approved = approvePlan(
          session,
          stringField(input, 'sourcePlanHash'),
          decisionsFrom(input.decisions),
        )
        store.save({ ...session, planPath: approved.planPath, planReview: approved.planReview })
        return success<ApprovePlanResult>({
          ok: true,
          approvedPlanHash: approved.planReview.approvedPlanHash!,
          approvedFindings: approved.approvedFindings,
          omittedFindings: approved.omittedFindings,
        })
      }
      case 'run-analysis': {
        const session = requireSession(store, sessionIdFrom(input))
        const runner = requireCoordinator(coordinator)
        if (session.preflight) {
          assertNotBusy(runner, session.id)
          readReviewSourceBytes(session)
          if (session.state === 'created') confirmReviewSettings(config, store, session, input.setup)
          else if (input.setup !== undefined || !session.intake) {
            throw new ReviewDraftError('settings-changed', '当前审查设置已变化，请刷新。')
          }
        } else assertIntakeReady(config, session)
        return success(await runner.runAnalysis(session.id))
      }
      case 'save-finding-followup': {
        const session = requireSession(store, sessionIdFrom(input))
        assertNotBusy(coordinator, session.id)
        return success(saveFindingFollowup(store, session, input))
      }
      case 'start-followup-review': {
        const session = requireSession(store, sessionIdFrom(input))
        const runner = requireCoordinator(coordinator)
        assertNotBusy(runner, session.id)
        const { record, existing } = prepareFollowupRound(store, session, input)
        if (existing) return success<FollowupReviewResult>({ sessionId: record.id, started: false })
        try {
          await runner.runAnalysis(record.id)
          return success<FollowupReviewResult>({ sessionId: record.id, started: true })
        } catch {
          return success<FollowupReviewResult>({ sessionId: record.id, started: false, retryAvailable: true })
        }
      }
      case 'render-draft': {
        const session = requireSession(store, sessionIdFrom(input))
        return success(requireCoordinator(coordinator).renderDraft(session.id, stringField(input, 'sourcePlanHash')))
      }
      case 'run-delivery': {
        const session = requireSession(store, sessionIdFrom(input))
        return success(await requireCoordinator(coordinator).runDelivery(session.id))
      }
      case 'cancel': {
        const session = requireSession(store, sessionIdFrom(input))
        return success(await requireCoordinator(coordinator).cancel(session.id))
      }
      case 'start':
        return success(startReview(config, store, stringField(input, 'contractPath')))
      case 'recheck':
        assertNotBusy(coordinator, sessionIdFrom(input))
        return success(recheck(store, sessionIdFrom(input), stringField(input, 'newContractPath')))
      default:
        throw new WorkbenchRequestError('contract-copilot/not-found', `未知工作台操作: ${endpoint}`)
    }
  } catch (error) {
    return failure(error)
  }
}

function success<T>(value: T): ConnectionRpcResult<T> {
  return { ok: true, value }
}

function failure(error: unknown): ConnectionRpcResult<never> {
  if (error instanceof SessionRecordError) {
    return { ok: false, error: rpcFailure(error.code, error.message) }
  }
  if (error instanceof AgentCoordinatorError) {
    return { ok: false, error: rpcFailure(error.code, error.message) }
  }
  if (error instanceof PlanReviewError || error instanceof ReviewContextError) {
    return { ok: false, error: rpcFailure(error.code, error.message) }
  }
  if (error instanceof ReviewDraftError) {
    return { ok: false, error: rpcFailure(`contract-copilot/${error.code}`, error.message) }
  }
  if (error instanceof ReviewSourceError) {
    return { ok: false, error: rpcFailure(error.code, error.message) }
  }
  if (error instanceof WorkbenchRequestError) {
    return { ok: false, error: rpcFailure(error.code, error.message) }
  }
  const message = error instanceof Error ? error.message : String(error)
  return { ok: false, error: rpcFailure('contract-copilot/internal', message) }
}

function requireCoordinator(coordinator: ContractAgentCoordinator | undefined): ContractAgentCoordinator {
  if (coordinator === undefined) {
    throw new WorkbenchRequestError('contract-copilot/automation-unavailable', '工作台 Agent 控制器未加载。')
  }
  return coordinator
}

function decisionsFrom(value: unknown): FindingDecisionInput[] {
  if (!Array.isArray(value) || value.length > 500) {
    throw new WorkbenchRequestError('contract-copilot/bad-request', 'decisions 必须是不超过 500 项的数组。')
  }
  return value.map((raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new WorkbenchRequestError('contract-copilot/bad-request', 'decision 必须是 JSON 对象。')
    }
    const decision = raw as Record<string, unknown>
    const findingId = stringField(decision, 'findingId')
    const disposition = stringField(decision, 'disposition') as FindingDecisionInput['disposition']
    const severity = optionalString(decision, 'severity', 40)
    const note = optionalString(decision, 'note', MAX_ANSWER_TEXT_LENGTH)
    return { findingId, disposition, ...(severity === undefined ? {} : { severity }), ...(note === undefined ? {} : { note }) }
  })
}

function optionalString(payload: Record<string, unknown>, field: string, max: number): string | undefined {
  const value = payload[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > max) {
    throw new WorkbenchRequestError('contract-copilot/bad-request', `${field} 必须是长度不超过 ${max} 的字符串。`)
  }
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function rpcFailure(code: string, message: string): ConnectionRpcFailure {
  return { code, message, details: {} }
}

function recordPayload(payload: unknown): Record<string, unknown> {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new WorkbenchRequestError('contract-copilot/bad-request', '请求参数必须是 JSON 对象。')
  }
  return payload as Record<string, unknown>
}

function stringField(payload: Record<string, unknown>, field: string): string {
  const value = payload[field]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new WorkbenchRequestError('contract-copilot/bad-request', `${field} 必须是非空字符串。`)
  }
  if (value.length > MAX_PATH_LENGTH) {
    throw new WorkbenchRequestError('contract-copilot/bad-request', `${field} 超过长度上限。`)
  }
  return value.trim()
}

function sessionIdFrom(payload: Record<string, unknown>): string {
  const sessionId = stringField(payload, 'sessionId')
  if (!SESSION_ID_PATTERN.test(sessionId) || sessionId === '.' || sessionId === '..') {
    throw new WorkbenchRequestError('contract-copilot/bad-request', 'sessionId 格式无效。')
  }
  return sessionId
}

function answersFrom(value: unknown): DecisionAnswers {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new WorkbenchRequestError('contract-copilot/bad-request', 'fields 必须是字符串字段对象。')
  }
  const entries = Object.entries(value)
  if (entries.length > MAX_ANSWER_FIELDS) {
    throw new WorkbenchRequestError('contract-copilot/bad-request', '确认字段数量超过上限。')
  }
  const answers = Object.create(null) as DecisionAnswers
  for (const [field, answer] of entries) {
    if (field === '' || field.length > 200 || typeof answer !== 'string' || answer.length > MAX_ANSWER_TEXT_LENGTH) {
      throw new WorkbenchRequestError('contract-copilot/bad-request', '确认字段的名称或内容无效。')
    }
    answers[field] = answer
  }
  return answers
}

function requireSession(store: SessionStore, sessionId: string): ContractSession {
  const session = store.get(sessionId)
  if (session === undefined) {
    throw new WorkbenchRequestError('contract-copilot/not-found', `审查 session 不存在: ${sessionId}`)
  }
  return session
}

function assertIntakeReady(config: PluginConfig, session: ContractSession): void {
  if (session.state !== 'created') return
  const memory = findContractMemory(readReviewMemory(config.skillRoot), session.contractKey)
  const profile = readReviewerProfile(config.skillRoot)
  const { missing } = resolveIntakeFields({}, session.pendingAnswers ?? {}, memory, profile)
  if (hasBlockers(missing)) {
    throw new WorkbenchRequestError(
      'contract-copilot/intake-incomplete',
      `仍有 ${missing.length} 项前置信息未填写。`,
    )
  }
}

function assertNotBusy(coordinator: ContractAgentCoordinator | undefined, sessionId: string): void {
  if (coordinator?.isBusy(sessionId)) {
    throw new WorkbenchRequestError('contract-copilot/agent-busy', '审查正在进行，请等待本轮结束。')
  }
}

function confirmReviewSettings(config: PluginConfig, store: SessionStore, session: ContractSession, rawSetup: unknown): void {
  const setup = recordPayload(rawSetup)
  if (setup.expectedUpdatedAt !== session.updatedAt || setup.sourceHash !== session.preflight?.sourceHash) {
    throw new ReviewDraftError('settings-changed', '合同或审查记录已变化，请重新读取。')
  }
  const submitted = answersFrom(setup.fields)
  const { fields, missing } = resolveIntakeFields({}, submitted, undefined, {})
  const valid = ['甲方', '乙方', '中立', '其他'].includes(fields.partyRole)
    && ['签约前把关', '谈判修订', '其他'].includes(fields.reviewPurpose)
    && ['克制', '常规', '强势'].includes(fields.reviewIntensity)
    && ['revise-first', 'balanced', 'comment-first'].includes(fields.editPolicy)
  if (!valid || hasBlockers(missing) || fields.author.length > 200 || fields.organization.length > 200) {
    throw new ReviewDraftError('intake-incomplete', '请确认立场、目的、口径和署名审查人。')
  }
  const context = setup.context === undefined ? undefined
    : snapshotReviewContext(config.sessionsDir, setup.context, fields.clientName, fields.partyRole)
  if (fields.partyRole === '其他' && !fields.clientName && !context?.client) {
    throw new ReviewDraftError('intake-incomplete', '请选择代表哪一方，或填写委托方名称。')
  }
  if (fields.clientName.length > 200 || fields.department.length > 200 || (submitted.priority?.trim().length ?? 0) > 1000) {
    throw new ReviewDraftError('intake-incomplete', '委托方或部门限 200 字，审查重点限 1000 字。')
  }
  store.transition(session.id, 'contract_copilot_intake', 'intake_done', target => {
    target.intake = {
      clientName: context?.client?.name || fields.clientName || (fields.partyRole === '甲方' ? session.preflight?.partyA : fields.partyRole === '乙方' ? session.preflight?.partyB : undefined)
        || '未提及/待补充',
      partyRole: fields.partyRole,
      reviewPurpose: fields.reviewPurpose,
      reviewIntensity: fields.reviewIntensity,
      editPolicy: fields.editPolicy,
      reviewer: { author: fields.author, organization: fields.organization, ...(fields.department ? { department: fields.department } : {}) },
      ...(submitted.deadline?.trim() ? { deadline: submitted.deadline.trim() } : {}),
      ...(submitted.priority?.trim() ? { priority: submitted.priority.trim() } : {}),
      ...(submitted.allowRestructure === 'true' ? { allowRestructure: true } : {}),
    }
    if (context) target.reviewContext = context
    delete target.intakeMissing
    delete target.pendingAnswers
  })
}

function resolveDocxPath(input: string, label: string): string {
  const resolved = path.resolve(expandHome(input))
  if (!resolved.toLowerCase().endsWith('.docx')) {
    throw new WorkbenchRequestError('contract-copilot/bad-request', `${label}仅支持 DOCX。`)
  }
  if (!existsSync(resolved)) {
    throw new WorkbenchRequestError('contract-copilot/bad-request', `${label}不存在: ${resolved}`)
  }
  return resolved
}

function startReview(config: PluginConfig, store: SessionStore, inputPath: string): StartReviewResult {
  const contractPath = resolveDocxPath(inputPath, '合同')
  const contractName = path.basename(contractPath, path.extname(contractPath))
  const memory = findContractMemory(readReviewMemory(config.skillRoot), normalizeContractKey(contractName))
  const profile = readReviewerProfile(config.skillRoot)
  const { missing } = resolveIntakeFields({}, {}, memory, profile)
  const session = store.create(contractPath, contractName)
  if (missing.length > 0) store.save({ ...session, intakeMissing: missing })
  return {
    sessionId: session.id,
    contractName,
    missing,
    nextStep: missing.length > 0
      ? '请在右侧补齐前置信息，然后点击“提交并开始分析”。'
      : '前置信息已齐，可以直接启动风险分析。',
  }
}

function recheck(store: SessionStore, sessionId: string, inputPath: string): RecheckResult {
  const session = requireSession(store, sessionId)
  if (session.preflight) throw new ReviewDraftError('new-source-required', '请为新版合同重新选择 DOCX，原稿和审批记录将保留。')
  const contractPath = resolveDocxPath(inputPath, '新版合同')
  const contractName = path.basename(contractPath, path.extname(contractPath))
  store.transition(session.id, 'contract_copilot_recheck', 'intake_done', (target) => {
    target.contractPath = contractPath
    target.contractKey = normalizeContractKey(contractName)
    target.contractName = contractName
    target.outputs = {}
    delete target.planPath
    delete target.planReview
  })
  return {
    ok: true,
    hint: '已指向新版合同，可以从工作台重新启动风险分析。',
  }
}

function sessionDetail(store: SessionStore, sessionId: string): SessionDetail {
  const session = requireSession(store, sessionId)
  const draft = currentDraft(session)
  let draftStatus = draft?.status
  let draftMessage = draft?.message
  if (draftStatus === 'ready' || draftStatus === 'partial') {
    try { assertDraftApproval(session, draft?.id) }
    catch (error) {
      draftStatus = 'failed'
      draftMessage = error instanceof ReviewDraftError ? error.message : '待审批稿已变化，请重新生成。'
    }
  }
  const findingEvidence = session.findingEvidence?.sourcePlanHash === session.planReview?.sourcePlanHash
    ? session.findingEvidence : undefined
  const findingFollowups = activeFindingFollowups(session).map(entry => {
    const roundId = entry.answer ? followupRoundId(session.id, entry) : undefined
    return { ...entry, ...(roundId && store.get(roundId) ? { roundId } : {}) }
  })
  return {
    session: {
      id: session.id,
      contractName: session.contractName,
      contractPath: session.contractPath,
      state: session.state,
      intake: session.intake,
      intakeMissing: session.intakeMissing,
      planReview: session.planReview,
      ...(session.preflight ? { preflight: session.preflight } : {}),
      ...(session.reviewContext ? { reviewContext: session.reviewContext } : {}),
      ...(draft && draftStatus ? { draft: { id: draft.id, sourcePlanHash: draft.sourcePlanHash, status: draftStatus, message: draftMessage, stats: draft.stats } } : {}),
      automation: session.automation,
      outputs: visibleOutputs(session),
      updatedAt: session.updatedAt,
      historyTail: session.history.slice(-8),
    },
    findings: session.planReview?.sourceFindings ?? planFindings(session),
    ...(findingEvidence ? { findingEvidence: findingEvidence.byFinding } : {}),
    ...(findingEvidence?.suggestedQuestions ? { suggestedQuestions: findingEvidence.suggestedQuestions } : {}),
    ...(findingFollowups.length ? { findingFollowups } : {}),
    ...(session.roundSource ? { roundSource: session.roundSource } : {}),
  }
}

function visibleOutputs(session: ContractSession): ContractSession['outputs'] {
  return session.preflight && session.state !== 'delivered' ? {} : session.outputs
}

function documentView(config: PluginConfig, session: ContractSession, source = false): DocumentView {
  const draft = source ? undefined : currentDraft(session)
  const outputs = visibleOutputs(session)
  const reviewed = source ? undefined : outputs.reviewedDocx
  const draftFile = reviewed === undefined ? draft?.reviewedDocx : undefined
  const docxPath = reviewed ?? draftFile ?? session.contractPath
  if (!existsSync(docxPath)) {
    throw new WorkbenchRequestError('contract-copilot/document-missing', '源文档已移动或不存在。请恢复原文件，或为这条审查记录重新选择 DOCX。')
  }
  let parts: ReturnType<typeof extractDocxParts>
  let documentSha256: string | undefined
  try {
    const bytes = !session.preflight ? docxPath : reviewed ? readReviewDocument(outputs, 'reviewed', 'delivery')
      : draftFile && draft ? readReviewDocument(draft, 'reviewed', 'draft') : readReviewSourceBytes(session)
    if (Buffer.isBuffer(bytes)) documentSha256 = createHash('sha256').update(bytes).digest('hex')
    parts = extractDocxParts(bytes, config.pythonExecutable)
  } catch (error) {
    if (error instanceof ReviewDraftError) throw error
    throw new WorkbenchRequestError('contract-copilot/document-unreadable', '无法读取 DOCX。请检查文件是否损坏，以及 Python 是否可用。')
  }
  const { documentXml, commentsXml } = parts
  if (!documentXml.trim()) throw new WorkbenchRequestError('contract-copilot/document-unreadable', 'DOCX 缺少正文内容，请检查文件格式。')
  const comments = parseCommentsXml(commentsXml)
  const rendered = renderDocumentWithAnchors(documentXml, comments)
  return {
    label: reviewed ? '审核修订版 DOCX' : draftFile ? '修订稿（待审批）' : '原合同',
    html: rendered.html,
    comments: rendered.comments,
    reviewedDocx: reviewed,
    reportDocx: source ? undefined : outputs.reportDocx,
    ...(session.preflight ? {
      variant: reviewed ? 'reviewed' : draftFile ? 'draft' : 'source',
      documentSha256,
      ...(draftFile ? { draftId: draft?.id } : {}),
    } as const : {}),
  }
}

/** Create the authenticated EventSource response for SessionStore changes. */
export function workbenchEventsResponse(request: Request, store: SessionStore): Response {
  const encoder = new TextEncoder()
  let dispose = (): void => {}
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let active = true
      const send = (event: string, value: unknown): void => {
        if (!active) return
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`))
      }
      const unsubscribe = store.subscribe((session) => {
        send('session', {
          id: session.id,
          contractName: session.contractName,
          state: session.state,
          updatedAt: session.updatedAt,
          automationStatus: session.automation?.status,
          ...(session.roundSource && { supplementalReview: true as const }),
          clientName: session.reviewContext?.client?.name ?? session.intake?.clientName,
          partyRole: session.intake?.partyRole,
          revision: store.revision,
          hostId: store.instanceId,
        })
      })
      const unsubscribeList = store.subscribeList(() => { send('snapshot', workbenchState(store)) })
      const heartbeat = setInterval(() => {
        if (active) controller.enqueue(encoder.encode(': keepalive\n\n'))
      }, 15_000)
      const release = (close: boolean): void => {
        if (!active) return
        active = false
        clearInterval(heartbeat)
        unsubscribe()
        unsubscribeList()
        request.signal.removeEventListener('abort', abort)
        if (close) controller.close()
      }
      const abort = (): void => { release(true) }
      dispose = () => { release(false) }
      if (request.signal.aborted) abort()
      else request.signal.addEventListener('abort', abort, { once: true })
      send('snapshot', workbenchState(store))
    },
    cancel() { dispose() },
  })
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
    },
  })
}

function workbenchState(store: SessionStore): WorkbenchState {
  const deleted = store.listDeleted(Number.MAX_SAFE_INTEGER)
  return {
    revision: store.revision,
    hostId: store.instanceId,
    deletedSessions: deleted,
    deletedSessionIds: deleted.map(row => row.id),
    sessions: store.listRecent(30).map((entry) => {
      const current = store.get(entry.id)
      return {
        ...entry,
        state: current?.state ?? entry.state,
        updatedAt: current?.updatedAt ?? entry.updatedAt,
        automationStatus: current?.automation?.status,
        ...(current?.roundSource && { supplementalReview: true as const }),
        clientName: current?.reviewContext?.client?.name ?? current?.intake?.clientName,
        partyRole: current?.intake?.partyRole,
      }
    }),
  }
}

/** Same authenticated transport as downloads. The client cannot choose a file path. */
export async function workbenchPagesResponse(request: Request, store: SessionStore): Promise<Response> {
  const headers = { 'cache-control': 'private, no-store' }
  const error = (status: number): Response => Response.json({ ok: false }, { status, headers })
  const params = new URL(request.url).searchParams
  const engine = params.get('engine')
  if (request.method !== 'POST' || request.headers.get('x-contract-preview') !== '1'
    || (engine !== 'writer' && engine !== 'word')) return error(400)
  if (params.has('expectedHostId') && params.get('expectedHostId') !== store.instanceId) return error(409)
  const read = (): Buffer => {
    const session = requireSession(store, sessionIdFrom({ sessionId: params.get('sessionId') }))
    if (!session.preflight || session.updatedAt !== params.get('version')) throw new Error('Stale record')
    const kind = params.get('kind')
    if (kind === 'source') return readReviewSourceBytes(session)
    if (kind === 'reviewed' && session.state === 'delivered') return readReviewDocument(visibleOutputs(session), 'reviewed', 'delivery')
    const draft = currentDraft(session)
    if (kind === 'draft-reviewed' && draft && draft.id === params.get('draftId')
        && (draft.status === 'ready' || draft.status === 'partial')) return readReviewDocument(draft, 'reviewed', 'draft')
    throw new Error('Stale preview')
  }
  let bytes: Buffer
  try { bytes = read() } catch { return error(409) }
  try {
    const pages = await renderPages(bytes, engine, request.signal)
    if (!bytes.equals(read())) return error(409)
    return Response.json({ engine, pages }, { headers })
  } catch (cause) {
    if (cause instanceof WordLayoutError) return Response.json({ code: cause.message }, { status: 422, headers })
    return error(422)
  }
}

/** Stream one authenticated source or delivery DOCX response. */
export function workbenchDownloadResponse(request: Request, store: SessionStore): Response {
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      throw new WorkbenchRequestError('contract-copilot/bad-request', '下载仅支持 GET 或 HEAD。')
    }
    const url = new URL(request.url)
    if (url.searchParams.has('expectedHostId') && url.searchParams.get('expectedHostId') !== store.instanceId) {
      return new Response(null, { status: 409, headers: { 'cache-control': 'private, no-store' } })
    }
    const sessionId = sessionIdFrom({ sessionId: url.searchParams.get('sessionId') })
    const kind = url.searchParams.get('kind')
    const session = requireSession(store, sessionId)
    const draft = currentDraft(session)
    const draftId = url.searchParams.get('draftId')
    const outputs = visibleOutputs(session)
    let file: string | undefined
    let bytes: Buffer | undefined
    switch (kind) {
      case 'source':
        file = session.contractPath
        if (session.preflight) bytes = readReviewSourceBytes(session)
        break
      case 'reviewed':
      case 'report':
        file = kind === 'reviewed' ? outputs.reviewedDocx : outputs.reportDocx
        if (session.preflight && file) bytes = readReviewDocument(outputs, kind, 'delivery')
        break
      case 'draft-reviewed':
      case 'draft-report':
        if (draft?.id === draftId && (draft.status === 'ready' || draft.status === 'partial')) {
          const requested = kind === 'draft-reviewed' ? 'reviewed' : 'report'
          file = requested === 'reviewed' ? draft.reviewedDocx : draft.reportDocx
          bytes = readReviewDocument(draft, requested, 'draft')
        }
        break
      default: throw new WorkbenchRequestError('contract-copilot/bad-request', '无法识别文档种类。')
    }
    if (file === undefined || (!bytes && !existsSync(file))) {
      throw new WorkbenchRequestError('contract-copilot/not-found', `${kind} DOCX 尚未产出。`)
    }
    const expectedDigest = url.searchParams.get('documentSha256')
    if (expectedDigest !== null && createHash('sha256').update(bytes ?? readFileSync(file!)).digest('hex') !== expectedDigest) {
      return new Response(null, { status: 409, headers: { 'cache-control': 'private, no-store' } })
    }
    const headers = {
      'content-type': DOCX_CONTENT_TYPE,
      'content-length': String(bytes?.byteLength ?? statSync(file).size),
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`,
      'cache-control': 'private, no-store',
    }
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
    if (bytes) return new Response(new Uint8Array(bytes), { status: 200, headers })
    const body = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>
    return new Response(body, { status: 200, headers })
  } catch (error) {
    const result = failure(error)
    const body = result.ok ? undefined : JSON.stringify({ error: result.error })
    const status = !result.ok && result.error.code === 'contract-copilot/not-found'
      ? 404
      : !result.ok && result.error.code === 'contract-copilot/internal'
        ? 500
        : 400
    return new Response(body, {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  }
}

function planFindings(session: ContractSession): Array<Record<string, unknown>> {
  if (session.planPath === undefined) return []
  try {
    const plan = JSON.parse(readFileSync(session.planPath, 'utf8')) as { findings?: unknown[]; risks?: unknown[] }
    const items = Array.isArray(plan.findings) ? plan.findings : Array.isArray(plan.risks) ? plan.risks : []
    return items as Array<Record<string, unknown>>
  } catch {
    return []
  }
}
