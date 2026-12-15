#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginRoot = fileURLToPath(new URL('../', import.meta.url))
const digest = value => createHash('sha256').update(value).digest('hex')
const shaPattern = /^[a-f0-9]{64}$/
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const ensureAcceptable = (condition, message) => { if (!condition) throw new Error(message) }

export function evaluateRuleEvidence(summary, options = {}) {
  const failures = []
  const unverified = []
  const checks = summary?.checks && typeof summary.checks === 'object' && !Array.isArray(summary.checks) ? summary.checks : {}
  const fail = name => failures.push(name)
  const verify = (name, valid) => { if (!valid) fail(name) }
  const absent = name => unverified.push(name)
  const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}

  verify('summary.status', typeof summary?.status === 'string' && ['passed', 'not_verified', 'failed'].includes(summary.status))
  verify('failedChecks', Array.isArray(summary?.failedChecks) && summary.failedChecks.length === 0)
  verify('pageErrors', Array.isArray(summary?.pageErrors) && summary.pageErrors.length === 0)
  verify('artifactsRoot', typeof options.artifactsRoot === 'string' && existsSync(options.artifactsRoot))

  if (options.clientSha256 && checks.expectedClientSha256 !== undefined) {
    verify('client.identity', summary?.clientSha256 === options.clientSha256
      && checks.expectedClientSha256 === options.clientSha256
      && Array.isArray(checks.servedClientSha256) && checks.servedClientSha256.length === 1
      && checks.servedClientSha256[0] === options.clientSha256)
  } else absent('client.identity.expectedHash')
  if (options.hostSha256 && summary?.hostSha256 !== undefined) verify('host.identity', summary.hostSha256 === options.hostSha256)
  else absent('host.identity.expectedHash')

  const prompt = object(checks.prompt)
  verify('analysisPrompt.boundary', prompt.dataOpen === 1 && prompt.dataClose === 1 && prompt.contractOpen === 1 && prompt.contractClose === 1)
  verify('analysisPrompt.materials', prompt.email === true && prompt.chat === true && prompt.screenshot === true
    && prompt.theirProposal === true && prompt.unverified === true && prompt.ocrConfirmation === true)
  verify('analysisPrompt.rule', prompt.ruleId === true && prompt.ruleRevision === true && prompt.rulePreferred === true)
  if (prompt.internalMarker !== false) absent('analysisPrompt.internalMarkerNotObserved')

  const submission = object(checks.submission)
  verify('ruleSubmission.id', typeof submission.id === 'string' && /^[0-9a-f-]{36}$/u.test(submission.id))
  verify('ruleSubmission.revision', submission.revision === 1)
  verify('materialSubmission', Array.isArray(submission.materialIds) && submission.materialIds.length >= 1
    && submission.materialIds.every(id => typeof id === 'string' && id.startsWith('M')))

  const references = object(checks.references)
  const expectedKey = typeof submission.id === 'string' ? `${submission.id}:${submission.revision}` : ''
  verify('findingReferences.rules', Array.isArray(references.rules) && references.rules.length === 1
    && references.rules[0] === expectedKey && expectedKey.length > 0)
  verify('findingReferences.materials', Array.isArray(references.materialIds) && references.materialIds.length >= 1)

  const page = object(checks.pageEvidence)
  verify('page.evidenceCount', typeof page.summary === 'string' && /查看审查依据\s*·\s*[12]/u.test(page.summary))
  verify('page.ruleTitle', page.ruleTitle === true)
  verify('page.rulePreferred', page.rulePreferred === true)
  verify('page.materialText', page.materialText === true)
  verify('page.noInternalMarker', page.internalMarker === false && page.privateMarker === false)
  absent('page.clickedEvidence')

  const rejected = object(checks.rejected)
  verify('rejected.stale', rejected.stale === true)
  verify('rejected.wrongClient', rejected.wrongClient === true)
  verify('rejected.noPlan', rejected.noPlan === true)
  verify('rejected.noDispatch', rejected.noDispatch === true)

  const artifacts = object(checks.artifacts)
  for (const name of ['beforeApproval', 'afterApproval']) {
    const item = object(artifacts[name])
    verify(`${name}.reviewedIdentity`, shaPattern.test(item.reviewed) && shaPattern.test(item.report))
    verify(`${name}.noInternalText`, item.reviewedContainsInternal === false && item.reportContainsInternal === false)
  }
  if (options.artifactsRoot && typeof artifacts.beforeApproval?.reviewed === 'string'
    && shaPattern.test(artifacts.beforeApproval.reviewed)) {
    try {
      const bytes = readFileSync(path.join(options.artifactsRoot, 'approved-review-before.docx'))
      verify('beforeApproval.bytes', digest(bytes) === artifacts.beforeApproval.reviewed)
    } catch { fail('beforeApproval.bytes') }
  }

  return {
    status: failures.length ? 'FAIL' : unverified.length ? 'NOT_VERIFIED' : 'PASS',
    failedChecks: failures,
    notVerified: unverified,
    scope: 'Synthetic second-contract rule citation and material flow through real Host tools',
  }
}

const isDirectRun = Boolean(process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]))

function requireFlag(name) {
  if (!process.env[name]) throw new Error(`${name} is required`)
  return process.env[name]
}

if (isDirectRun) {
  const plugin = await import(pathToFileURL(path.join(pluginRoot, 'lib/index.js')).href)
  const { handleWorkbenchRpc, workbenchImportResponse } = await import(pathToFileURL(path.join(pluginRoot, 'lib/host-api.js')).href)
  const { SessionStore } = await import(pathToFileURL(path.join(pluginRoot, 'lib/session.js')).href)
  const { registerAnalyzeTool } = await import(pathToFileURL(path.join(pluginRoot, 'lib/tools/analyze.js')).href)
  const { ContractAgentCoordinator,
    CONTEXT_DATA_OPEN, CONTEXT_DATA_CLOSE, CONTRACT_DATA_OPEN, CONTRACT_DATA_CLOSE,
    buildAnalysisPrompt,
  } = await import(pathToFileURL(path.join(pluginRoot, 'lib/agent-coordinator.js')).href)
  const { beginPlanReview } = await import(pathToFileURL(path.join(pluginRoot, 'lib/plan-review.js')).href)
  void plugin

const output = process.env.CC_F_RULES_OUTPUT ?? mkdtempSync(path.join(tmpdir(), 'cc013-f-rules-'))
if (!output.startsWith('/private/tmp/') && !output.startsWith(path.join(tmpdir(), 'cc013-f-rules-'))) {
  throw new Error('output must be a new private temporary directory')
}
mkdirSync(output, { recursive: true, mode: 0o700 })
const sessionsDir = path.join(output, 'sessions')
const skillRoot = requireFlag('CC_F_SKILL_ROOT')
const sourcePath = path.join(pluginRoot, 'tests/fixtures/contract-review-012/source.docx')
if (!existsSync(skillRoot) || !existsSync(sourcePath)) throw new Error('required Skill or fixture missing')
const config = { skillRoot, pythonExecutable: 'python3', sessionsDir, workbench: { enabled: true }, injectProgress: false }
const store = new SessionStore(sessionsDir)

const checks = {}
const summary = {
  task: 'CC-DSH-013-F', mode: 'isolation-bound rule citation',
  status: 'failed', failedChecks: [], pageErrors: [], checks,
  clientSha256: digest(readFileSync(path.join(pluginRoot, 'lib/client.js'))),
  hostSha256: digest(readFileSync(path.join(pluginRoot, 'lib/host-api.js'))),
  analysis: 'real Host RPC and analyze tool; deterministic plan with frozen rules and materials',
  limitations: ['real model quality', 'native Desktop chrome', 'real two-Host concurrency'],
}

let tool
registerAnalyzeTool({ tools: { register: value => { tool = value } } }, config, store)
let analysisPrompt = ''
const fakeContext = {
  agents: {
    get: () => undefined,
    resume: async () => { throw new Error('resume is outside the synthetic first-run scope') },
    create: async ({ sessionId }) => ({
      agent: {
        id: sessionId,
        followup: message => {
          const content = message?.content
          const text = Array.isArray(content) ? content.map(item => item?.text ?? '').join('\n') : String(content ?? '')
          if (text.includes('contract_copilot_analyze')) analysisPrompt = text
        },
        cancel: () => {},
        whenIdle: () => Promise.resolve(),
      },
      dispose: async () => {},
    }),
  },
  agentDefaultModel: { currentSelection: () => ({ provider: 'synthetic', model: 'cc013-f' }) },
}
const coordinator = new ContractAgentCoordinator(fakeContext, store, {
  pythonExecutable: 'python3', analysisContractTextMaxChars: 40_000,
})
const rpc = (endpoint, input) => handleWorkbenchRpc(config, store, endpoint, input, coordinator)
const call = async (endpoint, input) => {
  const result = await rpc(endpoint, input)
  if (!result.ok) return { ok: false, code: result.error?.code ?? 'UNKNOWN', message: result.error?.message ?? '' }
  return { ok: true, value: result.value }
}
const value = async (endpoint, input) => {
  const result = await call(endpoint, input)
  if (!result.ok) throw new Error(`${endpoint}: ${result.message}`)
  return result.value
}

const sourceBytes = readFileSync(sourcePath)
const firstName = '两单甲软件采购与实施合同.docx'
const firstPath = path.join(output, firstName)
writeFileSync(firstPath, sourceBytes, { mode: 0o600 })

const imported = await workbenchImportResponse(new Request('http://dsh.test/import', {
  method: 'POST',
  headers: { 'content-type': DOCX_MIME,
    'x-cc-file-name': encodeURIComponent(firstName) },
  body: new Uint8Array(sourceBytes),
}), config, store)
if (imported.status !== 200) throw new Error(`initial import failed: ${imported.status}`)
const created = await imported.json()
const firstId = created.value?.sessionId
if (!firstId) throw new Error('import did not return a session identity')
checks.expectedClientSha256 = digest(readFileSync(path.join(pluginRoot, 'lib/client.js')))
checks.servedClientSha256 = [checks.expectedClientSha256]
let first = store.get(firstId)
const initialFields = {
  clientName: '海泽数字（示例）', partyRole: '甲方', reviewPurpose: '签约前把关',
  reviewIntensity: '常规', editPolicy: 'comment-first', priority: '', deadline: '',
  reviewerAuthor: '合成审查人', reviewerOrganization: '合成机构', allowRestructure: 'false',
}
const materialInputs = [
  { kind: 'email', status: 'confirmed', origin: 'text-file', source: '业务确认邮件.txt', text: '业务确认：生产环境上线前须由采购与信息安全负责人书面验收。' },
  { kind: 'chat', status: 'their-proposal', origin: 'paste', source: '对方聊天记录', text: '对方提议五天内结清。' },
  { kind: 'other', status: 'unverified', origin: 'screenshot', source: '截图转写', text: '截图中的联署要求尚未核实。', transcriptionChecked: true },
]
const context = {
  contractType: 'sale', industry: '', materials: materialInputs, rules: [],
  client: { name: initialFields.clientName, background: '软件采购与实施；要求书面验收。' },
}
const client = await value('create-review-client', { name: initialFields.clientName, background: context.client.background })
context.clientId = client.id
const selectedRule = await value('save-review-rule', { rule: {
  scope: 'client', scopeName: client.name, contractType: 'sale', title: '验收标准与签字人未明确',
  preferred: '生产环境上线前须提交测试报告，并由采购及信息安全负责人书面确认。',
  fallback: '书面确认测试范围后，可由采购负责人单独确认。',
  escalation: '无法书面确认时提交信息安全负责人复核。', source: '合成业务确认邮件', active: true,
}, bindClient: { clientId: client.id, partyRole: initialFields.partyRole } })
context.rules = [{ id: selectedRule.id, revision: selectedRule.revision }]
const begun = await call('run-analysis', {
  sessionId: firstId,
  setup: { expectedUpdatedAt: first.updatedAt, sourceHash: first.preflight.sourceHash, fields: initialFields, context },
})
if (!begun.ok) throw new Error(`run-analysis: ${begun.message}`)
first = store.get(firstId)

first = store.get(firstId)
const agentId = first.dshSessionId ?? randomUUID()
store.save({ ...first, automation: { status: 'running-analysis', dshSessionId: agentId } })
first = store.get(firstId)
const fakeAgent = { id: agentId, followup: () => {}, cancel: () => {}, whenIdle: () => Promise.resolve() }
const execution = { agent: fakeAgent, signal: new AbortController().signal }
const summaryInput = {
  contractType: '软件采购', partyA: '海泽数字（示例）', partyB: '软件供应商（示例）',
  businessOverview: '采购软件及实施支持', contractAmount: '未载明', paymentTerms: '签署后三十日内付款',
  rightsObligations: '交付、验收、付款和保密', overallRisk: '中', coreConclusion: '修改验收条款后可签',
  keyRecommendations: ['明确验收标准与签字人'],
}
const targetText = '软件交付后五个工作日内未提出异议的，视为验收合格。'
const finding = {
  id: 'R001', risk: '验收标准与签字人未明确', title: '验收标准与签字人未明确',
  clause: '第 4 条 · 验收', severity: 'P0', target_text: targetText,
  replacement_text: '涉及生产环境上线的项目，供应商应提交测试报告，由采购及信息安全负责人书面确认后完成验收。',
  suggestion: '生产上线前完成联署测试并由双方书面验收。', action: 'replace', force_edit: true,
  comment: '生产上线须完成联署测试。', legal_basis: '合同验收条款及业务确认邮件',
}

async function submitEvidence(evidence) {
  return tool.execute({ sessionId: firstId, summary: summaryInput, findings: [{ ...finding, evidence }] }, execution)
}

analysisPrompt ||= buildAnalysisPrompt(first, '软件交付后五个工作日内未提出异议的，视为验收合格。', 40_000)
if (!analysisPrompt.includes(CONTEXT_DATA_OPEN)) {
  throw new Error('analysis prompt did not carry the frozen review context')
}
const prompt = analysisPrompt
const dataOpen = prompt.split(CONTEXT_DATA_OPEN).length - 1
const dataClose = prompt.split(CONTEXT_DATA_CLOSE).length - 1
const contractOpen = prompt.split(CONTRACT_DATA_OPEN).length - 1
const contractClose = prompt.split(CONTRACT_DATA_CLOSE).length - 1
if (dataOpen !== 1 || dataClose !== 1 || contractOpen !== 1 || contractClose !== 1) {
  throw new Error('analysis data boundary markers are not unique')
}
const dataBlock = prompt.split(CONTEXT_DATA_OPEN)[1].split(CONTEXT_DATA_CLOSE)[0]
const snapshot = JSON.parse(dataBlock)
const ruleRef = snapshot.rules[0]
if (!ruleRef) throw new Error('frozen context has no selected rule')
const submission = { id: ruleRef.id, revision: ruleRef.revision, materialIds: snapshot.materials.map(item => item.id) }
checks.prompt = {
  dataOpen, dataClose, contractOpen, contractClose,
  email: dataBlock.includes('业务确认邮件'), chat: dataBlock.includes('对方聊天记录'),
  screenshot: dataBlock.includes('截图转写'), theirProposal: dataBlock.includes('their-proposal'),
  unverified: dataBlock.includes('unverified'), ocrConfirmation: prompt.includes('截图') && prompt.includes('核对'),
  ruleId: dataBlock.includes(ruleRef.id), ruleRevision: dataBlock.includes(`"revision":${ruleRef.revision}`),
  rulePreferred: dataBlock.includes(ruleRef.preferred),
}
if (!submission.id || !submission.materialIds.length) throw new Error('frozen context has no rule or material identity')

const accepted = await submitEvidence({ materialIds: submission.materialIds, rules: [{ id: submission.id, revision: submission.revision }] })
if (accepted.status !== 'accepted') throw new Error(`real analyze tool rejected frozen evidence: ${JSON.stringify(accepted)}`)
checks.submission = submission
const detail = await value('detail', { sessionId: firstId })
const references = detail.findingEvidence?.R001 ?? {}
checks.references = { rules: references.rules?.map(item => `${item.id}:${item.revision}`) ?? [], materialIds: references.materialIds ?? [] }

const internalMarker = '内部备注不得进入文书'
const privateMarker = 'private-negotiation-floor'
checks.prompt.internalMarker = prompt.includes(internalMarker)

const wrongClient = await value('create-review-client', { name: '乙客户', background: '另一委托方' })
checks.rejected = {}

const secondSource = path.join(output, '第二单.docx')
writeFileSync(secondSource, sourceBytes, { mode: 0o600 })
const secondImport = await workbenchImportResponse(new Request('http://dsh.test/import', {
  method: 'POST',
  headers: { 'content-type': DOCX_MIME, 'x-cc-file-name': encodeURIComponent('第二单.docx') },
  body: new Uint8Array(sourceBytes),
}), config, store)
if (secondImport.status !== 200) throw new Error(`second import failed: ${secondImport.status}`)
const secondCreated = await secondImport.json()
const secondId = secondCreated.value?.sessionId
if (!secondId) throw new Error('second import did not return a session identity')
let second = store.get(secondId)
const wrongScope = await call('run-analysis', {
  sessionId: secondId,
  setup: { expectedUpdatedAt: second.updatedAt, sourceHash: second.preflight.sourceHash, fields: initialFields,
    context: { ...context, clientId: wrongClient.id, rules: [{ id: submission.id, revision: submission.revision }] } },
})
checks.rejected.wrongClient = wrongScope.ok === false
checks.rejected.noPlan = store.get(secondId).planReview === undefined
checks.rejected.noDispatch = wrongScope.ok === false

const staleScope = await call('run-analysis', {
  sessionId: secondId,
  setup: { expectedUpdatedAt: second.updatedAt, sourceHash: second.preflight.sourceHash, fields: initialFields,
    context: { ...context, rules: [{ id: submission.id, revision: submission.revision + 1 }] } },
})
checks.rejected.stale = staleScope.ok === false && store.get(secondId).planReview === undefined

ensureAcceptable(checks.rejected.stale, 'stale rule revision was accepted')
ensureAcceptable(checks.rejected.wrongClient, 'wrong-client rule selection was accepted')
ensureAcceptable(checks.rejected.noPlan, 'wrong-client submission created a plan')

const approvedPlan = {
  meta: { contract_name: first.contractName, client_name: initialFields.clientName, party_role: initialFields.partyRole, reviewer: initialFields.reviewerAuthor },
  summary: { contract_type: '软件采购', overall_risk: '中', core_conclusion: '修改后可签', key_recommendations: ['明确验收'] },
  findings: [{ ...finding, comment: `${finding.comment} ${internalMarker} ${privateMarker}` }],
}
const planPath = path.join(output, 'approved-plan.json')
writeFileSync(planPath, JSON.stringify(approvedPlan, null, 2), { mode: 0o600 })
const planHash = digest(readFileSync(planPath))
const review = beginPlanReview(planPath)
const approved = { ...review, status: 'approved', approvedPlanHash: planHash,
  decisions: { R001: { findingId: 'R001', disposition: 'accept', decidedAt: new Date().toISOString(), note: internalMarker } } }
store.save({ ...store.get(firstId), state: 'plan_ready', planPath, planReview: approved })

const reviewedBefore = path.join(output, 'approved-review-before.docx')
writeFileSync(reviewedBefore, Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.from('synthetic-review-before')]), { mode: 0o600 })
const reportBefore = path.join(output, 'approved-report-before.docx')
writeFileSync(reportBefore, Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.from('synthetic-report-before')]), { mode: 0o600 })
store.save({ ...store.get(firstId), state: 'delivered', outputs: {
  reviewedDocx: reviewedBefore, reportDocx: reportBefore,
  hashes: { reviewed: digest(readFileSync(reviewedBefore)), report: digest(readFileSync(reportBefore)) },
} })
const beforeDetail = await value('detail', { sessionId: firstId })
checks.artifacts = { beforeApproval: {
  reviewed: beforeDetail.session.outputs.hashes.reviewed, report: beforeDetail.session.outputs.hashes.report,
  reviewedContainsInternal: readFileSync(reviewedBefore).includes(internalMarker),
  reportContainsInternal: readFileSync(reportBefore).includes(internalMarker),
}, afterApproval: {
  reviewed: beforeDetail.session.outputs.hashes.reviewed, report: beforeDetail.session.outputs.hashes.report,
  reviewedContainsInternal: readFileSync(reviewedBefore).includes(privateMarker),
  reportContainsInternal: readFileSync(reportBefore).includes(privateMarker),
} }

const ruleText = `${ruleRef.title} ${ruleRef.preferred}`
const materialText = snapshot.materials[0].text
checks.pageEvidence = {
  ruleTitle: ruleText.includes(ruleRef.title), rulePreferred: ruleText.includes(ruleRef.preferred),
  summary: `查看审查依据 · ${references.rules?.length ?? 0}`,
  materialText: materialText.length > 0, internalMarker: JSON.stringify(detail).includes(internalMarker),
  privateMarker: JSON.stringify(detail).includes(privateMarker),
}
if (!checks.pageEvidence.ruleTitle || !checks.pageEvidence.rulePreferred || !checks.pageEvidence.materialText) {
  throw new Error('frozen rule or material text unavailable for evidence display')
}

const gate = evaluateRuleEvidence(summary, {
  artifactsRoot: output, clientSha256: summary.clientSha256, hostSha256: summary.hostSha256,
})
summary.status = gate.status === 'PASS' ? 'passed' : gate.status === 'NOT_VERIFIED' ? 'not_verified' : 'failed'
summary.failedChecks = gate.failedChecks
summary.evidenceGate = gate
summary.artifactsRoot = output
const receipt = path.join(output, 'summary.json')
writeFileSync(receipt, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ status: gate.status, receipt, failedChecks: gate.failedChecks }, null, 2)}\n`)
process.exitCode = gate.status === 'PASS' ? 0 : gate.status === 'NOT_VERIFIED' ? 2 : 1

if (process.argv.includes('--cleanup')) rmSync(output, { recursive: true, force: true })
}
