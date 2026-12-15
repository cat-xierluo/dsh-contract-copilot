/**
 * Tool 2：contract_copilot_analyze —— §3.2.2 分层扫描（9.2）的落地。
 *
 * agent 产出结构化 findings（工作台专属回合直接用内嵌指导与合同正文；
 * 交互式环境可选读 skill references），本 tool 负责：
 * 组装完整 review-plan.json（meta 用 intake 值填充）→ 写入 session 产物目录 →
 * 工作台先逐项校验报告字段，交付时仍由 CLI 执行完整性检查。
 */

import { writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { extractContractText, extractDocxParts } from '../docx-view.ts'
import { resolveFindingEvidence } from '../review-context.ts'
import { MAX_QUESTION_CHARS, type FindingEvidence } from '../review-context-types.ts'
import type { PluginConfig } from '../config.ts'
import { asObjectArray, asString, compactUndefinedDeep } from '../json.ts'
import { beginPlanReview, reviewRiskLevel } from '../plan-review.ts'
import { readReviewSourceBytes } from '../review-draft.ts'
import type { SessionStore } from '../session.ts'

type AnalyzeAccepted = {
  status: 'accepted'
  sessionId: string
  planPath: string
  findingsCount: number
  missingLegalBasis: string[]
  nextStep: string
}

type FindingCorrection = { findingId: string; missingFields: string[] }
type AnalyzeValue = AnalyzeAccepted | {
  status: 'needs-correction'
  sessionId: string
  findingsNeedingCorrection: FindingCorrection[]
  nextStep: string
}

const FINDING_ITEM_PROPERTIES = {
  id: { type: 'string', description: '审查项编号，如 R001（缺省自动按序号报告）' },
  risk: { type: 'string', description: '风险标题及概述。工作台每项必填，也可分别提交 title 与 description。' },
  clause: { type: 'string', description: '报告使用的真实条款位置或主题，不编造编号。无具体条款时写全文事项或缺失事项。' },
  followup_question: { type: 'string', description: '本案尚缺的事实，给业务方的一条具体追问。仅工作台可见。' },
  severity: { type: 'string', description: '风险等级：P0 / P1 / P2' },
  target_text: { type: 'string', description: '原文定位文本（用于批注/修订锚定）' },
  replacement_text: { type: 'string', description: '直接修订的替换文本（确定性改动）' },
  recommended_text: { type: 'string', description: '推荐措辞（revise-first 下可作为替换依据）' },
  suggestion: { type: 'string', description: '工作台每项必填的处理建议（也接受 fix）。即使有批注或建议替换文字，仍需单独填写。' },
  comment: { type: 'string', description: '批注内容（风险说明与修改建议）' },
  action: { type: 'string', description: 'comment / replace / insert / delete / report-only / auto' },
  legal_basis: { type: 'string', description: '法律依据（必填：具体法条或可核验依据；缺失会导致交付被完整性门禁拒绝）' },
  evidence: {
    type: 'object', additionalProperties: false, description: '仅工作台内部查依据。引用本轮数据中的真实材料 ID、口径 ID 和精确版本；没有引用时省略。',
    properties: {
      documentLevel: { type: 'boolean', description: '全文事项无可定位原文时标 true，且 action 需为 report-only。' },
      materialIds: { type: 'array', required: true, items: { type: 'string' } },
      rules: { type: 'array', required: true, items: {
        type: 'object', additionalProperties: false, properties: { id: { type: 'string', required: true }, revision: { type: 'number', required: true } },
      } },
    },
  },
  needs_negotiation: { type: 'boolean', description: '谈判/待确认类：默认批注，不改正文' },
  force_edit: { type: 'boolean', description: '显式授权直接修订。注意：实质性整段改写（替换与原文差异大）即使 action=replace 也默认降级为批注/意见书；确需落成 Word 修订时置 true' },
  is_typo_fix: { type: 'boolean', description: '笔误/错别字修正：直接修订不降级' },
  term_unification: { type: 'boolean', description: '术语统一：直接修订不降级' },
} as const

/** 与 integrity.py 的占位判定保持一致（_has_meaningful_legal_basis）。 */
const REPORT_PLACEHOLDERS = new Set(['/', '待补', '待补充', '未提及', '未提及/待补充', '依据待补'])

function hasReportText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !REPORT_PLACEHOLDERS.has(value.replace(/\s/gu, ''))
}

function legalBasisText(raw: Record<string, unknown>): string {
  const basis = raw.legal_basis
  if (Array.isArray(basis)) {
    return basis.map((item) => String(item).trim()).filter((item) => item !== '').join('；')
  }
  return String(basis ?? '').trim()
}

// Structured internal evidence has its own projection. Keep only the Python
// renderer's supported fields, including compatibility aliases and anchor keys.
const RENDERER_FIELDS = [
  'risk', 'title', 'description', 'clause', 'clause_position', 'action', 'comment', 'suggestion', 'fix',
  'target_text', 'search', 'replacement_text', 'recommended_text', 'insert_text', 'tag', 'occurrence',
  'edit_type', 'preferred_action', 'suggested_action', 'delete', 'remove', 'needs_negotiation',
  'requires_negotiation', 'needs_confirmation', 'requires_confirmation', 'keep_flexible',
  'deterministic_edit', 'is_typo_fix', 'term_unification', 'report_only', 'opinion_only', 'advice_only',
  'force_edit', 'allow_placeholder_fill', 'suppress_comment_on_revision', 'keep_comment_on_revision', 'legal_basis',
] as const

const SELECTOR_ATTRIBUTES = new Set(['w:id', 'w:val', 'w:styleId', 'w:type', 'w:rsidR', 'w:rsidRDefault', 'w:rsidP', 'w14:paraId', 'w14:textId', 'xml:space'])

function scalarFields(object: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.flatMap(key => {
    const value = object[key]
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? [[key, value]] : []
  }))
}

function invalidSelector(): never {
  throw new Error('审查项的 Word 定位属性无法核对，请使用合同原文定位。')
}

function positiveIndex(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function occurrence(value: unknown): boolean {
  return positiveIndex(value) || (typeof value === 'string' && /^[1-9][0-9]*$/u.test(value) && positiveIndex(Number(value)))
}

function xmlTag(value: unknown): boolean {
  return typeof value === 'string' && /^(?:[A-Za-z][\w.-]*:)?[A-Za-z][\w.-]*$/u.test(value)
}

/** Reject malformed location constraints rather than widening the Word target. */
function validateRendererSelector(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalidSelector()
  const selector = raw as Record<string, unknown>
  if (Object.keys(selector).some(key => !['tag', 'occurrence', 'attrs', 'contains', 'line_number'].includes(key))) invalidSelector()
  if (selector.tag !== undefined && !xmlTag(selector.tag)) invalidSelector()
  if (selector.occurrence !== undefined && !occurrence(selector.occurrence)) invalidSelector()
  if (selector.contains !== undefined && (typeof selector.contains !== 'string' || !selector.contains.trim())) invalidSelector()
  const line = selector.line_number
  if (line !== undefined && !(positiveIndex(line) || (Array.isArray(line) && line.length === 2
    && line.every(positiveIndex) && Number(line[0]) <= Number(line[1])))) invalidSelector()
  const attrs = selector.attrs
  if (attrs !== undefined) {
    if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) invalidSelector()
    if (Object.entries(attrs).some(([key, value]) => !SELECTOR_ATTRIBUTES.has(key)
      || (typeof value !== 'string' && !Number.isSafeInteger(value)))) invalidSelector()
  }
  return selector
}

function projectRendererFinding(finding: Record<string, unknown>): Record<string, unknown> {
  if ((finding.tag !== undefined && !xmlTag(finding.tag))
    || (finding.occurrence !== undefined && !occurrence(finding.occurrence))
    || (finding.search !== undefined && typeof finding.search !== 'string')) invalidSelector()
  const projected = scalarFields(finding, RENDERER_FIELDS)
  if (Array.isArray(finding.legal_basis)) projected.legal_basis = finding.legal_basis.filter(value => typeof value === 'string')
  if (finding.selector !== undefined) projected.selector = validateRendererSelector(finding.selector)
  return projected
}

export function registerAnalyzeTool(ctx: Context, config: PluginConfig, store: SessionStore): void {
  ctx.tools.register(defineTool({
    name: 'contract_copilot_analyze',
    description: '提交结构化审查发现，生成 review-plan.json（SKILL.md §3.2.2 分层扫描 → §3.2.3 的计划载体）。'
      + 'Contract Copilot 工作台的专属分析回合（DSH Web 专属 Agent，无 skill/文件工具）：'
      + '分析提示已内嵌执行所必需的审查指导与合同正文，直接使用内嵌数据，不必读取 skill references。'
      + '具备 skill 工具的交互式环境可选读 references/（contract-routing、review-framework、revision-strategy），非硬性前置。'
      + '工作台每项需提供风险标题与概述（risk 或 title + description）、处理建议（suggestion 或 fix）、有效风险等级和法律依据。'
      + '收到 needs-correction 时，按返回的风险项编号和字段补齐，在当前轮用同一 sessionId 重提完整方案，直至 accepted。'
      + 'summary 的概况字段依据合同正文填写。'
      + '修订收束规则：实质性整段改写即使 action=replace 也默认降级为批注，'
      + '确需落成 Word 修订时在 finding 上加 force_edit: true。'
      + 'integrity 拒绝后的修复、对方改稿后的再审（§9.5）都是重调本 tool。',
    parameters: {
      sessionId: { type: 'string', required: true, description: 'intake 返回的 session id' },
      summary: {
        type: 'object',
        required: true,
        description: '合同概况与结论汇总（写入 plan.summary，审查报告渲染必需）',
        additionalProperties: true,
        properties: {
          contractType: { type: 'string', required: true, description: '合同类型，如"设备采购合同"' },
          partyA: { type: 'string', required: true, description: '甲方名称（合同正文中的甲方主体）' },
          partyB: { type: 'string', required: true, description: '乙方名称（合同正文中的乙方主体）' },
          businessOverview: { type: 'string', required: true, description: '交易背景一句话概览' },
          contractAmount: { type: 'string', required: true, description: '合同金额，如"人民币壹佰万元整"' },
          paymentTerms: { type: 'string', required: true, description: '付款安排摘要' },
          rightsObligations: { type: 'string', required: true, description: '核心权利义务摘要' },
          overallRisk: { type: 'string', required: true, description: '总体风险等级，如"中高"' },
          coreConclusion: { type: 'string', required: true, description: '审查结论：可签 / 有条件可签 / 不建议签 + 一句话理由' },
          keyRecommendations: {
            type: 'array',
            required: true,
            description: '关键建议（3-5 条）',
            items: { type: 'string' },
          },
          keyMilestones: {
            type: 'array',
            description: '关键时间节点（可选；缺省会在报告中留一处占位）',
            items: { type: 'string' },
          },
        },
      },
      findings: {
        type: 'array',
        required: true,
        description: '结构化审查发现列表（先宏观后中观再微观）',
        items: { type: 'object', additionalProperties: true, properties: FINDING_ITEM_PROPERTIES },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value: AnalyzeValue) => [{
        type: 'text',
        text: value.status === 'needs-correction'
          ? [
            '[contract-copilot] needs-correction：方案未保存，以下审查项需要补齐或修正字段：',
            ...value.findingsNeedingCorrection.map(({ findingId, missingFields }) => `${findingId}：${missingFields.join('、')}`),
            value.nextStep,
          ].join('\n')
          : `[contract-copilot] accepted：计划已生成（${value.findingsCount} 项）→ ${value.planPath}`
            + (value.missingLegalBasis.length > 0
              ? `；警告: ${value.missingLegalBasis.length} 项缺法律依据（${value.missingLegalBasis.join('、')}），apply 前请补齐`
              : ''),
      }],
    },
    async execute(args, exec): Promise<AnalyzeValue> {
      const sessionId = asString(args.sessionId)
      if (sessionId === undefined) throw new Error('contract-copilot: 缺少 sessionId')
      const session = store.get(sessionId)
      if (session === undefined) throw new Error(`contract-copilot: session 不存在: ${sessionId}`)
      let verifiedSource: Buffer | undefined
      if (session.preflight) {
        exec?.signal?.throwIfAborted()
        if (!exec?.agent || String(exec.agent.id) !== session.dshSessionId || session.automation?.status !== 'running-analysis') {
          throw new Error('当前审查只接受已启动的本案分析回合。')
        }
        verifiedSource = readReviewSourceBytes(session)
      }
      if (!['intake_done', 'plan_ready', 'rejected', 'partial', 'failed'].includes(session.state)) {
        throw new Error(
          `contract-copilot: 当前状态 ${session.state} 不能提交 findings；需先完成 intake（intake_done）。`
          + 'rejected/partial/failed 修复后可重新提交',
        )
      }
      const findings = session.preflight && Array.isArray(args.findings) && args.findings.length === 0
        ? [] : asObjectArray(args.findings, 'findings')
      const findingsNeedingCorrection: FindingCorrection[] = []
      const evidenceEntries: Array<[string, FindingEvidence]> = []
      const suggestedQuestions: Array<[string, string]> = []
      let normalizedBody: string | undefined
      const normalizedFindings = findings.map(({ evidence, followup_question, ...finding }, index) => {
        const id = asString(finding.id)?.trim() || `R${String(index + 1).padStart(3, '0')}`
        if (verifiedSource && evidence !== undefined) {
          const sources = resolveFindingEvidence(session.reviewContext, evidence)
          if (sources) {
            const quote = asString(finding.target_text)?.trim()
            if (sources.documentLevel) {
              if (quote || finding.search || finding.selector || finding.action !== 'report-only') {
                throw new Error(`审查项 ${id} 的全文依据只支持无原文定位的意见书提示。`)
              }
            } else {
              if (!quote || finding.search || finding.selector) throw new Error(`审查项 ${id} 的依据须绑定 target_text 原文定位。`)
              normalizedBody ??= extractContractText(extractDocxParts(verifiedSource, config.pythonExecutable).documentXml).replace(/\s+/gu, ' ')
              if (!normalizedBody.includes(quote.replace(/\s+/gu, ' '))) {
                throw new Error(`审查项 ${id} 的原文定位无法核对，请引用本案合同中的原文。`)
              }
            }
            evidenceEntries.push([id, sources])
          }
        }
        // 未引用材料/口径的审查项同样必须能按原文定位。模型漏字、改写或转述
        // target_text 时，CLI 要到 apply 才报 Node not found，草稿降级 partial，
        // 正式定稿随之被挡住；在提交方案时就按同一口径核对。
        const anchoredQuote = asString(finding.target_text)?.trim()
        if (verifiedSource && anchoredQuote && finding.action !== 'report-only') {
          normalizedBody ??= extractContractText(extractDocxParts(verifiedSource, config.pythonExecutable).documentXml).replace(/\s+/gu, ' ')
          if (!normalizedBody.includes(anchoredQuote.replace(/\s+/gu, ' '))) {
            throw new Error(`审查项 ${id} 的原文定位无法核对，请引用本案合同中的原文。`)
          }
        }
        if (!session.preflight) return { ...finding, id }
        if (session.reviewContext && typeof followup_question === 'string' && followup_question.trim()
          && followup_question.length <= MAX_QUESTION_CHARS) suggestedQuestions.push([id, followup_question.trim()])
        const severity = reviewRiskLevel(finding.severity ?? finding.risk_level)
        const projected = projectRendererFinding(finding)
        // Empty or placeholder text must not mask a usable alias in the renderer.
        for (const field of ['risk', 'title', 'description', 'suggestion', 'fix'] as const) {
          if (!hasReportText(projected[field])) delete projected[field]
        }
        if (Array.isArray(projected.legal_basis)) projected.legal_basis = projected.legal_basis.filter(hasReportText)
        const missingFields: string[] = []
        if (!projected.risk && !projected.title) missingFields.push('risk / title（风险标题）')
        if (!projected.risk && !projected.description) missingFields.push('risk / description（风险概述）')
        if (!projected.suggestion && !projected.fix) missingFields.push('suggestion / fix（处理建议）')
        if (!severity) missingFields.push('severity / risk_level（P0、P1 或 P2）')
        const basis = projected.legal_basis
        if (!hasReportText(basis) && !(Array.isArray(basis) && basis.length > 0)) missingFields.push('legal_basis（可核验依据）')
        if (missingFields.length) findingsNeedingCorrection.push({ findingId: id, missingFields })
        const clause = (asString(projected.clause) ?? asString(projected.clause_position))?.trim()
        // The legacy renderer fills a missing label with a report placeholder.
        // Keep the origin honest when an otherwise useful plan omits the label.
        projected.clause = clause && !REPORT_PLACEHOLDERS.has(clause)
          ? clause : asString(projected.target_text ?? projected.search)?.trim() ? '按原文引句定位' : '全文事项或原文未定位'
        return { ...projected, id, severity, risk_level: severity }
      })
      const findingIds = normalizedFindings.map(finding => String(finding.id))
      if (new Set(findingIds).size !== findingIds.length) {
        throw new Error('contract-copilot: findings 的 id 必须唯一')
      }
      if (findingsNeedingCorrection.length) return {
        status: 'needs-correction',
        sessionId,
        findingsNeedingCorrection,
        nextStep: '请在当前分析轮补齐以上字段，保留风险项编号，用同一 sessionId 再次调用 contract_copilot_analyze，提交完整方案。收到 accepted 后再结束本轮。',
      }
      const intake = session.intake
      if (intake === undefined) throw new Error('contract-copilot: session 缺少 intake 数据，请重新 intake')

      const rawSummary = (typeof args.summary === 'object' && args.summary !== null
        ? args.summary
        : {}) as Record<string, unknown>
      const stringList = (value: unknown): string[] =>
        Array.isArray(value) ? value.map((item) => String(item)) : []

      // summary 键名对齐 scripts/report/reporting.py 读取的 plan.summary 字段；
      // 缺字段会在报告中渲染"待补充"，超过 10 处即被完整性门禁整体拒绝。
      const plan = {
        meta: {
          contract_name: session.contractName,
          client_name: intake.clientName,
          party_role: intake.partyRole,
          ...(session.preflight ? { review_purpose: intake.reviewPurpose, review_state: '待审批' } : {}),
          review_intensity: intake.reviewIntensity,
          edit_policy: intake.editPolicy,
          reviewer: intake.reviewer.author,
          reviewer_organization: intake.reviewer.organization,
          ...(intake.reviewer.department !== undefined ? { reviewer_department: intake.reviewer.department } : {}),
        },
        summary: {
          contract_type: asString(rawSummary.contractType) ?? '',
          parties: {
            party_a: asString(rawSummary.partyA) ?? '',
            party_b: asString(rawSummary.partyB) ?? '',
          },
          business_overview: asString(rawSummary.businessOverview) ?? '',
          contract_amount: asString(rawSummary.contractAmount) ?? '',
          payment_terms: asString(rawSummary.paymentTerms) ?? '',
          rights_obligations: asString(rawSummary.rightsObligations) ?? '',
          overall_risk: asString(rawSummary.overallRisk) ?? '',
          core_conclusion: asString(rawSummary.coreConclusion) ?? '',
          key_recommendations: stringList(rawSummary.keyRecommendations),
          ...(Array.isArray(rawSummary.keyMilestones)
            ? { key_milestones: stringList(rawSummary.keyMilestones) }
            : {}),
        },
        findings: normalizedFindings,
      }
      const dir = store.artifactsDir(session.id)
      const planPath = path.join(dir, session.preflight ? `review-plan-${randomUUID()}.json` : 'review-plan.json')
      writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })

      // 软校验：法律依据缺失会导致 CLI 的完整性门禁整体拒绝（scripts/report/integrity.py）
      const missingLegalBasis = normalizedFindings
        .map((finding, index) => ({ finding, fallback: `R${String(index + 1).padStart(3, '0')}` }))
        .filter(({ finding }) => {
          const normalized = legalBasisText(finding).replace(/\s/g, '')
          return normalized === '' || REPORT_PLACEHOLDERS.has(normalized)
        })
        .map(({ finding, fallback }) => asString(finding.id) ?? fallback)

      store.transition(session.id, 'contract_copilot_analyze', 'plan_ready', (target) => {
        target.planPath = planPath
        target.planReview = beginPlanReview(planPath, target.planReview)
        if (evidenceEntries.length || suggestedQuestions.length) {
          target.findingEvidence = { sourcePlanHash: target.planReview.sourcePlanHash, byFinding: Object.fromEntries(evidenceEntries),
            ...(suggestedQuestions.length && { suggestedQuestions: Object.fromEntries(suggestedQuestions) }) }
        } else delete target.findingEvidence
        if (target.preflight) target.outputs = {}
        delete target.draft
      })
      return compactUndefinedDeep({
        status: 'accepted',
        sessionId: session.id,
        planPath,
        findingsCount: normalizedFindings.length,
        missingLegalBasis,
        nextStep: missingLegalBasis.length > 0
          ? '补齐缺失的法律依据后重新提交 analyze'
          : session.preflight ? '审查方案已登记；工作台将生成待审批稿。' : '等待律师在 Contract Copilot 工作台逐项批准；批准前不能 apply',
      })
    },
  }))
}
