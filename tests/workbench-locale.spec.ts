/** Typed-locale dictionary contract: key parity, complete translations, deterministic fallback. */

import { describe, expect, it, vi } from 'vitest'
import {
  browserLocale,
  COMMENT_MISS_REASON_KEYS,
  createTranslator,
  DEFAULT_LOCALE,
  LOCALES,
  MESSAGES,
  resolveLocale,
  reviewContextCopy,
  t,
  type Locale,
  type MessageKey,
} from '../src/client/locale.ts'
import type { CommentMissReason } from '../src/client/comment-navigation.ts'

function valueOf(locale: Locale, key: MessageKey): string | ((params: never) => string) {
  return (MESSAGES[locale] as Record<string, string | ((params: never) => string)>)[key]
}

describe('workbench locale 字典', () => {
  it('上下文文案两种语言覆盖同一组字段和枚举，未知语言回退中文', () => {
    const zh = reviewContextCopy('zh')
    const en = reviewContextCopy('en-US')
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    for (const key of ['kinds', 'statuses', 'contracts'] as const) {
      expect(Object.keys(en[key]).sort()).toEqual(Object.keys(zh[key]).sort())
      for (const value of Object.values(en[key])) expect(value.trim()).not.toBe('')
    }
    expect(en.checkText).toBe('I checked the recognized text')
    expect(reviewContextCopy('unknown').checkText).toBe(zh.checkText)
  })
  it('两种 locale 的键集合与值类型逐键一致，翻译均非空', () => {
    const zhKeys = Object.keys(MESSAGES.zh).sort()

    expect(Object.keys(MESSAGES.en).sort()).toEqual(zhKeys)
    expect(zhKeys.length).toBeGreaterThan(80)

    for (const key of zhKeys) {
      const zhValue = valueOf('zh', key as MessageKey)
      const enValue = valueOf('en', key as MessageKey)
      expect(typeof enValue, `值类型不一致：${key}`).toBe(typeof zhValue)
      if (typeof zhValue === 'string') {
        expect((zhValue as string).trim().length, `zh 空翻译：${key}`).toBeGreaterThan(0)
        expect((enValue as string).trim().length, `en 空翻译：${key}`).toBeGreaterThan(0)
        expect(zhValue as string, `zh 含首尾空白：${key}`).toBe((zhValue as string).trim())
        expect(enValue as string, `en 含首尾空白：${key}`).toBe((enValue as string).trim())
      } else {
        expect(zhValue.length, `zh 参数个数异常：${key}`).toBe(1)
        expect(enValue.length, `en 参数个数异常：${key}`).toBe(1)
      }
    }
  })

  it('全部参数化文案在两种 locale 下输出完整插值', () => {
    // 表必须与字典中的函数值消息一一对应（railTitleWithState 的 state 参数由调用方先翻译，单独断言）；
    // 参数在编译期由 t() 逐键强制，此处验证运行时输出。
    const cases: Array<{ key: MessageKey; params: Record<string, string | number>; zh: string; en: string }> = [
      { key: 'list.removePrompt', params: { name: '采购审查' }, zh: '删除“采购审查”这条审查记录？', en: 'Delete the review record “采购审查”?' },
      { key: 'decision.progress', params: { decided: 2, total: 5 }, zh: '已决定 2/5', en: 'Decided 2/5' },
      { key: 'decision.originalText', params: { text: '甲方应在30日内付款' }, zh: '原文：甲方应在30日内付款', en: 'Original: 甲方应在30日内付款' },
      { key: 'decision.suggestion', params: { text: '改为15日内' }, zh: '建议：改为15日内', en: 'Suggestion: 改为15日内' },
      { key: 'decision.targetLabel', params: { clause: '付款条款 R002' }, zh: '付款条款 R002的决定', en: 'Decision for 付款条款 R002' },
      { key: 'decision.legalBasis', params: { text: '民法典第511条' }, zh: '依据：民法典第511条', en: 'Basis: 民法典第511条' },
      { key: 'decision.dispositionAria', params: { findingId: 'R001' }, zh: 'R001 处理方式', en: 'R001 disposition' },
      { key: 'decision.severityAria', params: { findingId: 'R001' }, zh: 'R001 风险等级', en: 'R001 severity' },
      { key: 'decision.noteAria', params: { findingId: 'R001' }, zh: 'R001 律师备注', en: 'R001 lawyer note' },
      { key: 'decision.filterAll', params: { count: 3 }, zh: '全部 3', en: 'All 3' },
      { key: 'decision.filterPending', params: { count: 2 }, zh: '待决定 2', en: 'Pending 2' },
      { key: 'decision.remaining', params: { count: 2 }, zh: '还有 2 项待决定', en: '2 items left to decide' },
      { key: 'decision.sourceInspecting', params: { findingId: 'R001' }, zh: '正在核对原文 · R001', en: 'Checking the original · R001' },
      { key: 'decision.severityLabel', params: { severity: 'P1' }, zh: '等级 P1', en: 'Severity P1' },
      { key: 'decision.noteLabel', params: { note: '内部备注' }, zh: '备注：内部备注', en: 'Note: 内部备注' },
      { key: 'status.stats', params: { applied: 3, failed: 1, reportOnly: 2 }, zh: '成功 3 · 失败 1 · 仅意见书 2', en: 'Applied 3 · Failed 1 · Report-only 2' },
      { key: 'intake.requiredTitle', params: { count: 2 }, zh: '需要你确认（2）', en: 'Needs your confirmation (2)' },
      { key: 'comments.open', params: { count: 7 }, zh: '批注（7）', en: 'Comments (7)' },
      { key: 'comments.others', params: { count: 2 }, zh: '其他批注（2）', en: 'Other comments (2)' },
      { key: 'comments.sameParagraph', params: { count: 1 }, zh: '本段其他批注（1）', en: 'Other comments in this paragraph (1)' },
      { key: 'comments.paragraph', params: { index: 4 }, zh: '第 4 段批注', en: 'Paragraph 4 comments' },
      { key: 'comments.title', params: { count: 7 }, zh: '💬 批注（7）', en: '💬 Comments (7)' },
      { key: 'notice.analysisStartFailed', params: { message: '会话超时' }, zh: '启动失败：会话超时', en: 'Failed to start: 会话超时' },
      { key: 'notice.planLocked', params: { approved: 4, omitted: 1 }, zh: '已确认 4 项、排除 1 项，正在生成正式双件。', en: '4 confirmed, 1 omitted. Generating the final documents.' },
      { key: 'decision.omitSummary', params: { omit: 1, commentOnly: 2, reportOnly: 0, severity: 1 }, zh: '正式意见书将按以上决定整理：排除 1 项，仅批注 2 项，仅意见书 0 项，调整等级 1 项。签署结论留待审查人确认。', en: 'The final opinion will follow these decisions: 1 omitted, 2 comment only, 0 report only, 1 re-graded. The reviewer will confirm the signing conclusion.' },
      { key: 'decision.setAllConfirm', params: { count: 3 }, zh: '将把 3 项已修改的处理方式、等级或备注恢复为「按建议处理」。', en: 'Reset 3 items with edited disposition, severity, or notes to "apply as suggested"?' },
      { key: 'guide.step', params: { step: 2, name: '候审双稿' }, zh: '第 2 步 · 候审双稿', en: 'Step 2 · 候审双稿' },
      { key: 'pages.of', params: { page: 3, total: 5 }, zh: '第 3 / 5 页', en: 'Page 3 of 5' },
      { key: 'engine.findCount', params: { current: 2, total: 5 }, zh: '第 2 处，共 5 段', en: 'Match 2 of 5 paragraphs' },
      { key: 'engine.commentMark', params: { index: 3 }, zh: '批注 3', en: 'Comment 3' },
      { key: 'decision.omissions', params: { count: 2 }, zh: '将排除 2 项风险', en: '2 risks will be omitted' },
      { key: 'setup.missing', params: { fields: '审查立场、署名审查人' }, zh: '还需填写：审查立场、署名审查人', en: 'Still needed: 审查立场、署名审查人' },
      { key: 'list.count', params: { count: 4 }, zh: '共 4 条', en: '4 records' },
      { key: 'list.recordKey', params: { id: 'a1b2c3d4' }, zh: '记录 a1b2c3d4', en: 'Record a1b2c3d4' },
      { key: 'list.noMatch', params: { query: '采购' }, zh: '没有匹配“采购”的记录。', en: 'No records match “采购”.' },
      { key: 'notice.approveFailed', params: { message: '计划已失效' }, zh: '批准或派发失败：计划已失效', en: 'Approval or dispatch failed: 计划已失效' },
      { key: 'notice.stopFailed', params: { message: 'Agent 未在运行' }, zh: '停止失败：Agent 未在运行', en: 'Failed to stop: Agent 未在运行' },
      { key: 'notice.retryFailed', params: { message: '磁盘已满' }, zh: '重试失败：磁盘已满', en: 'Retry failed: 磁盘已满' },
      { key: 'notice.createFailed', params: { message: '路径不存在' }, zh: '创建失败：路径不存在', en: 'Creation failed: 路径不存在' },
      { key: 'notice.recheckFailed', params: { message: '会话已结束' }, zh: '提交失败：会话已结束', en: 'Submit failed: 会话已结束' },
      { key: 'notice.connectionFailed', params: { message: 'ECONNREFUSED' }, zh: '工作台连接失败：ECONNREFUSED', en: 'Workbench connection failed: ECONNREFUSED' },
      { key: 'notice.detailFailed', params: { message: 'HTTP 404' }, zh: '读取审查详情失败：HTTP 404', en: 'Failed to load review details: HTTP 404' },
    ]

    for (const entry of cases) {
      // 表为运行时数据，key 泛型下的参数类型由模块自身 typecheck 保证，此处统一收窄。
      expect(t('zh', entry.key, entry.params as never), `zh 插值错误：${entry.key}`).toBe(entry.zh)
      expect(t('en', entry.key, entry.params as never), `en 插值错误：${entry.key}`).toBe(entry.en)
    }

    const functionKeys = Object.keys(MESSAGES.zh)
      .filter(key => typeof valueOf('zh', key as MessageKey) === 'function')
      .sort()
    expect(functionKeys)
      .toEqual(['workbench.railTitleWithState', ...cases.map(entry => entry.key as string)].sort())
  })

  it('状态、自动化与处理方式标签覆盖全部枚举值', () => {
    const states = ['created', 'intake_done', 'plan_ready', 'applying', 'applied', 'partial', 'rejected', 'failed', 'delivered']
    const automations = ['idle', 'running-analysis', 'waiting-decisions', 'running-delivery', 'failed', 'delivered']
    const dispositions = ['accept', 'comment-only', 'report-only', 'omit']
    const keys = Object.keys(MESSAGES.zh)

    expect(keys.filter(key => key.startsWith('state.')).sort())
      .toEqual(states.map(state => `state.${state}`).sort())
    expect(keys.filter(key => key.startsWith('automation.')).sort())
      .toEqual(automations.map(status => `automation.${status}`).sort())
    expect(keys.filter(key => key.startsWith('disposition.')).sort())
      .toEqual(dispositions.map(disposition => `disposition.${disposition}`).sort())
  })

  it('阶段与工具标签与工作台现有清单一致', () => {
    expect(['phase.intake', 'phase.analysis', 'phase.decisions', 'phase.delivery', 'phase.done']
      .every(key => key in MESSAGES.zh)).toBe(true)
    expect(['contract_copilot_intake', 'contract_copilot_analyze', 'contract_copilot_apply',
      'contract_copilot_finalize', 'contract_copilot_resume', 'contract_copilot_recheck']
      .every(tool => `tool.${tool}` in MESSAGES.zh)).toBe(true)
  })

  it('t 对固定文案按 locale 取值', () => {
    expect(t('zh', 'workbench.title')).toBe('📋 Contract Copilot · 审查工作台')
    expect(t('en', 'workbench.title')).toBe('📋 Contract Copilot · Review Workbench')
    expect(t('zh', 'decision.approvedBadge')).toBe('✓ 决定已确认并锁定')
    expect(t('en', 'decision.dispositionPlaceholder')).toBe('Choose')
    expect(t('zh', 'doc.commentMarker')).toBe('查看这条批注')
    expect(t('en', 'doc.commentMarker')).toBe('View this comment')
    expect(t('zh', 'list.empty')).toBe('尚无审查任务。可在上方输入合同路径，或直接让 Agent 审查合同。')
  })

  it('railTitleWithState 组合调用方已翻译的状态标签', () => {
    expect(t('zh', 'workbench.railTitleWithState', { contractName: '收购协议', state: t('zh', 'state.plan_ready') }))
      .toBe('收购协议 · 审查计划就绪')
    expect(t('en', 'workbench.railTitleWithState', { contractName: '收购协议', state: t('en', 'state.plan_ready') }))
      .toBe('收购协议 · Review plan ready')
  })

  it('locale 变体归一化，未知 locale 确定性回退 zh', () => {
    expect(DEFAULT_LOCALE).toBe('zh')
    expect(LOCALES).toEqual(['zh', 'en'])

    expect(resolveLocale('zh')).toBe('zh')
    expect(resolveLocale('ZH_cn')).toBe('zh')
    expect(resolveLocale('zh-TW')).toBe('zh')
    expect(resolveLocale('en')).toBe('en')
    expect(resolveLocale(' EN ')).toBe('en')
    expect(resolveLocale('en_US')).toBe('en')

    for (const candidate of ['fr', 'jp', 'english', '', '   ', undefined, null, 42, {}, ['en']]) {
      expect(resolveLocale(candidate), `未知 locale 未回退：${String(candidate)}`).toBe('zh')
    }

    expect(t('en-GB', 'state.delivered')).toBe('Delivered')
    expect(t('zh-TW', 'state.delivered')).toBe('已交付')
    expect(t('fr-FR', 'state.delivered')).toBe('已交付')
    expect(t(undefined, 'state.delivered')).toBe('已交付')
  })

  it('未知键确定性回显键名而不抛错', () => {
    expect(t('zh', 'unknown.key' as MessageKey)).toBe('unknown.key')
    expect(t('en', 'unknown.key' as MessageKey)).toBe('unknown.key')
  })

  it('browserLocale 跟随 navigator 语言，未知或缺失时确定性回退 zh', () => {
    vi.stubGlobal('navigator', { language: 'en-GB' })
    expect(browserLocale()).toBe('en')
    vi.stubGlobal('navigator', { language: 'zh-CN' })
    expect(browserLocale()).toBe('zh')
    vi.stubGlobal('navigator', { language: 'fr-FR' })
    expect(browserLocale()).toBe('zh')
    vi.stubGlobal('navigator', { language: undefined })
    expect(browserLocale()).toBe('zh')
    vi.unstubAllGlobals()
  })

  it('createTranslator 绑定 locale 并保留逐键参数契约（含窄屏 pane 键）', () => {
    const label = createTranslator('zh')
    expect(label('decision.progress', { decided: 2, total: 5 })).toBe('已决定 2/5')
    expect(label('pane.group')).toBe('工作台区域')
    expect(label('pane.document')).toBe('文档')
    expect(label('pane.settings')).toBe('审查设置')
    expect(label('pane.results')).toBe('成果')

    const en = createTranslator('en-GB')
    expect(en('workbench.title')).toBe('📋 Contract Copilot · Review Workbench')
    expect(en('pane.results')).toBe('Deliverables')
  })

  describe('批注导航未命中文案（CommentMissReason 全集）', () => {
    const reasons: readonly CommentMissReason[] = [
      'invalid-anchor',
      'root-empty',
      'comments-not-rendered',
      'id-not-found',
      'ordinal-out-of-range',
      'text-not-found',
    ]

    it('映射覆盖全部枚举值，键一律为 nav.<reason>', () => {
      expect(Object.keys(COMMENT_MISS_REASON_KEYS).sort()).toEqual([...reasons].sort())
      for (const reason of reasons) {
        expect(COMMENT_MISS_REASON_KEYS[reason]).toBe(`nav.${reason}`)
      }
    })

    it('映射键与字典 nav.* 键双向一致，中英文提示均非空', () => {
      const navKeys = Object.keys(MESSAGES.zh).filter((key) => key.startsWith('nav.')).sort()
      expect(navKeys).toEqual(Object.values(COMMENT_MISS_REASON_KEYS).map((key) => key as string).sort())

      for (const key of Object.values(COMMENT_MISS_REASON_KEYS)) {
        expect(t('zh', key).trim().length, `zh 空提示：${key}`).toBeGreaterThan(0)
        expect(t('en', key).trim().length, `en 空提示：${key}`).toBeGreaterThan(0)
      }
      expect(t('zh', 'nav.id-not-found')).toBe('文档中没有找到这条批注的标记。')
      expect(t('en', 'nav.id-not-found')).toBe('No marker for this comment was found in the document.')
    })
  })
})
