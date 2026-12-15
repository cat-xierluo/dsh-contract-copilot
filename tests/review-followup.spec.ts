import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildAnalysisPrompt, buildDeliveryPrompt, type ContractAgentCoordinator } from '../src/agent-coordinator.ts'
import type { PluginConfig } from '../src/config.ts'
import { handleWorkbenchRpc } from '../src/host-api.ts'
import { approvePlan, beginPlanReview } from '../src/plan-review.ts'
import { resolveFindingEvidence } from '../src/review-context.ts'
import { SessionStore, type ContractSession } from '../src/session.ts'
import { createSuitagentBridge } from '../src/suitagent-bridge.ts'
import type { FollowupReviewResult, SessionDetail, WorkbenchState } from '../src/workbench-protocol.ts'
import { writeContractDocx } from './docx-fixture.ts'

const contractText = '验收条款：软件交付后五日自动视为验收。'
const question = '该安排是否已确认？'
const answer = '必须由合成业务负责人及技术负责人共同书面确认。'
const source = '合成验收纪要'
const signedPlan = { summary: {}, findings: [
  { id: 'R001', clause: '验收条款', risk: '验收流程不明确', severity: 'P1', target_text: contractText, recommended_text: '明确共同书面验收' },
  { id: 'R002', clause: '另一验收条款', risk: '另一范围不应成为追问焦点', severity: 'P1' },
] }
let dir: string
let store: SessionStore
let config: PluginConfig

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cc-review-followup-'))
  store = new SessionStore(dir)
  config = { workbench: { enabled: true }, pythonExecutable: 'python3', skillRoot: dir, sessionsDir: dir, injectProgress: false }
})
afterEach(() => rmSync(dir, { force: true, recursive: true }))

function record(name: string, delivered = false): ContractSession {
  const contractPath = path.join(dir, name + '.docx')
  writeContractDocx(contractPath, [contractText, name])
  const sourceHash = createHash('sha256').update(readFileSync(contractPath)).digest('hex')
  const session = store.create(contractPath, name, { sourceHash, excerpt: contractText, settings: {} })
  const planPath = path.join(store.artifactsDir(session.id), 'plan.json')
  writeFileSync(planPath, JSON.stringify({ ...signedPlan, meta: { contract_name: name } }))
  const planReview = beginPlanReview(planPath)
  const intake = {
    clientName: '合成客户', partyRole: '甲方', reviewPurpose: '谈判修订',
    reviewIntensity: '常规', editPolicy: 'comment-first', reviewer: { author: '合成审查人', organization: '测试机构' },
  }
  const draft = { ...session, state: 'plan_ready' as const, planPath, planReview, intake,
    reviewContext: { contractType: 'service' as const, industry: '', materials: [], rules: [] } }
  if (!delivered) {
    store.save(draft)
    return draft
  }
  const approved = approvePlan(draft, planReview.sourcePlanHash, [{ findingId: 'R001', disposition: 'accept' }, { findingId: 'R002', disposition: 'report-only' }])
  const output = path.join(store.artifactsDir(session.id), 'first-round.docx')
  writeContractDocx(output, ['原已批准文书成果'])
  const done = { ...draft, planPath: approved.planPath, planReview: approved.planReview, state: 'delivered' as const,
    outputs: { reviewedDocx: output } }
  store.save(done)
  return done
}

function target(session: ContractSession, expectedRevision = 0) {
  return { sessionId: session.id, sourcePlanHash: session.planReview!.sourcePlanHash, generation: 1, findingId: 'R001', expectedRevision }
}

function fixture(runAnalysis = vi.fn(async () => ({ accepted: true as const }))) {
  const coordinator = { isBusy: vi.fn(() => false), runAnalysis } as unknown as ContractAgentCoordinator
  const rpc = (endpoint: string, input: unknown) => handleWorkbenchRpc(config, store, endpoint, input, coordinator)
  async function value<T>(endpoint: string, input: unknown): Promise<T> {
    const result = await rpc(endpoint, input)
    if (!result.ok) throw new Error(result.error.message)
    return result.value as T
  }
  return { rpc, value, runAnalysis }
}

describe('same-case supplemental review', () => {
  it('stores a question, commences one confirmed supplemental round and keeps approved files and decision intact', async () => {
    const parent = record('合成原审查', true)
    const { rpc, value, runAnalysis } = fixture()
    const oldPlan = readFileSync(parent.planPath!)
    const oldDoc = readFileSync(parent.outputs.reviewedDocx!)
    const decisions = parent.planReview?.decisions

    expect(await rpc('save-finding-followup', { ...target(parent), question })).toMatchObject({
      ok: true, value: { question, revision: 1 },
    })
    expect(await rpc('start-followup-review', target(parent, 1))).toMatchObject({
      ok: false, error: { code: 'REVIEW_CONTEXT_FOLLOWUP_UNCONFIRMED' },
    })
    expect(await rpc('save-finding-followup', {
      ...target(parent, 1), question, answer: { source, text: answer, confirmed: false },
    })).toMatchObject({ ok: false })
    expect(runAnalysis).not.toHaveBeenCalled()
    const result = await value<{ revision: number }>('save-finding-followup', {
      ...target(parent, 1), question, answer: { source, text: answer, confirmed: true },
    })
    expect(result.revision).toBe(2)
    expect(new SessionStore(dir).get(parent.id)?.findingFollowups?.[0]?.answer).toMatchObject({ source, text: answer })

    const [one, two] = await Promise.all([
      value<FollowupReviewResult>('start-followup-review', target(parent, 2)),
      value<FollowupReviewResult>('start-followup-review', target(parent, 2)),
    ])
    expect(one.sessionId).toBe(two.sessionId)
    expect(one.sessionId).not.toBe(parent.id)
    expect(runAnalysis).toHaveBeenCalledExactlyOnceWith(one.sessionId)
    const round = new SessionStore(dir).get(one.sessionId)!
    expect(round).toMatchObject({
      state: 'intake_done', outputs: {}, intake: parent.intake,
      roundSource: { sessionId: parent.id, findingId: 'R001', answerRevision: 2 },
      reviewContext: { followupMaterials: [{ id: 'F1', source, status: 'confirmed', text: expect.stringContaining(answer) }] },
    })
    expect(round.contractPath).not.toBe(parent.contractPath)
    expect(readFileSync(round.contractPath)).toEqual(readFileSync(parent.contractPath))
    expect(round.preflight?.sourceHash).toBe(parent.preflight?.sourceHash)
    expect(round.planReview).toBeUndefined()
    expect(store.get(parent.id)).toMatchObject({ state: 'delivered', outputs: parent.outputs, planReview: { decisions } })
    expect(readFileSync(parent.planPath!)).toEqual(oldPlan)
    expect(readFileSync(parent.outputs.reviewedDocx!)).toEqual(oldDoc)
    expect(store.get(parent.id)?.reviewContext?.followupMaterials).toBeUndefined()

    const prompt = buildAnalysisPrompt(round, contractText, 40_000)
    expect(prompt).toContain('本轮为同一原稿的补料复审')
    expect(prompt).toContain(answer)
    expect(prompt).toContain('F1')
    expect(prompt).toContain('"supplementalFocus":{"findingId":"R001","clause":"验收条款","quote":"' + contractText
      + '","risk":"验收流程不明确","suggestion":"明确共同书面验收"}')
    expect(prompt).not.toContain('另一范围不应成为追问焦点')
    expect(buildDeliveryPrompt(round)).not.toContain('supplementalFocus')
    expect(buildDeliveryPrompt(round)).not.toContain(answer)
    expect(resolveFindingEvidence(round.reviewContext, { materialIds: ['F1'], rules: [] })?.materialIds).toEqual(['F1'])
    expect(() => resolveFindingEvidence(parent.reviewContext, { materialIds: ['F1'], rules: [] })).toThrow()
    const detail = await value<SessionDetail>('detail', { sessionId: parent.id })
    expect(detail.findingFollowups).toMatchObject([{ roundId: one.sessionId }])
    expect((await value<WorkbenchState>('state', {})).sessions.find(s => s.id === one.sessionId)?.supplementalReview).toBe(true)
    const bridge = createSuitagentBridge({ handleRpc: rpc })
    expect(JSON.stringify(await bridge.getSession(parent.id))).not.toContain(answer)
    expect(JSON.stringify(await bridge.getSession(round.id))).not.toContain('roundSource')
  })

  it('rejects a cross-record plan, a stale revision and identical plan bytes from an older generation', async () => {
    const first = record('第一案')
    const second = record('第二案')
    const { rpc, runAnalysis } = fixture()
    await expect(rpc('save-finding-followup', { ...target(first), sessionId: second.id, question })).resolves.toMatchObject({
      ok: false, error: { code: 'REVIEW_CONTEXT_FOLLOWUP_STALE' },
    })
    expect(await rpc('save-finding-followup', { ...target(first), question })).toMatchObject({ ok: true })
    expect(await rpc('save-finding-followup', { ...target(first), question: '错误覆盖' })).toMatchObject({ ok: false })
    const updated = store.get(first.id)!
    store.save({ ...updated, planReview: beginPlanReview(updated.planPath!, updated.planReview) })
    expect(await rpc('save-finding-followup', { ...target(first, 1), question })).toMatchObject({
      ok: false, error: { code: 'REVIEW_CONTEXT_FOLLOWUP_STALE' },
    })
    expect(await rpc('detail', { sessionId: first.id })).toMatchObject({ ok: true, value: expect.not.objectContaining({ findingFollowups: expect.anything() }) })
    expect(runAnalysis).not.toHaveBeenCalled()
  })

  it('preserves a retryable round when dispatch fails and rejects changed source bytes before creating a round', async () => {
    const first = record('改稿')
    const second = record('可重试')
    const { rpc, value, runAnalysis } = fixture(vi.fn(async () => { throw new Error('host unavailable') }))
    for (const record of [first, second]) {
      expect(await rpc('save-finding-followup', { ...target(record), question,
        answer: { source, text: answer, confirmed: true } })).toMatchObject({ ok: true })
    }
    writeFileSync(first.contractPath, 'changed')
    expect(await rpc('start-followup-review', target(first, 1))).toMatchObject({ ok: false })
    expect(runAnalysis).not.toHaveBeenCalled()
    const result = await value<FollowupReviewResult>('start-followup-review', target(second, 1))
    expect(result).toMatchObject({ started: false, retryAvailable: true })
    expect(store.get(result.sessionId)?.state).toBe('intake_done')
    expect(await value<FollowupReviewResult>('start-followup-review', target(second, 1))).toMatchObject({ sessionId: result.sessionId })
    expect(runAnalysis).toHaveBeenCalledOnce()
  })
})
