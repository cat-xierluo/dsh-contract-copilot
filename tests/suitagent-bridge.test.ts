/** CC-DSH-003 桥面测试：方法映射、approve 排除、错误信封、只读投影与真实 RPC 端到端。 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ConnectionRpcFailure, ConnectionRpcResult } from '@deepseek-ai/dsh-client-connection'
import type { PluginConfig } from '../src/config.ts'
import { handleWorkbenchRpc } from '../src/host-api.ts'
import { SessionStore } from '../src/session.ts'
import {
  createSuitagentBridge,
  SUITAGENT_BRIDGE_SERVICE,
  type SuitagentBridge,
  type SuitagentBridgeEndpoint,
} from '../src/suitagent-bridge.ts'
import type { SessionDetail, StartReviewResult, WorkbenchState } from '../src/workbench-protocol.ts'

const SESSION_ID = '采购合同-20261005120000'
const CONTRACT_PATH = '/tmp/cc-bridge/采购合同.docx'
const REVIEWED_PATH = '/tmp/cc-bridge/sessions/采购合同-20261005120000/reviewed.docx'

type Call = { readonly endpoint: string; readonly payload: unknown }

const DETAIL: SessionDetail = {
  session: {
    id: SESSION_ID,
    contractName: '采购合同',
    contractPath: CONTRACT_PATH,
    state: 'plan_ready',
    outputs: { reviewedDocx: REVIEWED_PATH },
    updatedAt: '2026-10-05T12:00:00.000Z',
    historyTail: [],
    planReview: {
      sourcePlanHash: 'sha-plan-source',
      sourceFindings: [{ id: 'F1' }],
      status: 'awaiting-decisions',
      decisions: {},
      history: [],
    },
  },
  findings: [{ id: 'F1', severity: 'high' }],
}

const STATE: WorkbenchState = {
  sessions: [{ id: SESSION_ID, contractName: '采购合同', state: 'plan_ready', updatedAt: '2026-10-05T12:00:00.000Z' }],
}

const STARTED: StartReviewResult = {
  sessionId: SESSION_ID,
  contractName: '采购合同',
  missing: [{ field: 'partyRole', question: '审查立场？' }],
  nextStep: '请在右侧补齐前置信息。',
}

const NOT_FOUND_ERROR: ConnectionRpcFailure = {
  code: 'contract-copilot/not-found',
  message: `审查 session 不存在: ${SESSION_ID}`,
  details: {},
}

const NOT_FOUND: ConnectionRpcResult<never> = { ok: false, error: NOT_FOUND_ERROR }

/**
 * 替身只登记被允许的 4 个端点：桥面若请求任何其他端点（含 approve），
 * 这里会抛错而不是静默通过——批准门排除因此是可执行的断言，不是注释。
 */
function fakeBridge(responses: Partial<Record<SuitagentBridgeEndpoint, ConnectionRpcResult<unknown>>>): {
  bridge: SuitagentBridge
  calls: Call[]
} {
  const calls: Call[] = []
  const bridge = createSuitagentBridge({
    handleRpc: async (endpoint, payload) => {
      calls.push({ endpoint, payload })
      const reply = responses[endpoint]
      if (reply === undefined) throw new Error(`桥面请求了未登记端点: ${endpoint}`)
      return reply
    },
  })
  return { bridge, calls }
}

const ALL_RESPONSES: Partial<Record<SuitagentBridgeEndpoint, ConnectionRpcResult<unknown>>> = {
  state: { ok: true, value: STATE },
  detail: { ok: true, value: DETAIL },
  start: { ok: true, value: STARTED },
  answers: { ok: true, value: { ok: true } },
}

describe('CC-DSH-003 桥面方法映射', () => {
  it('服务名是消费方约定的 contractCopilotBridge', () => {
    expect(SUITAGENT_BRIDGE_SERVICE).toBe('contractCopilotBridge')
  })

  it('listSessions 走 state 且不带业务参数', async () => {
    const { bridge, calls } = fakeBridge({ state: { ok: true, value: STATE } })

    const result = await bridge.listSessions()

    expect(result).toEqual({ ok: true, value: STATE })
    expect(calls).toEqual([{ endpoint: 'state', payload: {} }])
  })

  it('getSession 走 detail 并原样透传 sessionId', async () => {
    const { bridge, calls } = fakeBridge({ detail: { ok: true, value: DETAIL } })

    const result = await bridge.getSession(SESSION_ID)

    expect(result).toEqual({ ok: true, value: DETAIL })
    expect(calls).toEqual([{ endpoint: 'detail', payload: { sessionId: SESSION_ID } }])
  })

  it('getPlan/getFindings/getOutputs 都只走 detail 一次并做只读投影', async () => {
    const { bridge, calls } = fakeBridge({ detail: { ok: true, value: DETAIL } })

    const plan = await bridge.getPlan(SESSION_ID)
    const findings = await bridge.getFindings(SESSION_ID)
    const outputs = await bridge.getOutputs(SESSION_ID)

    expect(plan).toEqual({
      ok: true,
      value: {
        sessionId: SESSION_ID,
        state: 'plan_ready',
        findingsCount: 1,
        sourcePlanHash: 'sha-plan-source',
        reviewStatus: 'awaiting-decisions',
      },
    })
    expect(findings).toEqual({
      ok: true,
      value: { sessionId: SESSION_ID, state: 'plan_ready', findings: [{ id: 'F1', severity: 'high' }] },
    })
    expect(outputs).toEqual({
      ok: true,
      value: { sessionId: SESSION_ID, state: 'plan_ready', outputs: { reviewedDocx: REVIEWED_PATH } },
    })
    expect(calls).toHaveLength(3)
    expect(calls.every(call => call.endpoint === 'detail')).toBe(true)
  })

  it('downloadInfo 走 detail，source 取合同、reviewed 取修订版、report 缺失即 available=false', async () => {
    const { bridge, calls } = fakeBridge({ detail: { ok: true, value: DETAIL } })

    const source = await bridge.downloadInfo(SESSION_ID, 'source')
    const reviewed = await bridge.downloadInfo(SESSION_ID, 'reviewed')
    const report = await bridge.downloadInfo(SESSION_ID, 'report')

    expect(source).toEqual({
      ok: true,
      value: {
        sessionId: SESSION_ID,
        kind: 'source',
        available: true,
        path: CONTRACT_PATH,
        fileName: '采购合同.docx',
      },
    })
    expect(reviewed).toEqual({
      ok: true,
      value: {
        sessionId: SESSION_ID,
        kind: 'reviewed',
        available: true,
        path: REVIEWED_PATH,
        fileName: 'reviewed.docx',
      },
    })
    expect(report).toEqual({ ok: true, value: { sessionId: SESSION_ID, kind: 'report', available: false } })
    expect(calls.every(call => call.endpoint === 'detail')).toBe(true)
  })

  it('submitIntake 是 start 的确定性提交：无答案时只发一次 start', async () => {
    const { bridge, calls } = fakeBridge({ start: { ok: true, value: STARTED } })

    const result = await bridge.submitIntake({ contractPath: CONTRACT_PATH })

    expect(result).toEqual({ ok: true, value: { ...STARTED, answersStaged: false } })
    expect(calls).toEqual([{ endpoint: 'start', payload: { contractPath: CONTRACT_PATH } }])
  })

  it('submitIntake 带答案时按 start → answers 顺序组合两步', async () => {
    const { bridge, calls } = fakeBridge(ALL_RESPONSES)

    const result = await bridge.submitIntake({
      contractPath: CONTRACT_PATH,
      answers: { partyRole: '乙方', reviewer: '合成审查人' },
    })

    expect(result).toEqual({ ok: true, value: { ...STARTED, answersStaged: true } })
    expect(calls).toEqual([
      { endpoint: 'start', payload: { contractPath: CONTRACT_PATH } },
      { endpoint: 'answers', payload: { sessionId: SESSION_ID, fields: { partyRole: '乙方', reviewer: '合成审查人' } } },
    ])
  })

  it('空答案对象视为不提交 answers（不产生第二步）', async () => {
    const { bridge, calls } = fakeBridge(ALL_RESPONSES)

    const result = await bridge.submitIntake({ contractPath: CONTRACT_PATH, answers: {} })

    expect(result).toEqual({ ok: true, value: { ...STARTED, answersStaged: false } })
    expect(calls).toHaveLength(1)
  })
})

describe('approve 不在桥面', () => {
  it('桥面方法表只有 7 个只读/提交方法，无批准门与 Agent 驱动端点', () => {
    const { bridge } = fakeBridge(ALL_RESPONSES)

    expect(Object.keys(bridge).sort()).toEqual([
      'downloadInfo',
      'getFindings',
      'getOutputs',
      'getPlan',
      'getSession',
      'listSessions',
      'submitIntake',
    ])
  })

  it('穷举所有桥方法，端点集合仍只有 state/detail/start/answers', async () => {
    const { bridge, calls } = fakeBridge(ALL_RESPONSES)

    await bridge.listSessions()
    await bridge.getSession(SESSION_ID)
    await bridge.submitIntake({ contractPath: CONTRACT_PATH, answers: { partyRole: '乙方' } })
    await bridge.getPlan(SESSION_ID)
    await bridge.getFindings(SESSION_ID)
    await bridge.getOutputs(SESSION_ID)
    await bridge.downloadInfo(SESSION_ID, 'source')

    const endpoints = new Set(calls.map(call => call.endpoint))
    expect([...endpoints].sort()).toEqual(['answers', 'detail', 'start', 'state'])
    for (const forbidden of ['approve', 'run-analysis', 'run-delivery', 'cancel', 'document', 'recheck']) {
      expect(endpoints.has(forbidden)).toBe(false)
    }
  })
})

describe('错误信封', () => {
  it('RPC 失败原样透传 code/message/details', async () => {
    const { bridge } = fakeBridge({ detail: NOT_FOUND })

    const result = await bridge.getSession(SESSION_ID)

    expect(result).toEqual({ ok: false, error: NOT_FOUND_ERROR })
  })

  it('只读投影方法在 detail 失败时逐个透传同一错误', async () => {
    const { bridge } = fakeBridge({ detail: NOT_FOUND })

    for (const result of [
      await bridge.getPlan(SESSION_ID),
      await bridge.getFindings(SESSION_ID),
      await bridge.getOutputs(SESSION_ID),
      await bridge.downloadInfo(SESSION_ID, 'reviewed'),
    ]) {
      expect(result).toEqual({ ok: false, error: NOT_FOUND_ERROR })
    }
  })

  it('submitIntake 的 start 失败时不进入 answers 步', async () => {
    const { bridge, calls } = fakeBridge({ start: { ok: false, error: { code: 'contract-copilot/bad-request', message: '合同不存在', details: {} } } })

    const result = await bridge.submitIntake({ contractPath: CONTRACT_PATH, answers: { partyRole: '乙方' } })

    expect(result.ok).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0].endpoint).toBe('start')
  })

  it('submitIntake 的 answers 失败以信封透传（已创建的 session 不回滚）', async () => {
    const { bridge, calls } = fakeBridge({
      start: { ok: true, value: STARTED },
      answers: { ok: false, error: { code: 'contract-copilot/bad-request', message: 'fields 必须是字符串字段对象。', details: {} } },
    })

    const result = await bridge.submitIntake({ contractPath: CONTRACT_PATH, answers: { partyRole: '乙方' } })

    expect(result).toEqual({
      ok: false,
      error: { code: 'contract-copilot/bad-request', message: 'fields 必须是字符串字段对象。', details: {} },
    })
    expect(calls.map(call => call.endpoint)).toEqual(['start', 'answers'])
  })

  it('downloadInfo 的 kind 非法时本地拒绝并复用工作台错误码，且不发 RPC', async () => {
    const { bridge, calls } = fakeBridge({ detail: { ok: true, value: DETAIL } })

    const result = await bridge.downloadInfo(SESSION_ID, 'archive' as unknown as 'source')

    expect(result).toEqual({
      ok: false,
      error: { code: 'contract-copilot/bad-request', message: 'kind 必须是 source、reviewed 或 report。', details: {} },
    })
    expect(calls).toHaveLength(0)
  })
})

describe('只读投影边界', () => {
  it('无 planReview 时 getPlan 不产出任何 hash 字段', async () => {
    const { bridge } = fakeBridge({
      detail: {
        ok: true,
        value: { ...DETAIL, session: { ...DETAIL.session, planReview: undefined, state: 'created' }, findings: [] },
      },
    })

    const result = await bridge.getPlan(SESSION_ID)

    expect(result).toEqual({ ok: true, value: { sessionId: SESSION_ID, state: 'created', findingsCount: 0 } })
  })

  it('已批准时 getPlan 带出 approvedPlanHash', async () => {
    const { bridge } = fakeBridge({
      detail: {
        ok: true,
        value: {
          ...DETAIL,
          session: {
            ...DETAIL.session,
            planReview: {
              ...DETAIL.session.planReview!,
              status: 'approved',
              approvedPlanHash: 'sha-plan-approved',
            },
          },
        },
      },
    })

    const result = await bridge.getPlan(SESSION_ID)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toMatchObject({
      approvedPlanHash: 'sha-plan-approved',
      reviewStatus: 'approved',
    })
  })
})

describe('真实 handleWorkbenchRpc 端到端', () => {
  let root: string
  let store: SessionStore
  let config: PluginConfig
  let contract: string

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'cc-bridge-'))
    store = new SessionStore(path.join(root, 'sessions'))
    config = {
      skillRoot: path.join(root, 'skill'),
      pythonExecutable: 'python3',
      sessionsDir: path.join(root, 'sessions'),
      injectProgress: true,
      workbench: { enabled: true },
    }
    contract = path.join(root, '设备采购合同（合成）.docx')
    writeFileSync(contract, 'fixture')
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  /** 真实接线：index.ts 里 provide 的注入形状。 */
  const wire = (): SuitagentBridge => createSuitagentBridge({
    handleRpc: async (endpoint, payload) => handleWorkbenchRpc(config, store, endpoint, payload),
  })

  it('submitIntake 提交合成材料后可用只读面完整回查', async () => {
    const bridge = wire()

    const submitted = await bridge.submitIntake({
      contractPath: contract,
      answers: { partyRole: '乙方', reviewPurpose: '签约前把关' },
    })
    expect(submitted.ok).toBe(true)
    if (!submitted.ok) return
    const sessionId = submitted.value.sessionId
    expect(submitted.value.answersStaged).toBe(true)
    expect(submitted.value.missing.length).toBeGreaterThan(0)
    expect(sessionId.length).toBeGreaterThan(0)

    // 答案落在 session.pendingAnswers（不推进状态；消费方仍需走工具面 intake）
    expect(store.get(sessionId)?.pendingAnswers).toMatchObject({ partyRole: '乙方' })
    expect(store.get(sessionId)?.state).toBe('created')

    const session = await bridge.getSession(sessionId)
    expect(session.ok).toBe(true)
    if (!session.ok) return
    expect(session.value.session.state).toBe('created')

    const plan = await bridge.getPlan(sessionId)
    expect(plan).toEqual({ ok: true, value: { sessionId, state: 'created', findingsCount: 0 } })

    const findings = await bridge.getFindings(sessionId)
    expect(findings.ok && findings.value.findings).toEqual([])

    const outputs = await bridge.getOutputs(sessionId)
    expect(outputs.ok && outputs.value.outputs).toEqual({})

    const source = await bridge.downloadInfo(sessionId, 'source')
    expect(source.ok && source.value).toMatchObject({ kind: 'source', available: true, fileName: '设备采购合同（合成）.docx' })
    const reviewed = await bridge.downloadInfo(sessionId, 'reviewed')
    expect(reviewed.ok && reviewed.value).toEqual({ sessionId, kind: 'reviewed', available: false })

    const listed = await bridge.listSessions()
    expect(listed.ok && listed.value.sessions.map(entry => entry.id)).toContain(sessionId)
  })

  it('合成材料不存在时返回 bad-request 错误信封，桥面不吞异常', async () => {
    const bridge = wire()

    const result = await bridge.submitIntake({ contractPath: path.join(root, '不存在.docx') })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('contract-copilot/bad-request')
  })

  it('未知 session 的只读查询返回 not-found 错误信封', async () => {
    const bridge = wire()

    const result = await bridge.getSession('不存在的-session')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('contract-copilot/not-found')
  })
})

describe('CC-DSH-013-A 案内备注与快照隔离', () => {
  const NOTE = 'INTERNAL_NOTE_MARKER-不得跨插件'
  const decisionWithNote = {
    findingId: 'F1',
    disposition: 'accept' as const,
    severity: 'P0',
    note: NOTE,
    decidedAt: '2026-10-05T12:30:00.000Z',
    decidedBy: 'workbench-user' as const,
  }
  const approvedReview = (): NonNullable<SessionDetail['session']['planReview']> => ({
    sourcePlanHash: 'sha-plan-source',
    sourceFindings: [{ id: 'F1', severity: 'high', legal_basis: ['示例依据'], privateMaterial: { text: NOTE } }],
    status: 'approved',
    approvedPlanHash: 'sha-plan-approved',
    decisions: { F1: decisionWithNote },
    history: [
      { at: '2026-10-05T12:00:00.000Z', kind: 'plan-generated', planHash: 'sha-plan-source' },
      {
        at: '2026-10-05T12:30:00.000Z',
        kind: 'plan-approved',
        sourcePlanHash: 'sha-plan-source',
        approvedPlanHash: 'sha-plan-approved',
        decisions: [decisionWithNote],
      },
    ],
  })

  const detailed = (): SessionDetail => ({
    session: {
      ...DETAIL.session,
      state: 'delivered',
      planReview: approvedReview(),
      outputs: {
        reviewedDocx: REVIEWED_PATH, archiveDir: NOTE,
        stats: { applied: 1, skipped: 0, failed: 0, reportOnly: 0 },
        hashes: { reviewed: 'reviewed-sha', report: 'report-sha' },
      },
      preflight: { sourceHash: 'source-sha', excerpt: NOTE, settings: { priority: NOTE } },
    },
    findings: [{ id: 'F1', severity: 'high', legal_basis: ['示例依据', { text: NOTE }], followup_question: NOTE }],
    suggestedQuestions: { F1: NOTE },
  })

  it('getSession 不交出当前决定与批准历史里的律师备注', async () => {
    const source = detailed()
    const { bridge } = fakeBridge({ detail: { ok: true, value: source } })

    const result = await bridge.getSession(SESSION_ID)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(JSON.stringify(result.value)).not.toContain(NOTE)
    expect(result.value.session.planReview?.decisions.F1).toEqual({
      findingId: 'F1', disposition: 'accept', severity: 'P0',
      decidedAt: '2026-10-05T12:30:00.000Z', decidedBy: 'workbench-user',
    })
    expect(result.value.session.planReview?.history[1]).toMatchObject({
      kind: 'plan-approved', approvedPlanHash: 'sha-plan-approved',
    })
    expect(result.value.findings).toEqual([{ id: 'F1', severity: 'high', legal_basis: ['示例依据'] }])
    expect(await bridge.getFindings(SESSION_ID)).toMatchObject({ ok: true, value: { findings: result.value.findings } })
    expect(JSON.stringify(await bridge.getOutputs(SESSION_ID))).not.toContain(NOTE)
  })

  it('桥面返回独立快照，改返回值不回写本插件记录', async () => {
    const source = detailed()
    const { bridge } = fakeBridge({ detail: { ok: true, value: source } })

    const first = await bridge.getSession(SESSION_ID)
    if (!first.ok) throw new Error('expected ok')
    first.value.session.planReview!.decisions.F1 = { ...decisionWithNote, disposition: 'omit' }
    const entry = first.value.session.planReview!.history[0]!
    expect(Reflect.set(entry, 'at', 'changed')).toBe(true)
    first.value.findings[0]!.severity = 'low'
    const basis = first.value.findings[0]!.legal_basis as string[]
    basis.push('额外依据')
    first.value.session.outputs.stats!.failed = 7

    expect(source.session.planReview?.decisions.F1?.disposition).toBe('accept')
    expect(source.session.planReview?.history[0]?.at).toBe('2026-10-05T12:00:00.000Z')
    expect(source.findings[0]?.severity).toBe('high')
    expect(source.findings[0]?.legal_basis).toHaveLength(2)
    expect(source.session.outputs.stats?.failed).toBe(0)

    const second = await bridge.getSession(SESSION_ID)
    expect(second.ok && second.value.session.planReview?.decisions.F1?.disposition).toBe('accept')
    expect(second.ok && second.value.findings[0]?.severity).toBe('high')
  })

  it('listSessions / getFindings / getOutputs 同样交出独立副本', async () => {
    const source = detailed()
    const state = { sessions: [{ ...STATE.sessions[0]!, clientName: NOTE }], deletedSessionIds: [SESSION_ID] }
    const { bridge } = fakeBridge({
      state: { ok: true, value: state },
      detail: { ok: true, value: source },
    })

    const listed = await bridge.listSessions()
    expect(JSON.stringify(listed)).not.toContain(NOTE)
    if (listed.ok) Reflect.set(listed.value.sessions[0]!, 'state', 'failed')
    expect(state.sessions[0]?.state).toBe('plan_ready')

    const findings = await bridge.getFindings(SESSION_ID)
    if (findings.ok) findings.value.findings.length = 0
    expect(source.findings).toHaveLength(1)

    const outputs = await bridge.getOutputs(SESSION_ID)
    if (!outputs.ok) throw new Error('expected ok')
    outputs.value.outputs.reviewedDocx = '/tmp/被改写.docx'
    expect(source.session.outputs.reviewedDocx).toBe(REVIEWED_PATH)
  })

  it('工作台 detail 仍能读到同一份内部备注，桥面读不到', async () => {
    const isolatedRoot = mkdtempSync(path.join(tmpdir(), 'cc-013-a-'))
    try {
      const sessionsDir = path.join(isolatedRoot, 'sessions')
      const isolatedConfig = {
        skillRoot: path.join(isolatedRoot, 'skill'),
        pythonExecutable: 'python3',
        sessionsDir,
        injectProgress: false,
        workbench: { enabled: true },
      }
      const contract = path.join(isolatedRoot, '采购合同（合成）.docx')
      writeFileSync(contract, 'fixture')
      const store = new SessionStore(sessionsDir)
      const created = store.create(contract, '采购合同')
      const reviewedDocx = path.join(isolatedRoot, '正式审查稿（合成）.docx')
      writeFileSync(reviewedDocx, 'approved fixture')
      store.save({
        ...created,
        state: 'delivered',
        planReview: approvedReview(),
        outputs: { reviewedDocx, stats: { applied: 1, skipped: 0, failed: 0, reportOnly: 0 } },
      })
      const record = path.join(sessionsDir, `${created.id}.json`)
      const storedBefore = readFileSync(record)
      const documentBefore = readFileSync(reviewedDocx)
      const detail = await handleWorkbenchRpc(isolatedConfig, store, 'detail', { sessionId: created.id })
      expect(detail).toMatchObject({ ok: true, value: { session: { planReview: { decisions: { F1: { note: NOTE } } } } } })

      const bridge = createSuitagentBridge({
        handleRpc: (endpoint, payload) => handleWorkbenchRpc(isolatedConfig, store, endpoint, payload),
      })
      const crossed = await bridge.getSession(created.id)
      expect(crossed.ok).toBe(true)
      expect(JSON.stringify(crossed)).not.toContain(NOTE)
      if (!crossed.ok) throw new Error('expected ok')
      crossed.value.session.outputs.stats!.failed = 9
      crossed.value.session.planReview!.decisions.F1 = { ...decisionWithNote, disposition: 'omit' }
      expect(await bridge.getSession(created.id)).toMatchObject({
        ok: true, value: { session: { outputs: { stats: { failed: 0 } }, planReview: { decisions: { F1: { disposition: 'accept' } } } } },
      })
      expect(readFileSync(record)).toEqual(storedBefore)
      expect(readFileSync(reviewedDocx)).toEqual(documentBefore)
    } finally {
      rmSync(isolatedRoot, { recursive: true, force: true })
    }
  })
})
