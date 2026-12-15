#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginRoot = fileURLToPath(new URL('../', import.meta.url))
const argv = process.argv.slice(2)
assert.equal(argv.length % 2, 0, 'Expected --name value arguments')
const args = Object.fromEntries(Array.from({ length: argv.length / 2 }, (_, index) => {
  const name = argv[index * 2]
  const value = argv[index * 2 + 1]
  assert(name.startsWith('--') && value && !value.startsWith('--'), 'Expected --name value arguments')
  return [name.slice(2), value]
}))
assert(Object.keys(args).sort().join(',') === 'output,suitagent-root', 'Required: --suitagent-root <dir> --output <new-json>')
const suitagentRoot = path.resolve(args['suitagent-root'])
const outputPath = path.resolve(args.output)
assert(outputPath.startsWith('/private/tmp/') && !existsSync(outputPath), 'Output must be a new JSON under /private/tmp')
assert(existsSync(path.join(suitagentRoot, 'lib/dsh/modules/handoff/adapter.mjs')), 'SuitAgent root is invalid')

const sha256 = value => createHash('sha256').update(value).digest('hex')
const importFile = file => import(pathToFileURL(file).href)
const [{ handleWorkbenchRpc }, { createSuitagentBridge }, { SessionStore }, { beginPlanReview, approvePlan },
  adapter, client, contract, runs, storeModule] = await Promise.all([
  importFile(path.join(pluginRoot, 'lib/host-api.js')),
  importFile(path.join(pluginRoot, 'lib/suitagent-bridge.js')),
  importFile(path.join(pluginRoot, 'lib/session.js')),
  importFile(path.join(pluginRoot, 'lib/plan-review.js')),
  importFile(path.join(suitagentRoot, 'lib/dsh/modules/handoff/adapter.mjs')),
  importFile(path.join(suitagentRoot, 'lib/dsh/modules/handoff/bridgeClient.mjs')),
  importFile(path.join(suitagentRoot, 'lib/dsh/modules/handoff/contract.mjs')),
  importFile(path.join(suitagentRoot, 'lib/dsh/moduleRuns.mjs')),
  importFile(path.join(suitagentRoot, 'lib/dsh/moduleRunsStore.mjs')),
])

const runRoot = mkdtempSync('/private/tmp/cc013-bridge-')
const caseId = '241013'
const caseRoot = path.join(runRoot, 'case')
const sessionsDir = path.join(runRoot, 'contract-sessions')
const sourceDir = path.join(caseRoot, 'materials')
await mkdir(sourceDir, { recursive: true, mode: 0o700 })
await mkdir(sessionsDir, { recursive: true, mode: 0o700 })
const source = path.join(sourceDir, '双插件合成合同.docx')
await writeFile(source, await readFile(path.join(pluginRoot, 'tests/fixtures/contract-review-012/source.docx')), { mode: 0o600 })
const config = {
  workbench: { enabled: true }, pythonExecutable: 'python3',
  skillRoot: path.join(runRoot, 'unused-skill'), sessionsDir, injectProgress: false,
}
const sessionStore = new SessionStore(sessionsDir)
const bridge = createSuitagentBridge({
  handleRpc: (endpoint, payload) => handleWorkbenchRpc(config, sessionStore, endpoint, payload),
})
assert.equal(client.assertBridgeSurface(bridge).ok, true)
assert.equal('approve' in bridge, false)

const NOTE = 'INTERNAL_MATERIAL_AND_NOTE_不得进入 SuitAgent'
let submittedId
const observableBridge = {
  ...bridge,
  async submitIntake(input) {
    const result = await bridge.submitIntake(input)
    if (result.ok) submittedId = result.value.sessionId
    return result
  },
}

const fixture = path.join(pluginRoot, 'tests/fixtures/contract-review-012')
async function seedApproved() {
  assert(typeof submittedId === 'string' && submittedId)
  const created = sessionStore.get(submittedId)
  const planPath = path.join(sessionStore.artifactsDir(created.id), 'plan.json')
  const findings = [
    { id: 'R001', risk: '验收标准与签字人未明确', severity: 'P1', clause: '第 4 条 · 验收',
      action: 'replace', target_text: '软件交付后五个工作日内未提出异议的，视为验收合格。',
      replacement_text: '上线前提交测试报告，由采购与信息安全负责人书面确认。', privateMaterial: NOTE },
    { id: 'R002', risk: '付款触发早于验收', severity: 'P1', clause: '第 5 条 · 付款',
      action: 'replace', target_text: '合同签署后三十日内支付全款。',
      replacement_text: '尾款在书面验收通过、收到合规发票后支付。' },
  ]
  await writeFile(planPath, JSON.stringify({ findings }), { mode: 0o600 })
  const review = beginPlanReview(planPath)
  const pending = {
    ...created, state: 'plan_ready', planPath, planReview: review,
    intake: { partyRole: '甲方', clientName: '双插件合成客户', reviewPurpose: '签约前把关',
      reviewIntensity: '常规', reviewer: { author: '合成审查人', organization: '合成机构', confirmed: true } },
    reviewContext: {
      contractType: 'sale', industry: '', client: { id: 'client-013-bridge', name: '双插件合成客户', background: '' },
      materials: [{ id: 'M1', kind: 'email', status: 'confirmed', source: NOTE, text: NOTE }], rules: [],
    },
  }
  const approved = approvePlan(pending, review.sourcePlanHash, [
    { findingId: 'R001', disposition: 'accept', severity: 'P1', note: NOTE },
    { findingId: 'R002', disposition: 'comment-only', severity: 'P1' },
  ])
  const reviewedDocx = path.join(sessionStore.artifactsDir(created.id), 'reviewed.docx')
  const reportDocx = path.join(sessionStore.artifactsDir(created.id), 'report.docx')
  await writeFile(reviewedDocx, await readFile(path.join(fixture, 'reviewed.docx')), { mode: 0o600 })
  await writeFile(reportDocx, await readFile(path.join(fixture, 'report.docx')), { mode: 0o600 })
  const reviewedHash = sha256(await readFile(reviewedDocx))
  const reportHash = sha256(await readFile(reportDocx))
  sessionStore.save({
    ...pending, state: 'delivered', planPath: approved.planPath, planReview: approved.planReview,
    outputs: { reviewedDocx, reportDocx, archiveDir: NOTE,
      stats: { applied: 2, skipped: 0, failed: 0, reportOnly: 0 },
      hashes: { reviewed: reviewedHash, report: reportHash } },
  })
  return { planHash: review.sourcePlanHash, approvedPlanHash: approved.planReview.approvedPlanHash, reviewedHash, reportHash }
}

const records = new Map()
const domain = {
  async open(spec) {
    assert.equal(spec.name, 'suit_agent_module_runs')
    return {
      table(tableName) {
        const tableSpec = spec.tables[tableName]
        assert(tableSpec, `Unknown run table ${tableName}`)
        const scoped = `${spec.name}::`
        return {
          get: key => records.get(`${scoped}${key}`),
          entries: function* () {
            for (const [key, value] of records) if (key.startsWith(scoped)) yield [key.slice(scoped.length), value]
          },
          put: async (key, value) => { tableSpec.valueSchema.parse(value); records.set(`${scoped}${key}`, value) },
          delete: async key => records.delete(`${scoped}${key}`),
        }
      },
      async close() {},
    }
  },
}
const registry = runs.createModuleRegistry()
registry.define({ id: 'handoff', methodTag: '013b' })
const runStore = storeModule.createModuleRunsStore(await domain.open(runs.MODULE_RUNS_DOMAIN), {
  fs: { readFileBytes: readFile, writeFileBytes: writeFile, mkdirp: directory => mkdir(directory, { recursive: true }), realpath },
  modules: registry,
  getCase: id => id === caseId ? { caseId, ready: true, error: null, revision: 'ab'.repeat(32), tasks: [] } : null,
  getDataSourceToken: () => '',
})
let seeded
let sleepCalls = 0
const result = await adapter.handoffRun({
  caseId, caseRoot, request: { contractPath: 'materials/双插件合成合同.docx', caseId,
    answers: { partyRole: '甲方', reviewPurpose: '签约前把关' } },
  runs: runStore,
  fs: { readFileBytes: readFile, writeFileBytes: writeFile, mkdirp: directory => mkdir(directory, { recursive: true }), realpath },
  getBridge: () => observableBridge,
  buildRunId: runs.buildRunId,
  bridgeSha256: sha256(readFileSync(path.join(pluginRoot, 'src/suitagent-bridge.ts'))),
  now: new Date('2026-12-13T01:00:00.000Z'), randomHex: 'a1b2c3',
  history: [], pollIntervalMs: 1, maxPolls: 5,
  sleep: async () => { if (++sleepCalls === 1) seeded = await seedApproved() },
})
assert.equal(result.ok, true, JSON.stringify(result))
assert.equal(result.awaitingLawyerApproval, true)
assert.equal(result.approvalOwner, 'contract-copilot-workbench')
assert.equal(result.run.status, 'completed')
assert.equal(result.run.methodVersion, contract.buildMethodVersion(sha256(readFileSync(path.join(pluginRoot, 'src/suitagent-bridge.ts')))))

const workbench = await handleWorkbenchRpc(config, sessionStore, 'detail', { sessionId: submittedId })
assert.equal(workbench.ok, true)
assert(JSON.stringify(workbench.value.session.reviewContext).includes(NOTE))
assert.equal(workbench.value.session.planReview.decisions.R001.note, NOTE)
const recordPath = path.join(sessionsDir, `${submittedId}.json`)
const recordBefore = await readFile(recordPath)
const direct = await bridge.getSession(submittedId)
assert.equal(direct.ok, true)
assert.equal(JSON.stringify(direct.value).includes(NOTE), false)
direct.value.session.planReview.decisions.R001.disposition = 'omit'
direct.value.findings[0].severity = 'changed-by-consumer'
direct.value.session.outputs.stats.failed = 99
const second = await bridge.getSession(submittedId)
assert.equal(second.ok, true)
assert.equal(second.value.session.planReview.decisions.R001.disposition, 'accept')
assert.equal(second.value.findings[0].severity, 'P1')
assert.equal(second.value.session.outputs.stats.failed, 0)
assert.deepEqual(await readFile(recordPath), recordBefore)
for (const snapshot of [
  await bridge.getPlan(submittedId), await bridge.getFindings(submittedId), await bridge.getOutputs(submittedId),
  await bridge.listSessions(), await bridge.downloadInfo(submittedId, 'reviewed'),
]) assert.equal(JSON.stringify(snapshot).includes(NOTE), false)

const manifestPath = result.artifactPath
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
assert.equal(manifest.awaitingLawyerApproval, true)
assert.equal(manifest.intake.sessionId, submittedId)
assert.equal(manifest.plan.planHash, seeded.planHash)
assert.equal(JSON.stringify(manifest).includes(NOTE), false)
for (const name of [contract.PLAN_SNAPSHOT_JSON, contract.FINDINGS_SNAPSHOT_JSON]) {
  const snapshotPath = await runStore.resolveArtifactPath(result.runId, name)
  assert.equal((await readFile(snapshotPath, 'utf8')).includes(NOTE), false)
}
const unknown = await bridge.getSession('not-a-session')
assert.equal(unknown.ok, false)
assert.equal(unknown.error.code, 'contract-copilot/not-found')

const receipt = {
  task: 'CC-DSH-013-A', status: 'PASS', scope: 'actual Contract Copilot Host + actual SuitAgent adapter and run store',
  runRoot, caseId, runId: result.runId, sessionId: submittedId,
  clientSha256: sha256(readFileSync(path.join(pluginRoot, 'lib/client.js'))),
  hostSha256: sha256(readFileSync(path.join(pluginRoot, 'lib/host-api.js'))),
  bridgeSourceSha256: sha256(readFileSync(path.join(pluginRoot, 'src/suitagent-bridge.ts'))),
  adapterSha256: sha256(readFileSync(path.join(suitagentRoot, 'lib/dsh/modules/handoff/adapter.mjs'))),
  methodVersion: result.run.methodVersion, runStatus: result.run.status,
  planHash: seeded.planHash, approvedPlanHash: seeded.approvedPlanHash,
  reviewedHash: seeded.reviewedHash, reportHash: seeded.reportHash,
  manifestPath, manifestSha256: sha256(await readFile(manifestPath)),
  checks: {
    actualSubmitAndStableReturn: true, planFindingsOutputsReturned: true,
    manifestAwaitingOriginalApproval: true, internalNotesAndMaterialsExcluded: true,
    independentSnapshots: true, recordBytesUnchanged: true, unknownSessionRejected: true,
    approvalMethodAbsent: true, methodVersionMatchesCandidate: true,
  },
  limitations: [
    'Run ledger uses an in-memory storage domain; manifest, plan and findings snapshots use real files.',
    'The adapter and Contract Copilot provider run in one Node process. DSH ctx.get registration is a separate host concern.',
    'Synthetic DOCX and records only; no model call, production Profile or customer material.',
  ],
}
await writeFile(outputPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
console.log(`CC-DSH-013-A bridge PASS: ${outputPath}`)
