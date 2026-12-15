import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { SessionDetail } from '../src/workbench-protocol.ts'
import type { ContractCopilotClient } from '../src/client/api.ts'
import { ReviewDesk, ReviewPicker } from '../src/client/ReviewDesk.tsx'
import { evidenceExcerpt, FindingSources } from '../src/client/ReviewFindingContext.tsx'
import type { ReviewContextSnapshot } from '../src/review-context-types.ts'
import { S } from '../src/client/Workbench.tsx'
import { reviewQueueRows } from '../src/client/decision-model.ts'

const finding = {
  id: 'R1', action: 'replace', clause: '第 4 条 · 验收', title: '验收标准需要联署',
  severity: 'P0', target_text: '五个工作日后自动验收', replacement_text: '联署测试后书面验收',
  suggestion: '生产环境上线前完成联署测试，再由双方书面验收。',
  description: '现有条款无法证明生产环境已经完成验收。',
  comment: '现有条款无法证明生产环境已经完成验收。',
}
const detail = {
  session: {
    id: 'session-a', state: 'plan_ready',
    planReview: {
      sourcePlanHash: 'plan-a', status: 'awaiting-decisions', decisions: {},
      history: [{ kind: 'plan-generated', at: '2026-12-12T00:00:00Z', planHash: 'plan-a' }],
    },
  },
  findings: [finding],
} as unknown as SessionDetail
const rows = reviewQueueRows(detail.findings, {})
const noop = (): void => undefined
const base = {
  client: {} as ContractCopilotClient, detail, drafts: {}, setDrafts: noop, styles: S,
  onLocate: noop, onFollowupReview: noop, toggleFollowup: noop, followups: new Map(),
  busy: false, extra: React.createElement('div', { 'data-tools-extra': '' }, 'tools'), reminder: null, onApprove: noop,
  toolsOpen: false, onToolsOpen: noop, rows, active: rows[0], pendingOnly: false, filter: noop, pick: noop,
}

describe('review desk information layout', () => {
  it('shows one actionable recommendation and keeps the four decisions outside the detail scroller', () => {
    const html = renderToStaticMarkup(React.createElement(ReviewDesk, base))
    expect(html.match(/生产环境上线前完成联署测试/g)).toHaveLength(1)
    expect(html).toContain('ccp-recommendation')
    expect(html).not.toContain('ccp-amend">建议')
    expect(html).toContain('data-review-finding="R1"')
    expect(html.match(/class="ccp-choice"/g)).toHaveLength(4)
    expect(html).toContain('ccp-actions')
  })

  it('renders a selected comment in the same desk as the current finding and decisions', () => {
    const commentPanel = React.createElement('aside', { 'data-selected-comment': '' }, '批注完整正文')
    const html = renderToStaticMarkup(React.createElement(ReviewDesk, { ...base, commentPanel, selectedCommentId: 'comment-a' }))
    expect(html).toContain('data-selected-comment')
    expect(html).toContain('批注完整正文')
    expect(html).toContain('data-review-finding="R1"')
    expect(html.match(/class="ccp-choice"/g)).toHaveLength(4)
  })

  it('opens secondary tools without confusing them with the current finding', () => {
    const html = renderToStaticMarkup(React.createElement(ReviewDesk, { ...base, toolsOpen: true }))
    expect(html).toContain('data-tools-extra')
    expect(html).not.toContain('data-review-finding=')
    expect(html).not.toContain('ccp-detail-body')
  })

  it('keeps long risk titles out of the medium-width picker', () => {
    const html = renderToStaticMarkup(React.createElement(ReviewPicker, base))
    expect(html).toContain('第 4 条 · 验收')
    expect(html).not.toContain('验收标准需要联署')
  })

  it('previews long evidence without losing the source text in the disclosure', () => {
    const text = '甲方负责验收。'.repeat(80)
    const preview = evidenceExcerpt(text)
    expect(preview).toHaveLength(181)
    expect(preview.endsWith('…')).toBe(true)
    expect(evidenceExcerpt('  甲方\n  验收  ')).toBe('甲方 验收')
  })

  it('does not repeat a source verbatim when it is already the reason or recommendation', () => {
    const text = '生产环境验收前必须完成联署测试。'
    const context = {
      contractType: 'sale', industry: '',
      materials: [{ id: 'M1', kind: 'email', status: 'confirmed', origin: 'paste', source: '业务确认邮件', text }],
      rules: [],
    } as ReviewContextSnapshot
    const sources = { materialIds: ['M1'], rules: [] }
    const repeated = renderToStaticMarkup(React.createElement(FindingSources, {
      context, sources, styles: S, open: true, duplicateTexts: [text],
    }))
    const distinct = renderToStaticMarkup(React.createElement(FindingSources, {
      context, sources, styles: S, open: true, duplicateTexts: ['另一种审查判断'],
    }))
    expect(repeated).not.toContain('ccp-evidence-preview')
    expect(repeated).toContain(text)
    expect(distinct).toContain('ccp-evidence-preview')
  })

  it('distinguishes no linked evidence from multiple useful sources', () => {
    const context = {
      contractType: 'sale', industry: '',
      materials: [
        { id: 'M1', kind: 'email', status: 'confirmed', origin: 'paste', source: '业务邮件', text: '上线前完成联署测试。' },
        { id: 'M2', kind: 'chat', status: 'unverified', origin: 'paste', source: '项目群聊', text: '交付清单仍待核实。' },
      ],
      rules: [],
    } as ReviewContextSnapshot
    const empty = renderToStaticMarkup(React.createElement(FindingSources, {
      context, sources: { materialIds: [], rules: [] }, styles: S, open: true,
    }))
    const multiple = renderToStaticMarkup(React.createElement(FindingSources, {
      context, sources: { materialIds: ['M1', 'M2'], rules: [] }, styles: S, open: true,
    }))
    expect(empty).toContain('No materials or rules are cited for this finding.')
    expect(empty).not.toContain('ccp-evidence-preview')
    expect(multiple.match(/ccp-evidence-preview/g)).toHaveLength(2)
    expect(multiple).toContain('M2 ·')
    expect(multiple).toContain('Unverified')
  })
})
