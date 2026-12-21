import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PluginConfig } from '../src/config.ts'
import { handleWorkbenchRpc } from '../src/host-api.ts'
import { approvePlan, beginPlanReview } from '../src/plan-review.ts'
import { createReviewClient, listReviewRules, saveReviewRule, snapshotReviewContext } from '../src/review-context.ts'
import { classifyReusability, reviewExperienceBlocked } from '../src/review-experience.ts'
import type { ReviewExperienceResult } from '../src/review-experience-types.ts'
import { SessionStore, type ContractSession } from '../src/session.ts'
import { ExperienceCard, ExperienceRuleComparison } from '../src/client/ReviewExperiencePanel.tsx'
import { writeContractDocx } from './docx-fixture.ts'

let directory: string
let store: SessionStore
let config: PluginConfig

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), 'cc-experience-'))
  store = new SessionStore(directory)
  config = { workbench: { enabled: true }, pythonExecutable: 'python3', skillRoot: directory, sessionsDir: directory, injectProgress: false }
})
afterEach(() => rmSync(directory, { force: true, recursive: true }))

function record(name: string, note: string, partyRole = '甲方', secondNote?: string): ContractSession {
  const client = createReviewClient(directory, { name: '合成客户', background: '' })
  const source = path.join(directory, name + '.docx')
  writeContractDocx(source, ['交付后五日视为验收。'])
  const sourceHash = createHash('sha256').update(readFileSync(source)).digest('hex')
  const session = store.create(source, name, { sourceHash, excerpt: '交付后五日视为验收。', settings: {} })
  const planPath = path.join(store.artifactsDir(session.id), 'plan.json')
  const notes = secondNote === undefined ? [note] : [note, secondNote]
  writeFileSync(planPath, JSON.stringify({ findings: notes.map((_value, index) => ({
    id: `R00${index + 1}`, clause: '按原文引句定位', risk: '验收标准', severity: 'P1', action: 'report-only',
  })) }))
  const review = beginPlanReview(planPath)
  const draft = { ...session, state: 'plan_ready' as const, planPath, planReview: review,
    intake: { clientName: client.name, partyRole, reviewPurpose: '谈判', reviewIntensity: '常规',
      editPolicy: 'comment-first', reviewer: { author: '合成律师', organization: '测试' } },
    reviewContext: { contractType: 'sale' as const, industry: '', client, materials: [], rules: [] } }
  const approved = approvePlan(draft, review.sourcePlanHash, notes.map((_value, index) => ({
    findingId: `R00${index + 1}`, disposition: 'accept' as const, note: notes[index],
  })))
  const result = { ...draft, planPath: approved.planPath, planReview: approved.planReview }
  store.save(result)
  return result
}

async function rpc(endpoint: string, input: unknown) {
  return handleWorkbenchRpc(config, store, endpoint, input)
}

async function candidates(session: ContractSession): Promise<ReviewExperienceResult['candidates']> {
  const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
  if (!result.ok) throw new Error(result.error.message)
  return (result.value as ReviewExperienceResult).candidates
}

describe('review experience candidates', () => {
  it('requires confirmed save and persists one provenance-bound rule for the right client and role', async () => {
    const session = record('合成第一单', '验收应提交测试报告，并由具名负责人确认。')
    const [candidate] = await candidates(session)
    expect(candidate).toMatchObject({ findingId: 'R001', title: '验收标准', status: 'pending', preferred: expect.stringContaining('测试报告') })
    expect(listReviewRules(directory)).toHaveLength(0)
    const input = { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash, candidateId: candidate!.id,
      action: 'save', title: candidate!.title, preferred: candidate!.preferred, fallback: '', escalation: '', confirmed: true }
    expect(await rpc('decide-review-experience', { ...input, confirmed: false })).toMatchObject({ ok: false })
    expect(await rpc('decide-review-experience', input)).toMatchObject({ ok: true, value: { candidates: [{ status: 'saved' }] } })
    expect(await rpc('decide-review-experience', input)).toMatchObject({ ok: true, value: { candidates: [{ status: 'saved' }] } })
    const [rule] = listReviewRules(directory)
    expect(rule).toMatchObject({ binding: { clientId: session.reviewContext!.client!.id, partyRole: '甲方' },
      decisionSource: { findingId: 'R001', contractName: '合成第一单', findingTitle: '验收标准', generation: 1 } })
    expect(listReviewRules(directory)).toHaveLength(1)
    const ref = { id: rule.id, revision: rule.revision }
    const original = await rpc('review-rule-source', ref)
    expect(original).toMatchObject({ ok: true, value: {
      findingId: 'R001', risk: '验收标准', contractName: '合成第一单', decidedAt: rule.decisionSource!.decisionAt,
    } })
    if (original.ok) expect(Object.keys(original.value as object).sort()).toEqual(
      ['clause', 'contractName', 'decidedAt', 'disposition', 'findingId', 'risk'])
    expect(await rpc('review-rule-source', { ...ref, revision: ref.revision + 1 })).toMatchObject({ ok: false })
    const base = { contractType: 'sale', industry: '', clientId: session.reviewContext!.client!.id,
      materials: [], rules: [{ id: rule!.id, revision: rule!.revision }] }
    expect(snapshotReviewContext(directory, base, '合成客户', '甲方').rules).toHaveLength(1)
    expect(() => snapshotReviewContext(directory, base, '合成客户', '乙方')).toThrow()
    const other = createReviewClient(directory, { name: '合成客户', background: '' })
    expect(() => snapshotReviewContext(directory, { ...base, clientId: other.id }, '合成客户', '甲方')).toThrow()
    expect((await candidates(new SessionStore(directory).get(session.id)!))[0]?.status).toBe('saved')
    // A stale in-memory store must never make a changed or deleted source look current.
    const persisted = new SessionStore(directory)
    const originalCase = persisted.readSnapshot(session.id)!
    const current = originalCase.planReview!
    const decision = current.decisions.R001
    const variants = [
      { intake: { ...originalCase.intake!, partyRole: '乙方' } },
      { reviewContext: { ...originalCase.reviewContext!, client: other } },
      { reviewContext: { ...originalCase.reviewContext!, contractType: 'other' as const } },
      { planReview: { ...current, approvedPlanHash: 'f'.repeat(64) } },
      { planReview: { ...current, decisions: { R001: { ...decision, decidedAt: '2026-01-01' } } } },
    ]
    for (const change of variants) {
      persisted.save({ ...originalCase, ...change })
      expect(await rpc('review-rule-source', ref)).toMatchObject({ ok: false })
    }
    persisted.save(originalCase)
    expect(await rpc('review-rule-source', ref)).toMatchObject({ ok: true })
    persisted.remove(session.id, persisted.get(session.id)!.updatedAt)
    expect(await rpc('review-rule-source', ref)).toMatchObject({ ok: false })
  })

  it('rejects forged and stale targets, and never proposes a blank or explicit case-only note', async () => {
    const first = record('第一案', '验收前需提交测试报告。')
    const second = record('第二案', '仅本案特殊处理，不作为常规口径。')
    const blank = record('第三案', '')
    expect(await candidates(second)).toEqual([])
    expect(await candidates(blank)).toEqual([])
    const [candidate] = await candidates(first)
    expect(await rpc('decide-review-experience', { sessionId: second.id, approvedPlanHash: second.planReview!.approvedPlanHash,
      candidateId: candidate!.id, action: 'dismiss' })).toMatchObject({ ok: false })
    expect(await rpc('review-experience', { sessionId: first.id, approvedPlanHash: 'wrong' })).toMatchObject({ ok: false })
    expect(await rpc('decide-review-experience', { sessionId: first.id, approvedPlanHash: first.planReview!.approvedPlanHash,
      candidateId: candidate!.id, action: 'case-only' })).toMatchObject({ ok: true, value: { candidates: [{ status: 'case-only' }] } })
    expect(await rpc('save-reviewed-rule', { sessionId: first.id, approvedPlanHash: first.planReview!.approvedPlanHash,
      findingId: 'R001', decidedAt: first.planReview!.decisions.R001!.decidedAt, title: '验收', preferred: '规则',
      fallback: '', escalation: '', confirmed: true })).toMatchObject({ ok: false })
    expect((await candidates(new SessionStore(directory).get(first.id)!))[0]?.status).toBe('case-only')
  })

  it('surfaces a same-scope title conflict and refuses overwriting it', async () => {
    const session = record('冲突案', '验收前须提交测试报告。')
    const client = session.reviewContext!.client!
    saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
      title: '验收标准', preferred: '既有要求', fallback: '', escalation: '', source: '已确认' },
      bindClient: { clientId: client.id, partyRole: '甲方' } })
    const [candidate] = await candidates(session)
    expect(candidate?.matches).toBe(true)
    const comparison = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!comparison.ok) throw new Error(comparison.error.message)
    expect((comparison.value as ReviewExperienceResult).rules).toMatchObject([{ title: '验收标准', preferred: '既有要求' }])
    expect(await rpc('decide-review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash,
      candidateId: candidate!.id, action: 'save', title: '验收标准', preferred: candidate!.preferred,
      fallback: '', escalation: '', confirmed: true })).toMatchObject({ ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_COMPARE_REQUIRED' } })
    expect(await rpc('decide-review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash,
      candidateId: candidate!.id, action: 'save', title: '验收标准', preferred: candidate!.preferred,
      fallback: '', escalation: '', confirmed: true,
      reviewedMatches: (comparison.value as ReviewExperienceResult).rules!.map(({ id, revision }) => ({ id, revision })) }))
      .toMatchObject({ ok: false, error: { code: 'REVIEW_CONTEXT_MEMORY_CONFLICT' } })
    expect(listReviewRules(directory)).toHaveLength(1)
  })

  it('invalidates an earlier generation even if approved bytes and timestamps match', async () => {
    const session = record('代次测试', '验收前须提交报告。')
    const [candidate] = await candidates(session)
    const review = session.planReview!
    store.save({ ...session, planReview: { ...review, history: [
      ...review.history, { at: review.decisions.R001!.decidedAt, kind: 'plan-generated', planHash: review.sourcePlanHash },
    ] } })
    expect(await rpc('decide-review-experience', { sessionId: session.id, approvedPlanHash: review.approvedPlanHash,
      candidateId: candidate!.id, action: 'dismiss' })).toMatchObject({ ok: false })
    expect((await candidates(store.get(session.id)!))[0]?.id).not.toBe(candidate!.id)
    expect(listReviewRules(directory)).toHaveLength(0)
  })

  it('rejects altered approved plan bytes and does not create a rule', async () => {
    const session = record('改稿测试', '验收前须提交报告。')
    const [candidate] = await candidates(session)
    writeFileSync(session.planPath!, '{}')
    expect(await rpc('decide-review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash,
      candidateId: candidate!.id, action: 'save', title: '验收', preferred: '验收前须提交报告。',
      fallback: '', escalation: '', confirmed: true })).toMatchObject({ ok: false })
    expect(listReviewRules(directory)).toHaveLength(0)
  })

  it.each(['本合同交期特殊，仅此次同意付款提前。', '仅此单使用此条件。', '本次特批提前付款。', 'This time only: accept early payment.',
    '🙂！', '同意建议'])('does not propose a case-only or non-substantive note %s', async (note) => {
    expect(await candidates(record(note, note))).toEqual([])
  })

  it('rechecks case-only decisions across stale host caches without losing other markers', async () => {
    const first = record('缓存甲', '验收前必须提交测试报告。')
    const second = record('缓存乙', '付款前必须提供发票。')
    const secondHost = new SessionStore(directory)
    secondHost.get(first.id)
    secondHost.get(second.id)
    const [firstCandidate] = await candidates(first)
    const [secondCandidate] = await candidates(second)
    const firstBase = { sessionId: first.id, approvedPlanHash: first.planReview!.approvedPlanHash, candidateId: firstCandidate!.id }
    const secondBase = { sessionId: second.id, approvedPlanHash: second.planReview!.approvedPlanHash, candidateId: secondCandidate!.id }
    expect(await rpc('decide-review-experience', { ...firstBase, action: 'case-only' })).toMatchObject({ ok: true })
    const staleRpc = (endpoint: string, input: unknown) => handleWorkbenchRpc(config, secondHost, endpoint, input)
    expect(await staleRpc('decide-review-experience', { ...firstBase, action: 'save', title: firstCandidate!.title,
      preferred: firstCandidate!.preferred, fallback: '', escalation: '', confirmed: true })).toMatchObject({ ok: false })
    expect(await staleRpc('save-reviewed-rule', { sessionId: first.id, approvedPlanHash: first.planReview!.approvedPlanHash,
      findingId: 'R001', decidedAt: first.planReview!.decisions.R001!.decidedAt, title: '验收',
      preferred: '测试', fallback: '', escalation: '', confirmed: true })).toMatchObject({ ok: false })
    expect(await staleRpc('decide-review-experience', { ...secondBase, action: 'dismiss' })).toMatchObject({ ok: true })
    expect((await candidates(store.get(first.id)!))[0]?.status).toBe('case-only')
    expect((await candidates(store.get(second.id)!))[0]?.status).toBe('dismissed')
    expect(listReviewRules(directory)).toHaveLength(0)
  })

  it('checks the latest approval and deletion in a second host with stale cache', async () => {
    const session = record('旧缓存方案', '验收前必须提交测试报告。')
    const secondHost = new SessionStore(directory)
    secondHost.get(session.id)
    const [candidate] = await candidates(session)
    const updated = store.get(session.id)!
    store.save({ ...updated, planReview: beginPlanReview(updated.planPath!, updated.planReview) })
    const payload = { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash, candidateId: candidate!.id, action: 'dismiss' }
    expect(await handleWorkbenchRpc(config, secondHost, 'decide-review-experience', payload)).toMatchObject({ ok: false })
    store.remove(session.id, store.get(session.id)!.updatedAt)
    expect(await handleWorkbenchRpc(config, secondHost, 'decide-review-experience', payload)).toMatchObject({ ok: false })
  })

  it('rejects same-topic existing rules through the old manual entry', async () => {
    const session = record('旧入口冲突', '验收前须提交测试报告。')
    const client = session.reviewContext!.client!
    saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
      title: '验收标准', preferred: '既有要求', fallback: '', escalation: '', source: '已确认' },
      bindClient: { clientId: client.id, partyRole: '甲方' } })
    expect(await rpc('save-reviewed-rule', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash,
      findingId: 'R001', decidedAt: session.planReview!.decisions.R001!.decidedAt, title: '验收标准',
      preferred: '新要求', fallback: '', escalation: '', confirmed: true }))
      .toMatchObject({ ok: false, error: { code: 'REVIEW_CONTEXT_MEMORY_CONFLICT' } })
    expect(listReviewRules(directory)).toHaveLength(1)
  })

  it('preserves two finding decisions from different hosts for the same case', async () => {
    const initial = record('同案双项', '第一项要求交付报告。')
    const planPath = path.join(store.artifactsDir(initial.id), 'two-findings.json')
    writeFileSync(planPath, JSON.stringify({ findings: [
      { risk: '跳过的事项', severity: 'P1' },
      { risk: '验收要求', severity: 'P1' },
      { risk: '付款要求', severity: 'P1' },
    ] }))
    const review = beginPlanReview(planPath, initial.planReview)
    const draft = { ...initial, planPath, planReview: review }
    const approved = approvePlan(draft, review.sourcePlanHash, [
      { findingId: 'R001', disposition: 'omit' },
      { findingId: 'R002', disposition: 'accept', note: '验收前需提交测试报告。' },
      { findingId: 'R003', disposition: 'accept', note: '付款前须提供发票。' },
    ])
    const session = { ...draft, planPath: approved.planPath, planReview: approved.planReview }
    store.save(session)
    const secondHost = new SessionStore(directory)
    secondHost.get(session.id)
    const [first, second] = await candidates(session)
    expect(first).toMatchObject({ findingId: 'R002', title: '验收要求' })
    expect(second).toMatchObject({ findingId: 'R003', title: '付款要求' })
    const base = { sessionId: session.id, approvedPlanHash: session.planReview.approvedPlanHash }
    expect(await rpc('decide-review-experience', { ...base, candidateId: first!.id, action: 'case-only' })).toMatchObject({ ok: true })
    expect(await handleWorkbenchRpc(config, secondHost, 'decide-review-experience', {
      ...base, candidateId: second!.id, action: 'dismiss',
    })).toMatchObject({ ok: true })
    expect((await candidates(session)).map(item => item.status)).toEqual(['case-only', 'dismissed'])
  })

  it('allows read-only candidate inspection while another operation holds the guard', async () => {
    const session = record('并发读取', '验收前须提交测试报告。')
    const [candidate] = await candidates(session)
    const lock = path.join(directory, '.review-context', 'experience.lock')
    writeFileSync(lock, '')
    try {
      expect(await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash }))
        .toMatchObject({ ok: true, value: { candidates: [{ id: candidate!.id }] } })
      expect(await rpc('decide-review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash,
        candidateId: candidate!.id, action: 'dismiss' })).toMatchObject({ ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_LOCKED' } })
    } finally {
      rmSync(lock)
    }
  })

  it('keeps an active delivery and rendering draft byte-identical during reads and an eligible decision', async () => {
    const session = record('正在交付', '验收前须提交测试报告。')
    const active = { ...session, state: 'applying' as const,
      automation: { dshSessionId: 'active-session', status: 'running-delivery' as const, updatedAt: session.updatedAt },
      outputs: { reviewedDocx: '/synthetic/delivery.docx', reportDocx: '/synthetic/report.docx' },
      draft: { id: 'active-draft', sourcePlanHash: session.planReview!.sourcePlanHash, status: 'rendering' as const } }
    store.save(active)
    const file = store.sessionFile(session.id)
    const before = readFileSync(file)
    const base = { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash }
    const [candidate] = await candidates(active)
    expect(readFileSync(file)).toEqual(before)
    expect(await rpc('review-experience', { ...base, approvedPlanHash: 'stale' })).toMatchObject({ ok: false })
    expect(readFileSync(file)).toEqual(before)
    expect(await rpc('decide-review-experience', { ...base, candidateId: candidate!.id, action: 'case-only' })).toMatchObject({ ok: true })
    expect(readFileSync(file)).toEqual(before)
    expect(store.readSnapshot(session.id)).toMatchObject({
      state: 'applying', updatedAt: active.updatedAt, outputs: active.outputs,
      automation: { status: 'running-delivery' }, draft: { status: 'rendering' },
    })
  })

  it('does not alter an active record when saving a rule through the previous manual route', async () => {
    const session = record('旧入口运行中', '验收前须提交测试报告。')
    store.save({ ...session, state: 'applying', outputs: { reviewedDocx: '/synthetic/doc.docx' },
      automation: { dshSessionId: 'active', status: 'running-delivery', updatedAt: session.updatedAt } })
    const file = store.sessionFile(session.id)
    const before = readFileSync(file)
    expect(await rpc('save-reviewed-rule', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash,
      findingId: 'R001', decidedAt: session.planReview!.decisions.R001!.decidedAt, title: '验收',
      preferred: '测试报告', fallback: '', escalation: '', confirmed: true })).toMatchObject({ ok: true })
    expect(readFileSync(file)).toEqual(before)
    expect(store.readSnapshot(session.id)).toMatchObject({ state: 'applying', outputs: { reviewedDocx: '/synthetic/doc.docx' },
      automation: { status: 'running-delivery' } })
  })

  it('classifies case-specific facts as not reusable (CC-DSH-013-E)', async () => {
    const session = record('日期事实', '本单定于十二月二十日上线。')
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.candidates).toEqual([])
    expect(result.value.skipped).toHaveLength(1)
    expect(result.value.skipped[0]).toMatchObject({ findingId: 'R001', reason: 'case-fact', explanation: expect.stringContaining('单案事实') })
  })

  it('classifies temporary concessions as not reusable', async () => {
    const session = record('临时让步', '为赶上本周上线，先付全款也可以。')
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.candidates).toEqual([])
    expect(result.value.skipped).toMatchObject([{ reason: 'temporary-concession', explanation: expect.stringContaining('临时让步') }])
  })

  it('classifies pending verification as not reusable', async () => {
    const session = record('待核实', '等明天问业务是否要联署。')
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.candidates).toEqual([])
    expect(result.value.skipped).toMatchObject([{ reason: 'pending-verification', explanation: expect.stringContaining('未确认') }])
  })

  it('classifies vague management notes as not reusable', async () => {
    const session = record('空泛意见', '加强合同履行过程管理。')
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.candidates).toEqual([])
    expect(result.value.skipped).toMatchObject([{ reason: 'vague', explanation: expect.stringContaining('具体处理要求') }])
  })

  it('keeps a case date mixed with a reusable requirement in the case for separation', async () => {
    const session = record('带日期的规则', '本单定于十二月二十日上线，须在上线前完成联署验收。')
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.candidates).toEqual([])
    expect(result.value.skipped).toMatchObject([{ findingId: 'R001', reason: 'case-fact' }])
  })

  it.each([
    { note: '这份合同约定下月二十日上线。', reason: 'case-fact' },
    { note: '为了不耽误交付进度，可以先放宽付款条件。', reason: 'temporary-concession' },
    { note: '需要先向业务确认是否需要签署联署协议。', reason: 'pending-verification' },
    { note: '这份合同约定下月二十日交付。', reason: 'case-fact' },
    { note: '可以先放宽验收标准。', reason: 'temporary-concession' },
  ])('classifies paraphrase "$note" as $reason', async ({ note, reason }) => {
    const session = record(note, note)
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.candidates).toEqual([])
    expect(result.value.skipped).toMatchObject([{ reason }])
  })

  it('skipped entries carry the finding title from the approved plan', async () => {
    const session = record('标题核查', '本单定于十二月二十日上线。')
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    expect(result.value.skipped[0]?.title).toBe('验收标准')
  })

  it.each([
    ['是否应提交报告？', 'pending-verification'],
    ['本次需向业务确认是否可以先付款。', 'pending-verification'],
    ['向业务确认能否先付款。', 'pending-verification'],
    ['必须提交报告。', 'vague'],
    ['本次验收前须提交测试报告。', 'case-only'],
    ['这次验收前须提交测试报告。', 'case-only'],
    ['每次验收前须提交测试报告。', 'reusable'],
    ['可以提交测试报告。', 'vague'],
    ['不应不提交测试报告。', 'vague'],
    ['供应商不能不提供验收资料。', 'vague'],
    ['该合同约定十二月二十日上线，以后须在上线前完成联署验收。', 'case-fact'],
    ['本单金额为五万元，付款前须提供发票。', 'case-fact'],
    ['验收前须提供测试报告。', 'reusable'],
    ['验收时，供应商必须完成测试并提交报告。', 'reusable'],
  ])('classifies edge expression %s as %s', (note, code) => {
    expect(classifyReusability(note).code).toBe(code)
  })

  it('returns each comparison rule version once across multiple findings', async () => {
    const session = record('多条去重', '验收前须提交测试报告。', '甲方', '付款前须提供发票。')
    const client = session.reviewContext!.client!
    const existing = saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
      title: '交付证明', preferred: '交付前提供报告。', fallback: '', escalation: '', source: '已确认' },
      bindClient: { clientId: client.id, partyRole: '甲方' } })
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    const value = result.value as ReviewExperienceResult
    expect(value.candidates).toHaveLength(2)
    expect(value.candidates.every(candidate => candidate.matches === true)).toBe(true)
    expect(value.rules).toHaveLength(1)
    expect(value.rules?.[0]).toMatchObject({ id: existing.id, revision: existing.revision, preferred: existing.preferred })
  })

  it('bounds comparison output as the rule library grows instead of copying it per finding', async () => {
    const session = record('规则规模', '验收前须提交测试报告。', '甲方', '付款前须提供发票。')
    const client = session.reviewContext!.client!
    const longText = '验收前须核对测试记录。'.repeat(240)
    for (let index = 0; index < 16; index++) {
      saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
        title: `规则 ${index}`, preferred: longText, fallback: '', escalation: '', source: '规模测试' },
        bindClient: { clientId: client.id, partyRole: '甲方' } })
    }
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    const value = result.value as ReviewExperienceResult
    const rulesJson = JSON.stringify(value.rules)
    expect(value.rules).toHaveLength(16)
    expect(value.candidates.every(candidate => candidate.matches === true)).toBe(true)
    expect(JSON.stringify(value).length).toBeLessThan(rulesJson.length + 4000)
  })

  it('rejects a comparison that became stale before the rule write', async () => {
    const session = record('比较换版', '验收前须提交测试报告。')
    const client = session.reviewContext!.client!
    const input = { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash,
      candidateId: '', action: 'save', title: '交付证明', preferred: '上线前须提交测试报告。',
      fallback: '', escalation: '', confirmed: true }
    const [before] = await candidates(session)
    const existing = saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
      title: '原交付证明', preferred: '交付前提供报告。', fallback: '', escalation: '', source: '已确认' },
      bindClient: { clientId: client.id, partyRole: '甲方' } })
    expect(await rpc('decide-review-experience', { ...input, candidateId: before!.id })).toMatchObject({
      ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_COMPARE_REQUIRED' },
    })
    saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
      title: '原交付证明', preferred: '验收前须提供报告。', fallback: '', escalation: '', source: '已确认' },
    previous: { id: existing.id, revision: existing.revision } })
    expect(await rpc('decide-review-experience', { ...input, candidateId: before!.id,
      reviewedMatches: [{ id: existing.id, revision: existing.revision }] })).toMatchObject({
      ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_COMPARE_REQUIRED' },
    })
    expect(listReviewRules(directory)).toHaveLength(1)
  })

  it('clears earlier confirmations when an existing rule changes revision', async () => {
    const session = record('换版核对', '验收前须提交测试报告。')
    const client = session.reviewContext!.client!
    const existing = saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
      title: '交付证明', preferred: '交付前提供报告。', fallback: '', escalation: '', source: '已确认' },
    bindClient: { clientId: client.id, partyRole: '甲方' } })
    const [candidate] = await candidates(session)
    const base = { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash, candidateId: candidate!.id,
      action: 'save', title: '上线验收', preferred: '上线前须提交测试报告。', fallback: '', escalation: '', confirmed: true }
    const before = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!before.ok) throw new Error(before.error.message)
    expect((before.value as ReviewExperienceResult).rules).toMatchObject([{ id: existing.id, revision: 1 }])
    saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
      title: '交付证明', preferred: '验收前提供测试报告。', fallback: '', escalation: '', source: '已确认' },
    previous: { id: existing.id, revision: existing.revision } })
    expect(await rpc('decide-review-experience', { ...base,
      reviewedMatches: [{ id: existing.id, revision: existing.revision }] })).toMatchObject({
      ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_COMPARE_REQUIRED' },
    })
    expect(await rpc('decide-review-experience', { ...base,
      reviewedMatches: [{ id: existing.id, revision: existing.revision + 1 }] })).toMatchObject({ ok: true })
    expect(listReviewRules(directory)).toHaveLength(2)
  })

  it('keeps case-only and ignored decisions distinct after a rule is saved', async () => {
    const caseSession = record('仅本案保留', '验收前须提交测试报告。')
    const ignoredSession = record('忽略保留', '付款前须提供发票。')
    const [caseCandidate] = await candidates(caseSession)
    const [ignoredCandidate] = await candidates(ignoredSession)
    expect(await rpc('decide-review-experience', { sessionId: caseSession.id,
      approvedPlanHash: caseSession.planReview!.approvedPlanHash, candidateId: caseCandidate!.id, action: 'case-only' }))
      .toMatchObject({ ok: true })
    expect(await rpc('decide-review-experience', { sessionId: ignoredSession.id,
      approvedPlanHash: ignoredSession.planReview!.approvedPlanHash, candidateId: ignoredCandidate!.id, action: 'dismiss' }))
      .toMatchObject({ ok: true })
    const savedSession = record('已保存不可忽略', '交付前须提供报告。')
    const [savedCandidate] = await candidates(savedSession)
    expect(await rpc('decide-review-experience', { sessionId: savedSession.id,
      approvedPlanHash: savedSession.planReview!.approvedPlanHash, candidateId: savedCandidate!.id,
      action: 'save', title: '交付证明', preferred: '交付前须提供报告。', fallback: '', escalation: '', confirmed: true }))
      .toMatchObject({ ok: true })
    expect(await rpc('decide-review-experience', { sessionId: savedSession.id,
      approvedPlanHash: savedSession.planReview!.approvedPlanHash, candidateId: savedCandidate!.id, action: 'dismiss' }))
      .toMatchObject({ ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_SAVED' } })
    expect((await candidates(caseSession))[0]?.status).toBe('case-only')
    expect((await candidates(ignoredSession))[0]?.status).toBe('dismissed')
    expect((await candidates(savedSession))[0]?.status).toBe('saved')
  })

  it('blocks an unfiltered legacy save but accepts an independently written rule', async () => {
    const session = record('手工入口 RPC', '本单定于十二月二十日上线。')
    const input = { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash,
      findingId: 'R001', decidedAt: session.planReview!.decisions.R001!.decidedAt,
      title: '上线验收', fallback: '', escalation: '', confirmed: true }
    for (const field of ['title', 'preferred', 'fallback', 'escalation']) {
      expect(await rpc('save-reviewed-rule', { ...input, preferred: '生产系统上线前须完成联署验收。',
        [field]: field === 'title' ? '本单定于十二月二十日上线' : '本单定于十二月二十日上线。' })).toMatchObject({
        ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_NOT_REUSABLE' },
      })
    }
    expect(listReviewRules(directory)).toHaveLength(0)
    expect(await rpc('save-reviewed-rule', { ...input, preferred: '生产系统上线前须完成联署验收。' })).toMatchObject({ ok: true })
    expect(listReviewRules(directory)).toHaveLength(1)
  })

  it('requires comparison of all active same-scope rules, including different titles and opposing requirements', async () => {
    const session = record('同义冲突', '验收前须提交测试报告。')
    const client = session.reviewContext!.client!
    const makeRule = (title: string, preferred: string, role: '甲方' | '乙方' = '甲方') =>
      saveReviewRule(directory, { rule: { scope: 'client', scopeName: client.name, contractType: 'sale', active: true,
        title, preferred, fallback: '', escalation: '', source: '已确认' },
        bindClient: { clientId: client.id, partyRole: role } })
    const duplicate = makeRule('交付测试证明', '验收之前需提供测试报告。')
    const opposing = makeRule('付款节点例外', '验收前不需要测试报告。')
    const otherSide = makeRule('另一立场', '不适用甲方口径。', '乙方')
    const [candidate] = await candidates(session)
    const result = await rpc('review-experience', { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash })
    if (!result.ok) throw new Error(result.error.message)
    const comparisonRules = (result.value as ReviewExperienceResult).rules!
    expect(comparisonRules.map(rule => rule.id)).toEqual(expect.arrayContaining([duplicate.id, opposing.id]))
    expect(comparisonRules.map(rule => rule.id)).not.toContain(otherSide.id)
    const input = { sessionId: session.id, approvedPlanHash: session.planReview!.approvedPlanHash, candidateId: candidate!.id,
      action: 'save', title: '上线验收要求', preferred: '上线前须提交测试报告。', fallback: '', escalation: '', confirmed: true }
    expect(await rpc('decide-review-experience', input)).toMatchObject({ ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_COMPARE_REQUIRED' } })
    expect(await rpc('decide-review-experience', { ...input, reviewedMatches: [{ id: duplicate.id, revision: duplicate.revision }] }))
      .toMatchObject({ ok: false, error: { code: 'REVIEW_CONTEXT_EXPERIENCE_COMPARE_REQUIRED' } })
    expect(listReviewRules(directory)).toHaveLength(3)
    const review = [duplicate, opposing].map(({ id, revision }) => ({ id, revision }))
    expect(await rpc('decide-review-experience', { ...input, reviewedMatches: review })).toMatchObject({ ok: true })
    const currentRules = listReviewRules(directory)
    expect(currentRules).toHaveLength(4)
    expect(currentRules.find(rule => rule.id === duplicate.id)).toEqual(duplicate)
    expect(currentRules.find(rule => rule.id === opposing.id)).toEqual(opposing)
  })

  it('retains previously saved or dismissed decisions when note classification changes', async () => {
    const savedSession = record('历史保存', '验收前须提交测试报告。')
    const [candidate] = await candidates(savedSession)
    const base = { sessionId: savedSession.id, approvedPlanHash: savedSession.planReview!.approvedPlanHash, candidateId: candidate!.id }
    expect(await rpc('decide-review-experience', { ...base, action: 'save', title: candidate!.title,
      preferred: '上线前须提交报告。', fallback: '', escalation: '', confirmed: true })).toMatchObject({ ok: true })
    const review = savedSession.planReview!
    store.save({ ...savedSession, planReview: { ...review, decisions: {
      ...review.decisions, R001: { ...review.decisions.R001!, note: '本单定于十二月二十日上线。' },
    } } })
    expect((await candidates(store.get(savedSession.id)!))[0]).toMatchObject({ status: 'saved' })

    const dismissedSession = record('历史忽略', '付款前须提供发票。')
    const [dismissed] = await candidates(dismissedSession)
    expect(await rpc('decide-review-experience', { sessionId: dismissedSession.id,
      approvedPlanHash: dismissedSession.planReview!.approvedPlanHash, candidateId: dismissed!.id, action: 'dismiss' })).toMatchObject({ ok: true })
    const dismissedReview = dismissedSession.planReview!
    store.save({ ...dismissedSession, planReview: { ...dismissedReview, decisions: {
      ...dismissedReview.decisions, R001: { ...dismissedReview.decisions.R001!, note: '本单定于十二月二十日上线。' },
    } } })
    expect((await candidates(store.get(dismissedSession.id)!))[0]).toMatchObject({ status: 'dismissed' })

    const caseOnlySession = record('历史仅本案', '验收前须提供验收文件。')
    const [caseOnly] = await candidates(caseOnlySession)
    expect(await rpc('decide-review-experience', { sessionId: caseOnlySession.id,
      approvedPlanHash: caseOnlySession.planReview!.approvedPlanHash, candidateId: caseOnly!.id, action: 'case-only' })).toMatchObject({ ok: true })
    const caseReview = caseOnlySession.planReview!
    store.save({ ...caseOnlySession, planReview: { ...caseReview, decisions: {
      ...caseReview.decisions, R001: { ...caseReview.decisions.R001!, note: '本单定于十二月二十日上线。' },
    } } })
    expect((await candidates(store.get(caseOnlySession.id)!))[0]).toMatchObject({ status: 'case-only' })
  })

  it('distinguishes an unfiltered note copied to a legacy rule from an independently written requirement', () => {
    const session = record('手工入口', '本单定于十二月二十日上线。')
    expect(reviewExperienceBlocked(session, directory, 'R001', '本单定于十二月二十日上线。')).toBe(true)
    expect(reviewExperienceBlocked(session, directory, 'R001', '本单定于十二月二十日上线，后续须提供报告。')).toBe(true)
    expect(reviewExperienceBlocked(session, directory, 'R001', '上线前须提交测试报告。')).toBe(false)
  })

  it('renders source, decision guidance, scope and comparison before saving', () => {
    const candidate = { id: 'candidate', findingId: 'R001', title: '验收条件',
      preferred: '验收前须提交报告。', decisionNote: '验收前须提交报告。', status: 'pending' as const,
      matches: true }
    const rules = [{ id: 'rule', revision: 1, title: '交付证明', preferred: '交付前提供报告。',
      fallback: '可接受卖方测试摘要', escalation: '缺失时升级采购负责人' }]
    const card = renderToStaticMarkup(React.createElement(ExperienceCard, { candidate, styles: {
      card: {}, muted: {}, input: {}, secondaryBtn: {}, btn: {},
    }, rules, rulesReviewed: false, busy: false, onDecide: () => {} }))
    const comparison = renderToStaticMarkup(React.createElement(ExperienceRuleComparison,
      { rules, reviewed: [], onReview: () => {}, styles: { card: {}, muted: {}, input: {}, secondaryBtn: {}, btn: {} } }))
    const html = comparison + card
    expect(html).toContain('R001')
    expect(html).toContain('验收条件')
    expect(html).toContain('contract type')
    expect(html).toContain('Exceptions and escalation')
    expect(html).toContain('交付证明')
    expect(html).toContain('可接受卖方测试摘要')
    expect(html).toContain('缺失时升级采购负责人')
    expect(html).toContain('compared')
    expect(html).toContain('disabled=""')
  })

  it('does not offer comparison confirmation when full rule versions are unavailable', () => {
    const candidate = { id: 'candidate', findingId: 'R001', title: '验收条件',
      preferred: '验收前须提交报告。', decisionNote: '验收前须提交报告。', status: 'pending' as const,
      matches: true }
    const html = renderToStaticMarkup(React.createElement(ExperienceCard, { candidate, styles: {
      card: {}, muted: {}, input: {}, secondaryBtn: {}, btn: {},
    }, rules: [], busy: false, onDecide: () => {} }))
    expect(html).toContain('full rule versions could not be loaded')
    expect(html).toContain('disabled=""')
  })

  it('matches the Desktop driver selectors for comparison, decisions and disabled save', () => {
    const candidate = { id: 'candidate', findingId: 'R001', title: '上线验收', preferred: '上线前须提交报告。',
      decisionNote: '原案备注与适用条件', rationale: '含处理要求和适用情境', status: 'pending' as const, matches: true }
    const rules = [
      { id: '11111111-1111-4111-8111-111111111111', revision: 1, title: '交付证明',
        preferred: '交付前提供报告。', fallback: '可接受卖方测试摘要', escalation: '缺失时升级采购负责人' },
      { id: '22222222-2222-4222-8222-222222222222', revision: 2, title: '验收标准',
        preferred: '上线前完成联署验收。', fallback: '书面确认可替代', escalation: '升级信息安全负责人' },
    ]
    const comparison = renderToStaticMarkup(React.createElement(ExperienceRuleComparison,
      { rules, reviewed: [], onReview: () => {}, styles: { card: { className: 'ccp-existing-rules' }, muted: {}, input: {}, secondaryBtn: {}, btn: {} } }))
    const card = renderToStaticMarkup(React.createElement(ExperienceCard, { candidate, rules, rulesReviewed: false,
      busy: false, styles: { card: {}, muted: {}, input: {}, secondaryBtn: {}, btn: {} }, onDecide: () => {} }))
    const html = comparison + card
    for (const needle of ['交付证明', '可接受卖方测试摘要', '缺失时升级采购负责人',
      '验收标准', '上线前完成联署验收。', '原案备注与适用条件', '含处理要求和适用情境',
      'I compared these rules and confirmed a new rule is needed.', 'Confirm and add client rule',
      'Keep in this matter', 'Dismiss suggestion', 'disabled=""']) {
      expect(html).toContain(needle)
    }
  })
})
