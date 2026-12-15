#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))
const { buildAnalysisPrompt } = require('../lib/agent-coordinator.js')
const { extractContractText, extractDocxParts } = require('../lib/docx-view.js')
const sha = value => createHash('sha256').update(value).digest('hex')
const output = process.argv[2]
if (!output || !path.isAbsolute(output) || !output.startsWith('/private/tmp/')) {
  throw new Error('Supply an absolute JSON output path under /private/tmp')
}
const model = process.env.CC_REAL_MODEL ?? 'group/glm-5.3-flash'
const apiKey = process.env.MAGPIE_GATEWAY_KEY
if (!apiKey) throw new Error('MAGPIE_GATEWAY_KEY is required')
const fixture = JSON.parse(readFileSync(path.join(root, 'tests/fixtures/contract-review-012/session-template.json'), 'utf8'))
const sourcePath = path.join(root, 'tests/fixtures/contract-review-012/source.docx')
const source = readFileSync(sourcePath)
const contractText = extractContractText(extractDocxParts(source, 'python3').documentXml)
const rule = {
  id: 'rule-acceptance', revision: 1, scope: 'client', scopeName: '海泽数字（示例）',
  contractType: 'sale', title: '生产系统验收须联署',
  preferred: '生产系统上线前须由采购与信息安全负责人书面验收，并保留测试报告。',
  fallback: '如业务坚持先上线，须由分管负责人书面确认风险并补齐验收。',
  escalation: '涉及生产数据或对外服务时，升级至信息安全和法务共同确认。',
  source: '合成客户口径，仅用于 013 真实模型对照', active: true,
  binding: { clientId: 'client-haihong', partyRole: '甲方' },
}
const materials = [
  { id: 'M1', kind: 'email', source: '业务确认邮件', text: '业务确认上线前需完成联署测试，生产环境验收须留档。', status: 'confirmed' },
  { id: 'M2', kind: 'chat', source: '项目群聊天', text: '对方提议先上线，验收后补。', status: 'their-proposal' },
  { id: 'M3', kind: 'screenshot', source: '会议截图转写', text: '会议提到信息安全负责人参加验收。', status: 'unverified' },
]
const makeSession = withRule => ({
  ...structuredClone(fixture),
  id: withRule ? 'real-model-selected' : 'real-model-control',
  preflight: { ...fixture.preflight, settings: {} },
  intake: { ...fixture.intake, clientName: '海泽数字（示例）' },
  reviewContext: {
    contractType: 'sale', industry: '软件采购',
    client: { id: 'client-haihong', name: '海泽数字（示例）', background: '合成客户，采购业务系统。' },
    materials,
    rules: withRule ? [rule] : [],
  },
})
const system = '你是合同审查分析器。只返回一个 JSON 对象，不要 Markdown。结构为 {"summary":{"contractType":"...","partyA":"...","partyB":"...","businessOverview":"...","contractAmount":"...","paymentTerms":"...","rightsObligations":"...","overallRisk":"...","coreConclusion":"...","keyRecommendations":[]},"findings":[{"id":"R001","title":"...","description":"...","severity":"P1","clause":"...","target_text":"...","replacement_text":"...","suggestion":"...","comment":"...","action":"comment","legal_basis":"...","followup_question":"...","evidence":{"materialIds":[],"rules":[]}}]}。只引用本轮数据中真实存在的材料或口径；没有依据时省略 evidence。'
async function run(label, withRule) {
  const session = makeSession(withRule)
  const prompt = buildAnalysisPrompt(session, contractText, 40_000)
  const response = await fetch('http://127.0.0.1:3425/v1/chat/completions', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, temperature: 0.2, max_tokens: 8_000, reasoning_effort: 'none',
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(120_000),
  })
  const raw = await response.text()
  if (!response.ok) throw new Error(`${label} model HTTP ${response.status}: ${raw.slice(0, 500)}`)
  const body = JSON.parse(raw)
  const message = body.choices?.[0]?.message ?? {}
  const text = message.content
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error(`${label} model returned no content; keys=${JSON.stringify(Object.keys(message))}; finish=${body.choices?.[0]?.finish_reason}; raw=${raw.slice(0, 500)}`)
  }
  const parsed = JSON.parse(text.replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, ''))
  const findings = Array.isArray(parsed.findings) ? parsed.findings : []
  const citations = findings.flatMap(finding => finding?.evidence?.rules ?? [])
  const materialCitations = findings.flatMap(finding => finding?.evidence?.materialIds ?? [])
  return {
    label, promptSha256: sha(prompt), promptChars: prompt.length,
    model: body.model ?? model, usage: body.usage ?? null,
    rawText: text, parsed, citations, materialCitations,
  }
}
let result
try {
  const selected = await run('selected', true)
  const control = await run('control', false)
  const selectedCited = selected.citations.some(item => item?.id === rule.id && Number(item?.revision) === rule.revision)
  const controlCited = control.citations.some(item => item?.id === rule.id && Number(item?.revision) === rule.revision)
  const selectedHasMaterials = selected.materialCitations.some(id => ['M1', 'M2', 'M3'].includes(id))
  const checks = {
    selectedCitedFrozenRule: selectedCited,
    controlDidNotCiteUnselectedRule: !controlCited,
    selectedCitedMaterials: selectedHasMaterials,
    outputsDiffer: sha(JSON.stringify(selected.parsed)) !== sha(JSON.stringify(control.parsed)),
  }
  result = { task: 'CC-DSH-013-F', mode: 'direct configured model channel; plugin analysis prompt; no DSH agent', model,
    status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', checks,
    selected: { promptSha256: selected.promptSha256, promptChars: selected.promptChars, model: selected.model, usage: selected.usage, citations: selected.citations, materialCitations: selected.materialCitations, parsed: selected.parsed },
    control: { promptSha256: control.promptSha256, promptChars: control.promptChars, model: control.model, usage: control.usage, citations: control.citations, materialCitations: control.materialCitations, parsed: control.parsed },
    limitations: ['direct model call, not the DSH agent or full Host chain', 'synthetic contract and rule', 'single model sample, not a quality benchmark'] }
} catch (error) {
  result = { task: 'CC-DSH-013-F', mode: 'direct configured model channel', model, status: 'NOT_VERIFIED', error: error.message }
}
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`)
console.log(JSON.stringify({ status: result.status, output, checks: result.checks, error: result.error }, null, 2))
process.exit(result.status === 'PASS' ? 0 : result.status === 'FAIL' ? 1 : 2)
