import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContractAgentCoordinator } from '../src/agent-coordinator.ts'
import type { PluginConfig } from '../src/config.ts'
import { extractContractText, extractDocxParts } from '../src/docx-view.ts'
import { handleWorkbenchRpc, workbenchDownloadResponse, workbenchImportResponse } from '../src/host-api.ts'
import { prepareDraft } from '../src/review-draft.ts'
import { SessionStore } from '../src/session.ts'
import { registerAnalyzeTool } from '../src/tools/analyze.ts'
import { registerApplyTool } from '../src/tools/apply.ts'
import { registerFinalizeTool } from '../src/tools/finalize.ts'

const REAL_SKILL_ROOT = process.env.CC_TEST_SKILL_ROOT
const hasRealCli = (() => {
  try {
    if (!REAL_SKILL_ROOT || !existsSync(path.join(REAL_SKILL_ROOT, 'scripts/review/apply_review_plan.py'))) return false
    execFileSync('python3', ['-c', 'import docx, defusedxml'], { stdio: 'pipe' })
    return true
  } catch { return false }
})()
let root: string
let store: SessionStore
let config: PluginConfig

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'cc-review-draft-'))
  const skillRoot = path.join(root, 'skill')
  mkdirSync(skillRoot)
  if (hasRealCli && REAL_SKILL_ROOT) {
    cpSync(path.join(REAL_SKILL_ROOT, 'scripts'), path.join(skillRoot, 'scripts'), {
      recursive: true,
      filter: source => !source.includes('__pycache__') && !source.includes('/tests/'),
    })
  }
  mkdirSync(path.join(skillRoot, 'config'))
  for (const name of ['CONTRACT_COPILOT_CONFIG_DIR', 'CONTRACT_COPILOT_REVIEWER_PROFILE',
    'CONTRACT_COPILOT_REVIEWER_PROFILE_EXAMPLE', 'CONTRACT_COPILOT_REVIEW_MEMORY',
    'CONTRACT_COPILOT_REVIEW_MEMORY_EXAMPLE']) {
    vi.stubEnv(name, name.endsWith('_DIR') ? path.join(skillRoot, 'config') : path.join(skillRoot, 'config', `${name}.json`))
  }
  vi.stubEnv('TMPDIR', root)
  store = new SessionStore(path.join(root, 'sessions'))
  config = {
    skillRoot,
    pythonExecutable: 'python3',
    sessionsDir: path.join(root, 'sessions'),
    injectProgress: false,
    workbench: { enabled: true, analysisContractTextMaxChars: 40_000 },
  }
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function register(
  factory: (ctx: Context) => void,
): ToolDefinition {
  let registered: ToolDefinition | undefined
  factory({ tools: { register: (tool: ToolDefinition) => { registered = tool } } } as unknown as Context)
  if (!registered) throw new Error('tool missing')
  return registered
}

function syntheticWord(): Buffer {
  const file = path.join(root, 'synthetic.docx')
  execFileSync('python3', ['-c', [
    'import sys',
    'from docx import Document',
    'doc = Document()',
    'doc.add_heading("测试合同", 0)',
    'doc.add_paragraph("甲方：合成甲公司")',
    'doc.add_paragraph("乙方：合成乙公司")',
    'doc.add_paragraph("任何一方违约应赔偿对方全部损失。")',
    'doc.save(sys.argv[1])',
  ].join('\n'), file])
  return readFileSync(file)
}

function requestFor(bytes: Buffer): Request {
  return new Request('http://localhost/import', {
    method: 'POST',
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'x-cc-file-name': encodeURIComponent('合成合同.docx'),
    },
    body: new Uint8Array(bytes),
  })
}

function assertWord(file: string): void {
  execFileSync('python3', ['-c', [
    'import sys, zipfile',
    'import xml.etree.ElementTree as ET',
    'with zipfile.ZipFile(sys.argv[1]) as archive:',
    ' assert archive.testzip() is None',
    ' assert "[Content_Types].xml" in archive.namelist()',
    ' ET.fromstring(archive.read("word/document.xml"))',
  ].join('\n'), file], { stdio: 'pipe' })
}

const summary = {
  contractType: '测试合同',
  partyA: '合成甲公司',
  partyB: '合成乙公司',
  businessOverview: '测试服务交易',
  contractAmount: '一元',
  paymentTerms: '一次付清',
  rightsObligations: '测试条款',
  overallRisk: '中',
  coreConclusion: '建议修改后签署',
  keyRecommendations: ['明确赔偿范围', '不保留的合成建议'],
}
const findings = [{
  id: 'R001',
  risk: '违约赔偿范围过宽',
  suggestion: '明确违约赔偿的计算范围和上限。',
  severity: 'P0',
  risk_level: 'P2',
  target_text: '任何一方违约应赔偿对方全部损失。',
  replacement_text: '违约赔偿以合同总价的百分之二十为限。',
  action: 'replace',
  force_edit: true,
  legal_basis: '《民法典》第五百八十五条',
}, {
  id: 'R002',
  risk: '不保留的合成建议',
  suggestion: '列为单独复核事项。',
  severity: 'P2',
  target_text: '任何一方违约应赔偿对方全部损失。',
  comment: '合成意见书测试项。',
  action: 'report-only',
  legal_basis: '《民法典》第五百八十五条',
}]

describe.skipIf(!hasRealCli)('review draft integration with isolated real CLI', () => {
  it('imports, obtains a dedicated plan, drafts, rejects stale review and delivers two final Word documents', { timeout: 120_000 }, async () => {
    const original = syntheticWord()
    const imported = await workbenchImportResponse(requestFor(original), config, store)
    expect(imported.status).toBe(200)
    const reply = await imported.json() as { ok: boolean; value: { sessionId: string } }
    expect(reply.ok).toBe(true)
    const sessionId = reply.value.sessionId
    const created = store.get(sessionId)!
    expect(created.preflight?.partyA).toBe('合成甲公司')

    const pending = { current: Promise.withResolvers<void>() }
    let dedicatedAgent: Agent | undefined
    const create = vi.fn(async ({ sessionId: agentId }: { sessionId: string }): Promise<AgentHandle> => {
      dedicatedAgent = {
        id: agentId,
        followup: vi.fn(),
        cancel: vi.fn(() => pending.current.resolve()),
        whenIdle: () => pending.current.promise,
      } as unknown as Agent
      return { agent: dedicatedAgent, dispose: async () => {} } as AgentHandle
    })
    const context = {
      agents: { get: vi.fn(() => undefined), create, resume: vi.fn() },
      agentDefaultModel: { currentSelection: () => ({ provider: 'synthetic', model: 'synthetic' }) },
      on: vi.fn(),
    } as unknown as Context
    const coordinator = new ContractAgentCoordinator(context, store, {
      pythonExecutable: 'python3',
      readGuidance: () => '合成测试审查指导',
      renderDraft: (session, planHash, signal) => prepareDraft(config, store, session, planHash, signal),
    })
    const fields = {
      partyRole: '甲方', reviewPurpose: '签约前把关', reviewIntensity: '常规',
      reviewerAuthor: '合成审查人', reviewerOrganization: '合成机构',
      clientName: '合成甲公司', editPolicy: 'revise-first',
    }
    const setup = { sourceHash: created.preflight!.sourceHash, expectedUpdatedAt: created.updatedAt, fields }
    const invalid = await handleWorkbenchRpc(config, store, 'run-analysis', {
      sessionId, setup: { ...setup, sourceHash: '0'.repeat(64) },
    }, coordinator)
    expect(invalid.ok).toBe(false)
    expect(create).not.toHaveBeenCalled()
    expect(store.get(sessionId)?.state).toBe('created')
    const unnamedClient = await handleWorkbenchRpc(config, store, 'run-analysis', {
      sessionId, setup: { ...setup, fields: { ...fields, partyRole: '其他', clientName: '' } },
    }, coordinator)
    expect(unnamedClient.ok).toBe(false)
    expect(create).not.toHaveBeenCalled()

    expect(await handleWorkbenchRpc(config, store, 'run-analysis', { sessionId, setup }, coordinator))
      .toMatchObject({ ok: true, value: { phase: 'analysis' } })
    expect(create).toHaveBeenCalledOnce()
    expect(JSON.stringify(vi.mocked(dedicatedAgent!.followup).mock.calls)).toContain('合成甲公司')
    const analyze = register(ctx => registerAnalyzeTool(ctx, config, store))
    const execution = { agent: dedicatedAgent, signal: new AbortController().signal } as ToolRunContext
    const sessionBeforeSubmission = readFileSync(store.sessionFile(sessionId))
    const filesBeforeSubmission = readdirSync(store.artifactsDir(sessionId))
    const incompleteArgs = { sessionId, summary, findings: [
      { id: 'R001', severity: 'P0', comment: '模型仅提交了批注。', recommended_text: '拟议修改', legal_basis: '可核验依据' },
      { id: 'R002', risk: '不保留的合成建议', severity: 'P7', suggestion: '待补 充', legal_basis: '依据待补' },
    ] }
    const incomplete = await analyze.execute(incompleteArgs, execution)
    expect(incomplete).toMatchObject({
      status: 'needs-correction', sessionId, findingsNeedingCorrection: [
        { findingId: 'R001', missingFields: ['risk / title（风险标题）', 'risk / description（风险概述）', 'suggestion / fix（处理建议）'] },
        { findingId: 'R002', missingFields: ['suggestion / fix（处理建议）', 'severity / risk_level（P0、P1 或 P2）', 'legal_basis（可核验依据）'] },
      ],
    })
    const toolReply = JSON.stringify(analyze.output.render(incompleteArgs, incomplete))
    expect(toolReply).toContain('R001')
    expect(toolReply).toContain('R002')
    expect(toolReply).toContain('同一 sessionId')
    expect(readFileSync(store.sessionFile(sessionId))).toEqual(sessionBeforeSubmission)
    expect(readdirSync(store.artifactsDir(sessionId))).toEqual(filesBeforeSubmission)
    expect(store.get(sessionId)?.automation?.status).toBe('running-analysis')
    expect(await analyze.execute({ sessionId, summary, findings }, execution)).toMatchObject({ status: 'accepted', sessionId })
    expect(create).toHaveBeenCalledOnce()
    expect(dedicatedAgent!.followup).toHaveBeenCalledOnce()
    const analysisSettled = coordinator.whenSettled(sessionId)
    pending.current.resolve()
    await analysisSettled
    const draft = store.get(sessionId)!.draft!
    expect(draft.status).toBe('ready')
    expect(draft.reviewedDocx).toBeTruthy()
    expect(draft.reportDocx).toBeTruthy()
    expect(readFileSync(draft.reviewedDocx!).subarray(0, 2).toString()).toBe('PK')
    expect(readFileSync(draft.reportDocx!).subarray(0, 2).toString()).toBe('PK')
    assertWord(draft.reviewedDocx!)
    assertWord(draft.reportDocx!)
    const draftReport = extractContractText(extractDocxParts(draft.reportDocx!, 'python3').documentXml)
    expect(draftReport).toContain('不保留的合成建议')
    expect(draftReport).toContain('风险等级\nP0')
    expect(draftReport).toContain('复核状态：待审批')
    expect(draft.hashes?.reviewed).toBe(createHash('sha256').update(readFileSync(draft.reviewedDocx!)).digest('hex'))
    expect(draft.hashes?.report).toBe(createHash('sha256').update(readFileSync(draft.reportDocx!)).digest('hex'))
    expect(store.get(sessionId)?.outputs).toEqual({})
    const draftUrl = new URL('http://localhost/download')
    draftUrl.searchParams.set('sessionId', sessionId)
    draftUrl.searchParams.set('kind', 'draft-reviewed')
    draftUrl.searchParams.set('draftId', draft.id)
    expect(workbenchDownloadResponse(new Request(draftUrl), store).status).toBe(200)
    draftUrl.searchParams.set('draftId', 'wrong-draft')
    expect(workbenchDownloadResponse(new Request(draftUrl), store).status).toBe(404)

    const finalize = register(ctx => registerFinalizeTool(ctx, store))
    await expect(finalize.execute({ sessionId }, execution)).rejects.toThrow()
    const sourcePlanHash = store.get(sessionId)!.planReview!.sourcePlanHash
    const decisions = [{ findingId: 'R001', disposition: 'accept', severity: 'P1' }, { findingId: 'R002', disposition: 'omit' }]
    const wrongDraft = await handleWorkbenchRpc(config, store, 'approve', {
      sessionId, sourcePlanHash, draftId: 'not-the-current-draft', decisions,
    }, coordinator)
    expect(wrongDraft.ok).toBe(false)

    const originalDraft = readFileSync(draft.reviewedDocx!)
    writeFileSync(draft.reviewedDocx!, Buffer.concat([originalDraft, Buffer.from('tampered')]))
    draftUrl.searchParams.set('draftId', draft.id)
    expect(workbenchDownloadResponse(new Request(draftUrl), store).status).not.toBe(200)
    const tampered = await handleWorkbenchRpc(config, store, 'approve', {
      sessionId, sourcePlanHash, draftId: draft.id, decisions,
    }, coordinator)
    expect(tampered.ok).toBe(false)
    expect(store.get(sessionId)?.planReview?.status).toBe('awaiting-decisions')
    writeFileSync(draft.reviewedDocx!, originalDraft)

    expect(await handleWorkbenchRpc(config, store, 'approve', {
      sessionId, sourcePlanHash, draftId: draft.id, decisions,
    }, coordinator)).toMatchObject({ ok: true })
    pending.current = Promise.withResolvers<void>()
    expect(await handleWorkbenchRpc(config, store, 'run-delivery', { sessionId }, coordinator))
      .toMatchObject({ ok: true, value: { phase: 'delivery' } })
    const unavailable = register(ctx => registerApplyTool(ctx, { ...config, pythonExecutable: '/no/such/python' }, store))
    const failed = await unavailable.execute({ sessionId }, execution) as { kind: string }
    expect(failed.kind).toBe('error')
    expect(store.get(sessionId)?.state).toBe('plan_ready')
    expect(store.get(sessionId)?.planReview?.status).toBe('approved')
    expect(store.get(sessionId)?.outputs).toEqual({})

    const script = path.join(config.skillRoot, 'scripts/review/apply_review_plan.py')
    const realScript = readFileSync(script)
    try {
      writeFileSync(script, [
        'import sys',
        'from pathlib import Path',
        'for flag in ("--output", "--report-docx"):',
        ' Path(sys.argv[sys.argv.index(flag) + 1]).write_bytes(b"PK\\x03\\x04partial")',
        'print("存在失败项", file=sys.stderr)',
        'sys.exit(1)',
      ].join('\n'))
      const partial = await register(ctx => registerApplyTool(ctx, config, store)).execute({ sessionId }, execution) as { kind: string }
      expect(partial.kind).toBe('partial')
      expect(store.get(sessionId)?.state).toBe('plan_ready')
      expect(store.get(sessionId)?.planReview?.status).toBe('approved')
      expect(store.get(sessionId)?.outputs).toEqual({})
      expect(readdirSync(store.artifactsDir(sessionId)).filter(name => name.startsWith('delivery-'))).toEqual([])
    } finally {
      writeFileSync(script, realScript)
    }

    try {
      writeFileSync(script, [
        'import sys',
        'from pathlib import Path',
        'for flag in ("--output", "--report-docx"):',
        ' Path(sys.argv[sys.argv.index(flag) + 1]).write_bytes(b"PK\\x03\\x04invalid")',
        'sys.exit(0)',
      ].join('\n'))
      const invalidDocuments = await register(ctx => registerApplyTool(ctx, config, store)).execute({ sessionId }, execution) as { kind: string }
      expect(invalidDocuments.kind).toBe('error')
      expect(store.get(sessionId)?.state).toBe('plan_ready')
      expect(store.get(sessionId)?.outputs).toEqual({})
    } finally {
      writeFileSync(script, realScript)
    }

    const apply = register(ctx => registerApplyTool(ctx, config, store))
    const applied = await apply.execute({ sessionId }, execution) as { kind: string }
    expect(applied.kind).toBe('success')
    const generated = store.get(sessionId)!
    expect(generated.outputs.reviewedDocx).toBeTruthy()
    expect(generated.outputs.reportDocx).toBeTruthy()
    expect(generated.outputs.reviewedDocx).not.toBe(draft.reviewedDocx)
    expect(generated.outputs.reportDocx).not.toBe(draft.reportDocx)
    assertWord(generated.outputs.reviewedDocx!)
    assertWord(generated.outputs.reportDocx!)
    const finalReportText = extractContractText(extractDocxParts(generated.outputs.reportDocx!, 'python3').documentXml)
    expect(finalReportText).not.toContain('不保留的合成建议')
    expect(finalReportText).toContain('风险等级\nP1')
    expect(finalReportText).not.toContain('风险等级\nP0')
    expect(finalReportText).toContain('复核状态：已逐项复核')
    const earlyDownload = new URL('http://localhost/download')
    earlyDownload.searchParams.set('sessionId', sessionId)
    earlyDownload.searchParams.set('kind', 'report')
    expect(workbenchDownloadResponse(new Request(earlyDownload), store).status).toBe(404)
    const finalReport = readFileSync(generated.outputs.reportDocx!)
    writeFileSync(generated.outputs.reportDocx!, Buffer.concat([finalReport, Buffer.from('tampered')]))
    await expect(finalize.execute({ sessionId }, execution)).rejects.toThrow()
    expect(store.get(sessionId)?.state).not.toBe('delivered')
    unlinkSync(generated.outputs.reportDocx!)
    await expect(finalize.execute({ sessionId }, execution)).rejects.toThrow()
    expect(store.get(sessionId)?.state).not.toBe('delivered')
    writeFileSync(generated.outputs.reportDocx!, finalReport)
    await finalize.execute({ sessionId }, execution)
    const deliverySettled = coordinator.whenSettled(sessionId)
    pending.current.resolve()
    await deliverySettled
    expect(store.get(sessionId)?.state).toBe('delivered')
    const download = new URL('http://localhost/download')
    download.searchParams.set('sessionId', sessionId)
    download.searchParams.set('kind', 'report')
    const response = workbenchDownloadResponse(new Request(download), store)
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 2).toString()).toBe('PK')
    await coordinator.dispose()
  })
})
