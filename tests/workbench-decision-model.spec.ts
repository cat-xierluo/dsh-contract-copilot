/** Workbench decision projection tests without browser timing or DOM state. */

import { describe, expect, it } from 'vitest'
import type { SessionDetail } from '../src/workbench-protocol.ts'
import {
  automationNoticeSettled,
  decisionChangeCounts,
  decisionPlanKey,
  decisionRequests,
  findingId,
  findingText,
  findingTitle,
  guideStage,
  hasUnsavedDecisions,
  nextReviewFindingId,
  phaseIndex,
  previousReviewFindingId,
  reviewQueueRows,
  visibleReviewRows,
} from '../src/client/decision-model.ts'

function session(state: SessionDetail['session']['state'], approved = false): SessionDetail['session'] {
  return {
    id: 'case-1',
    contractPath: '/tmp/contract.docx',
    state,
    updatedAt: '2026-09-04T00:00:00.000Z',
    outputs: {},
    historyTail: [],
    ...(state === 'plan_ready' ? {
      planReview: {
        sourcePlanHash: 'source',
        sourceFindings: [],
        status: approved ? 'approved' : 'awaiting-decisions',
        decisions: {},
        history: [],
      },
    } : {}),
  }
}

describe('workbench decision model', () => {
  it('moves the review queue to the next undecided item without skipping the wrap edge', () => {
    const findings = [
      { id: 'R001', title: '验收' },
      { id: 'R002', title: '付款' },
      { id: 'R003', title: '争议' },
    ]
    expect(nextReviewFindingId(findings, {}, 'R001')).toBe('R002')
    expect(nextReviewFindingId(findings, { R002: { disposition: 'accept' } }, 'R001')).toBe('R003')
    expect(nextReviewFindingId(findings, { R002: { disposition: 'accept' }, R003: { disposition: 'accept' } }, 'R001')).toBeUndefined()
    expect(nextReviewFindingId(findings, {}, undefined)).toBe('R001')
    expect(nextReviewFindingId([], {}, undefined)).toBeUndefined()
    expect(previousReviewFindingId(findings, 'R001')).toBe('R003')
    expect(previousReviewFindingId(findings, undefined)).toBe('R003')
  })

  it('separates the active review from pending list membership', () => {
    const rows = reviewQueueRows(
      [{ id: 'R001', title: '验收' }, { id: 'R002', title: '付款' }],
      { R001: { disposition: 'accept' } },
    )
    expect(rows.map(row => [row.id, row.decided])).toEqual([['R001', true], ['R002', false]])
    expect(visibleReviewRows(rows, 'pending').map(row => row.id)).toEqual(['R002'])
    expect(visibleReviewRows(rows, 'all').map(row => row.id)).toEqual(['R001', 'R002'])
    expect(visibleReviewRows(rows.slice(0, 1), 'pending')).toEqual([])
  })

  it('reports only decisions that differ from the persisted plan as unsaved', () => {
    expect(hasUnsavedDecisions({}, {})).toBe(false)
    expect(hasUnsavedDecisions({ R001: { disposition: 'accept' } }, {})).toBe(true)
    expect(hasUnsavedDecisions({ R001: { disposition: 'accept', severity: 'P1', note: '内部' } },
      { R001: { disposition: 'accept', severity: 'P1', note: '内部' } })).toBe(false)
    expect(hasUnsavedDecisions({ R001: { disposition: 'comment-only', severity: 'P1', note: '内部' } },
      { R001: { disposition: 'accept', severity: 'P1', note: '内部' } })).toBe(true)
  })

  it('shows the report title for findings accepted with separate title and description fields', () => {
    expect(findingTitle({ title: '软件验收缺少书面确认', description: '合同仅约定五日自动验收。' })).toBe('软件验收缺少书面确认')
    expect(findingTitle({ title: ' 报告标题 ', risk: '风险概述' })).toBe('报告标题')
    expect(findingTitle({ title: '  ', risk: '旧版风险标题' })).toBe('旧版风险标题')
  })

  it('keeps lawyer approval as its own phase before delivery', () => {
    expect(phaseIndex(session('created'))).toBe(0)
    expect(phaseIndex(session('intake_done'))).toBe(1)
    expect(phaseIndex(session('plan_ready'))).toBe(2)
    expect(phaseIndex(session('plan_ready', true))).toBe(3)
    expect(phaseIndex(session('delivered'))).toBe(5)
    expect(phaseIndex({ ...session('failed'), planReview: { ...session('plan_ready', true).planReview!, status: 'approved' } })).toBe(3)
    expect(phaseIndex({ ...session('failed', true), planReview: { ...session('plan_ready').planReview!, status: 'awaiting-decisions' } })).toBe(1)
  })

  it('names the stage a workbench-first review is in from persisted facts only', () => {
    const preflight = { sourceHash: 'sha', excerpt: '', settings: {} }
    const base = { ...session('created'), preflight }
    expect(guideStage(session('created'))).toBeUndefined()
    expect(guideStage(base)).toBe('setup')
    expect(guideStage({ ...base, state: 'intake_done', automation: { dshSessionId: 'a', status: 'running-analysis', updatedAt: '' } })).toBe('analyzing')
    expect(guideStage({ ...base, state: 'intake_done', automation: { dshSessionId: 'a', status: 'failed', updatedAt: '' } })).toBe('analysis-failed')
    expect(guideStage({ ...base, state: 'intake_done', automation: { dshSessionId: 'a', status: 'idle', updatedAt: '' } })).toBe('analysis-ready')
    expect(guideStage({ ...base, state: 'intake_done' })).toBe('analysis-ready')
    const ready = { ...session('plan_ready'), preflight }
    expect(guideStage({ ...ready, draft: { id: 'd', sourcePlanHash: 'source', status: 'rendering' } })).toBe('drafting')
    expect(guideStage({ ...ready, draft: { id: 'd', sourcePlanHash: 'source', status: 'ready' } })).toBe('review')
    expect(guideStage({ ...ready, draft: { id: 'd', sourcePlanHash: 'source', status: 'partial' } })).toBe('review')
    expect(guideStage({ ...ready, draft: { id: 'd', sourcePlanHash: 'source', status: 'failed' } })).toBe('draft-failed')
    expect(guideStage({ ...ready, automation: { dshSessionId: 'a', status: 'failed', updatedAt: '' } })).toBe('draft-failed')
    const approved = { ...session('plan_ready', true), preflight }
    expect(guideStage({ ...approved, automation: { dshSessionId: 'a', status: 'running-delivery', updatedAt: '' } })).toBe('delivering')
    expect(guideStage({ ...approved, automation: { dshSessionId: 'a', status: 'failed', updatedAt: '' } })).toBe('delivery-failed')
    expect(guideStage({ ...approved, automation: { dshSessionId: 'a', status: 'waiting-decisions', updatedAt: '' } })).toBe('delivery-ready')
    expect(guideStage({ ...approved, state: 'delivered' })).toBe('delivered')
  })

  it('projects stopped, stale and restarted work onto actionable phases', () => {
    const preflight = { sourceHash: 'sha', excerpt: '', settings: {} }
    const ready = { ...session('plan_ready'), preflight }
    const draft = { id: 'd', sourcePlanHash: 'source', status: 'ready' as const }
    const running = { dshSessionId: 'a', status: 'running-analysis' as const, updatedAt: '' }
    expect(guideStage({ ...ready, draft, automation: running })).toBe('analyzing')
    expect(phaseIndex({ ...ready, draft, automation: running })).toBe(1)
    expect(guideStage({ ...ready, draft: { ...draft, sourcePlanHash: 'old' } })).toBe('draft-failed')
    expect(guideStage(ready)).toBe('draft-failed')
    expect(phaseIndex(ready)).toBe(1)
    expect(phaseIndex({ ...ready, draft })).toBe(2)
    for (const state of ['failed', 'rejected', 'partial'] as const) {
      const stopped = { ...session(state), preflight, planReview: session('plan_ready', true).planReview }
      expect(guideStage(stopped)).toBe('analysis-failed')
      expect(phaseIndex(stopped)).toBe(1)
      expect(guideStage({ ...stopped, automation: running })).toBe('analyzing')
    }
    const approved = { ...session('plan_ready', true), preflight }
    expect(guideStage(approved)).toBe('delivery-ready')
    expect(phaseIndex(approved)).toBe(3)
  })

  it('keys in-progress decisions by record plan, not by draft re-renders or state churn', () => {
    const ready = session('plan_ready')
    const key = decisionPlanKey(ready)
    expect(decisionPlanKey({ ...ready, state: 'applying', draft: { id: 'other', sourcePlanHash: 'source', status: 'ready' } })).toBe(key)
    expect(decisionPlanKey(session('plan_ready', true))).not.toBe(key)
    expect(decisionPlanKey({ ...ready, preflight: { sourceHash: 'sha', excerpt: '', settings: {} } })).not.toBe(key)
    expect(decisionPlanKey({ ...ready, id: 'case-2' })).not.toBe(key)
    const generated = { at: '2026-12-07T00:00:00Z', kind: 'plan-generated' as const, planHash: 'source' }
    const first = { ...ready, planReview: { ...ready.planReview!, history: [generated] } }
    const second = { ...first, planReview: { ...first.planReview, history: [generated, generated] } }
    expect(decisionPlanKey(second)).not.toBe(decisionPlanKey(first))
    expect(decisionPlanKey({ ...first, draft: { id: 'new', sourcePlanHash: 'source', status: 'partial' } })).toBe(decisionPlanKey(first))
    expect(decisionPlanKey(session('created'))).toBeUndefined()
  })

  it('counts only the decisions that change the generated opinion', () => {
    const findings = [
      { id: 'R001', severity: 'P0' }, { id: 'R002', severity: 'P1' }, { id: 'R003', severity: 'P2' }, { id: 'R004', severity: 'P2' },
    ]
    expect(decisionChangeCounts(findings, {
      R001: { disposition: 'accept', severity: 'P1' },
      R002: { disposition: 'omit' },
      R003: { disposition: 'comment-only' },
      R004: { disposition: 'report-only', severity: 'P2' },
    })).toEqual({ omit: 1, commentOnly: 1, reportOnly: 1, severity: 1 })
    expect(decisionChangeCounts(findings, { R001: { disposition: 'accept' } })).toEqual({ omit: 0, commentOnly: 0, reportOnly: 0, severity: 0 })
  })

  it('does not construct an approval request while a finding is undecided', () => {
    const findings = [{ id: 'R001' }, { id: 'R002' }]
    expect(decisionRequests(findings, { R001: { disposition: 'accept' } })).toBeUndefined()
  })

  it('normalizes all decision fields and keeps the displayed finding order', () => {
    const findings = [{ id: 'R001' }, { id: 'R002' }]
    expect(decisionRequests(findings, {
      R001: { disposition: 'comment-only', severity: 'P1', note: '  内部复核  ' },
      R002: { disposition: 'omit', severity: '', note: '   ' },
    })).toEqual([
      { findingId: 'R001', disposition: 'comment-only', severity: 'P1', note: '内部复核' },
      { findingId: 'R002', disposition: 'omit' },
    ])
  })

  it('permits an explicitly empty plan and provides stable display fallbacks', () => {
    expect(decisionRequests([], {})).toEqual([])
    expect(findingId({}, 8)).toBe('R009')
    expect(findingText({ legal_basis: ['民法典第五百零九条', '第五百七十七条'] }, 'legal_basis'))
      .toBe('民法典第五百零九条；第五百七十七条')
  })

  it('clears transient notices when automation reaches a lawyer or delivery stop', () => {
    expect(automationNoticeSettled('running-analysis')).toBe(false)
    expect(automationNoticeSettled('running-delivery')).toBe(false)
    expect(automationNoticeSettled('failed')).toBe(false)
    expect(automationNoticeSettled('waiting-decisions')).toBe(true)
    expect(automationNoticeSettled('delivered')).toBe(true)
  })
})
