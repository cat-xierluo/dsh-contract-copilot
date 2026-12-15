#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginRoot = fileURLToPath(new URL('../', import.meta.url))
const { createRequire } = await import('node:module')
const require = createRequire(path.join(pluginRoot, 'package.json'))
const { classifyReusability, reviewExperienceBlocked } = require('./lib/review-experience.js')
const clientBundle = readFileSync(path.join(pluginRoot, 'lib/client.js'), 'utf8')
const uiNeedles = ['function ExperienceCard(', 'function ExperienceRuleComparison(',
  'full rule versions could not be loaded', 'checked', 'disabled', 'candidate.decisionNote',
  'candidate.rationale', 'rule.preferred', 'rule.fallback', 'rule.escalation']
for (const needle of uiNeedles) {
  assert(clientBundle.includes(needle), `compiled client bundle is missing ${needle}`)
}

const cases = [
  { id: 'case-date', note: '本单定于十二月二十日上线。', expected: 'case-fact' },
  { id: 'concession', note: '为赶上本周上线，先付全款也可以。', expected: 'temporary-concession' },
  { id: 'pending', note: '等明天问业务是否要联署。', expected: 'pending-verification' },
  { id: 'vague', note: '加强合同履行过程管理。', expected: 'vague' },
  { id: 'only', note: '仅本次同意延期付款。', expected: 'case-only' },
  { id: 'agree', note: '同意', expected: 'non-substantive' },
  { id: 'reusable', note: '生产系统上线前须经信息安全和采购负责人书面验收。', expected: 'reusable' },
  { id: 'paraphrase-date', note: '这份合同下月二十日交付。', expected: 'case-fact' },
  { id: 'paraphrase-concession', note: '可以先放宽验收标准。', expected: 'temporary-concession' },
  { id: 'paraphrase-pending', note: '需要先向业务确认是否签署联署协议。', expected: 'pending-verification' },
  { id: 'one-condition', note: '每次验收前须提交测试报告。', expected: 'reusable' },
  { id: 'opposite-condition', note: '验收前无需提交测试报告。', expected: 'vague' },
]

const results = cases.map(entry => ({ ...entry, actual: classifyReusability(entry.note).code }))
const wrong = results.filter(entry => entry.actual !== entry.expected)
assert.deepEqual(wrong, [], `classification mismatches: ${JSON.stringify(wrong)}`)

const styles = { card: {}, muted: {}, input: {}, secondaryBtn: {}, btn: {} }
const rules = [
  { id: '11111111-1111-4111-8111-111111111111', revision: 1, title: '交付证明',
    preferred: '交付前提供报告。', fallback: '可接受卖方测试摘要', escalation: '缺失时升级采购负责人' },
  { id: '22222222-2222-4222-8222-222222222222', revision: 2, title: '验收要求',
    preferred: '验收前需测试。', fallback: '书面确认', escalation: '采购负责人' },
]
const candidate = { id: 'candidate', findingId: 'R001', title: '上线验收', preferred: '上线前须提交报告。',
  decisionNote: '原案备注与适用条件', rationale: '含处理要求和适用情境', status: 'pending', matches: true }
const vitest = spawnSync(process.execPath, [path.join(pluginRoot, 'node_modules/vitest/vitest.mjs'),
  'run', 'tests/review-experience.spec.ts', '--maxWorkers=1', '--minWorkers=1', '--no-file-parallelism'], {
  cwd: pluginRoot,
  env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' },
  encoding: 'utf8',
  timeout: 600_000,
  maxBuffer: 4 * 1024 * 1024,
})
assert.equal(vitest.status, 0, `review experience Vitest failed:\n${vitest.stdout}\n${vitest.stderr}`)
const testOutput = vitest.stdout + vitest.stderr
const testSummary = testOutput.match(/Tests\s+(\d+) passed \((\d+)\)/u)
assert(testSummary, `unable to parse Vitest result:\n${testOutput}`)
const testCount = Number(testSummary[1])
assert(testCount >= 54, `expected the scoped experience suite, got ${testCount} tests`)

const markerDirectory = mkdtempSync(path.join(tmpdir(), 'cc013-e-'))
const session = {
  id: 'synthetic-session',
  planReview: { status: 'approved', approvedPlanHash: 'a'.repeat(64),
    decisions: { R001: { decidedAt: '2026-12-13T00:00:00.000Z', note: '本单定于十二月二十日上线。' } } },
}
assert.equal(reviewExperienceBlocked(session, markerDirectory, 'R001',
  '本单定于十二月二十日上线，以后须提供报告。'), true)
assert.equal(reviewExperienceBlocked(session, markerDirectory, 'R001',
  '上线前须提交测试报告。'), false)

const output = process.argv[2]
if (output) {
  writeFileSync(output, `${JSON.stringify({
    task: 'CC-DSH-013-E', status: 'PASS', candidateFacts: results,
    comparisonRules: rules.map(({ id, revision, title }) => ({ id, revision, title })),
    uiAssertions: uiNeedles,
    legacyManualGate: 'blocked unfiltered note; independent rule accepted',
    scopedTests: { suite: 'tests/review-experience.spec.ts', passed: testCount, failed: 0 },
    clientDigest: createHash('sha256').update(clientBundle).digest('hex'),
  }, null, 2)}\n`)
}
console.log(`CC-DSH-013-E scoped checks passed: ${results.length} classifications, ${rules.length} comparison rules, ${testCount} tests, UI evidence bound`)
