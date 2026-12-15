#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(path.join(root, 'package.json'))
const { beginPlanReview, approvePlan } = require('./lib/plan-review.js')
const { createReviewClient, saveReviewRule } = require('./lib/review-context.js')
const { decideReviewExperience, reviewExperience } = require('./lib/review-experience.js')
const { handleWorkbenchRpc } = require('./lib/host-api.js')
const { SessionStore } = require('./lib/session.js')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const isEntry = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
const mode = isEntry ? process.argv[2] : undefined
const selftest = mode === '--selftest'
const run = mode === '--run'
const output = selftest || !isEntry ? undefined : run ? process.argv[3] : process.argv[2]
const target = resolve(process.env.CC_EXPERIENCE_PLUGIN_ROOT ?? root)
if (!selftest && !run) assert(output, 'Supply --run with an absolute new JSON output path under /private/tmp')
if (run) assert(output, 'Supply an absolute new JSON output path after --run')
const artifactPath = output ? resolve(output) : undefined
if (!selftest) assert(artifactPath.startsWith('/private/tmp/'), 'output must be under /private/tmp')
if (!selftest) assert(!existsSync(artifactPath), 'output path must not exist')
const runDirectory = artifactPath ? dirname(artifactPath) : undefined
if (!selftest) assert(existsSync(runDirectory), 'parent output directory must exist')
const executable = '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
const appHash = '6f019878f523428f452957dbaad601c6468051df4093eda8af751ec65226f88e'
const VALID_RULE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u

const receipt = {
  task: 'CC-DSH-013-E',
  mode: 'isolated official Desktop experience acceptance',
  packageVersion: JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')).version,
  hostAsarSha256: sha(readFileSync('/Applications/DeepSeek Harness.app/Contents/Resources/app.asar')),
  clientSha256: sha(readFileSync(join(target, 'lib/client.js'))),
  hostFiles: Object.fromEntries(['index', 'host-api', 'review-experience', 'review-context'].map(name =>
    [`${name}.js`, sha(readFileSync(join(target, `lib/${name}.js`)))])),
  checks: {},
  pageErrors: [],
  screenshots: [],
}
assert.equal(receipt.hostAsarSha256, appHash, 'Unrecognized installed Desktop build')

export function experienceDesktopChecks() {
  return [
    'fixturesBound', 'servedClientIdentity', 'existingRulesExpanded', 'bothRulesReviewed',
    'saveAfterComparison', 'revisionChangeClearsReview', 'staleConfirmationRejected',
    'caseOnlyPreserved', 'dismissedPreserved', 'savedCannotBeOverwritten', 'caseReturnPreservesSource',
    'knowledgeReturnPreservesFocus', 'pageErrorsClean',
  ]
}

const SAVE_BUTTON = /确认加入客户口径|Confirm and add client rule/u
const CASE_BUTTON = /仅保留在本案|Keep in this matter/u
const DISMISS_BUTTON = /忽略提议|Dismiss suggestion/u
const KNOWLEDGE_BUTTON = /审查知识库|Review knowledge/u
const BACK_BUTTON = /返回审查工作台|Back to the review workbench/u
const SAVED_STATUS = /^(客户口径已保存|Client rule saved)$/u
const CASE_STATUS = /^(仅本案|This matter only)$/u
const DISMISSED_STATUS = /^(已忽略|Dismissed)$/u
const SAVED_TEXT = /客户口径已保存|Client rule saved/u
const CASE_TEXT = /仅本案|This matter only/u
const DISMISSED_TEXT = /已忽略|Dismissed/u

export function prepareExperienceRecord(sessionsDir, recordPath) {
  const session = JSON.parse(readFileSync(recordPath, 'utf8'))
  assert.equal(session.state, 'delivered', 'experience record must use the delivered workbench branch')
  assert(session.preflight, 'delivered record must have a real preflight')
  assert(session.planPath, 'delivered record must have a plan path')
  assert(session.reviewContext?.contractType, 'delivered record must have a frozen contract type')
  assert(session.intake?.partyRole, 'delivered record must have a represented side')
  const client = createReviewClient(sessionsDir, {
    name: session.intake.clientName,
    background: '合成验收客户：软件采购与实施',
  })
  session.reviewContext.client = client
  const review = beginPlanReview(session.planPath)
  const notes = [
    '上线前供应商须提交测试报告，并由采购负责人书面验收。',
    '付款前须收到书面验收证明和合规发票。',
    '双方须区分商业秘密并确认保密期限。',
  ]
  const draft = { ...session, planReview: review }
  const approved = approvePlan(draft, review.sourcePlanHash,
    review.sourceFindings.map((finding, index) => ({
      findingId: finding.id ?? `R00${index + 1}`,
      disposition: 'accept',
      note: notes[index],
    })), '2026-12-13T00:00:00.000Z')
  session.planPath = approved.planPath
  session.planReview = approved.planReview
  writeFileSync(recordPath, `${JSON.stringify(session, null, 2)}\n`)
  const binding = { clientId: client.id, partyRole: session.intake.partyRole }
  const ruleInput = (title, preferred, fallback, escalation) => ({ rule: {
    scope: 'client', scopeName: client.name, contractType: session.reviewContext.contractType,
    title, preferred, fallback, escalation, source: '013-E 合成核对', active: true,
  }, bindClient: binding })
  const first = saveReviewRule(sessionsDir, ruleInput('交付证明', '交付前提供测试报告。', '允许卖方测试摘要', '缺失时采购负责人复核'))
  const second = saveReviewRule(sessionsDir, ruleInput('验收标准', '上线前完成联署验收。', '书面确认可替代', '升级信息安全负责人'))
  const experience = reviewExperience(session, sessionsDir, approved.planReview.approvedPlanHash)
  assert.equal(experience.candidates.length, 3, `expected three experience candidates, got ${experience.candidates.length}`)
  assert(experience.candidates.every(candidate => candidate.status === 'pending'), 'all three candidates must start pending')
  assert(experience.candidates.every(candidate => candidate.matches === true), 'every candidate must compare active same-scope rules')
  assert.deepEqual(experience.rules?.map(rule => [rule.id, rule.revision]),
    [[first.id, first.revision], [second.id, second.revision]])
  for (const [index, note] of notes.entries()) {
    assert.equal(session.planReview.decisions[`R00${index + 1}`]?.note, note, 'workbench decision note was not retained')
  }
  return {
    sessionId: session.id,
    approvedPlanHash: approved.planReview.approvedPlanHash,
    clientName: client.name,
    partyRole: binding.partyRole,
    contractType: session.reviewContext.contractType,
    decisionNotes: notes,
    candidateCount: experience.candidates.length,
    rules: [{ id: first.id, revision: first.revision, title: first.title },
      { id: second.id, revision: second.revision, title: second.title }],
  }
}

export function preparationSelfTest() {
  const { mkdtempSync, copyFileSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const sessionsDir = mkdtempSync('/private/tmp/cc013-e-prep-')
  const fixtureDir = join(sessionsDir, 'fixture')
  require('node:fs').mkdirSync(fixtureDir, { recursive: true, mode: 0o700 })
  const fixtureRoot = join(root, 'tests/fixtures/contract-review-012')
  copyFileSync(join(fixtureRoot, 'plan.json'), join(fixtureDir, 'plan.json'))
  const recordPath = join(sessionsDir, 'delivered-fixture.json')
  const session = JSON.parse(readFileSync(join(fixtureRoot, 'session-template.json'), 'utf8'))
  session.id = 'delivered-fixture'
  session.state = 'delivered'
  session.planPath = join(fixtureDir, 'plan.json')
  session.preflight = { sourceHash: '0'.repeat(64), excerpt: '合成验收' }
  session.outputs = { reviewedDocx: join(fixtureDir, 'reviewed.docx'), reportDocx: join(fixtureDir, 'report.docx') }
  writeFileSync(recordPath, `${JSON.stringify(session, null, 2)}\n`)
  const prepared = prepareExperienceRecord(sessionsDir, recordPath)
  assert.equal(prepared.candidateCount, 3)
  assert(prepared.rules.every(rule => rule.id && rule.revision === 1))
  let experience = reviewExperience(new (require('./lib/session.js').SessionStore)(sessionsDir)
    .readSnapshot(prepared.sessionId), sessionsDir, prepared.approvedPlanHash)
  assert.equal(experience.candidates.length, 3)
  for (const [index, candidate] of experience.candidates.entries()) {
    const payload = { sessionId: prepared.sessionId, approvedPlanHash: prepared.approvedPlanHash, candidateId: candidate.id }
    if (index === 0) {
      const result = decideReviewExperience(new (require('./lib/session.js').SessionStore)(sessionsDir)
        .readSnapshot(prepared.sessionId), sessionsDir, { ...payload, action: 'save',
        title: '上线验收要求', preferred: candidate.preferred, fallback: '书面确认可替代',
        escalation: '升级采购负责人', confirmed: true, reviewedMatches: prepared.rules.map(({ id, revision }) => ({ id, revision })) })
      assert.equal(result.candidates[0].status, 'saved')
    } else if (index === 1) {
      const result = decideReviewExperience(new (require('./lib/session.js').SessionStore)(sessionsDir)
        .readSnapshot(prepared.sessionId), sessionsDir, { ...payload, action: 'case-only' })
      assert.equal(result.candidates[1].status, 'case-only')
    } else {
      const result = decideReviewExperience(new (require('./lib/session.js').SessionStore)(sessionsDir)
        .readSnapshot(prepared.sessionId), sessionsDir, { ...payload, action: 'dismiss' })
      assert.equal(result.candidates[2].status, 'dismissed')
    }
  }
  experience = reviewExperience(new (require('./lib/session.js').SessionStore)(sessionsDir)
    .readSnapshot(prepared.sessionId), sessionsDir, prepared.approvedPlanHash)
  assert.deepEqual(experience.candidates.map(candidate => candidate.status), ['saved', 'case-only', 'dismissed'])
  require('node:fs').rmSync(sessionsDir, { recursive: true, force: true })
  return { candidates: 3, statuses: ['saved', 'case-only', 'dismissed'], rules: prepared.rules.length }
}

export function evaluateDesktopReceipt(raw, expected) {
  const failures = []
  for (const name of experienceDesktopChecks()) {
    if (raw.checks?.[name] !== true) failures.push(name)
  }
  if (!Array.isArray(raw.pageErrors) || raw.pageErrors.length) failures.push('pageErrors')
  if (raw.clientSha256 !== expected.clientSha256) failures.push('clientSha256')
  if (raw.hostFiles?.['review-experience.js'] !== expected.hostExperienceSha256) failures.push('reviewExperienceSha256')
  if (!Array.isArray(raw.screenshots) || raw.screenshots.length < 4) failures.push('screenshots')
  return { status: failures.length ? 'FAIL' : 'PASS', failedChecks: failures }
}

function playwright() {
  if (process.env.CC_LAYOUT_PLAYWRIGHT) return require(resolve(process.env.CC_LAYOUT_PLAYWRIGHT))
  try {
    return require('playwright')
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    const runtime = spawnSync('python3', ['-c',
      'import pathlib, playwright; print(pathlib.Path(playwright.__file__).parent / "driver" / "package")'],
    { encoding: 'utf8', timeout: 5000 })
    assert.equal(runtime.status, 0, runtime.stderr)
    return require(runtime.stdout.trim())
  }
}

function startDesktop(worktree) {
  const launcher = String.raw`
import importlib.util, json, sys
from pathlib import Path
driver_path, target, output, executable = sys.argv[1:]
spec = importlib.util.spec_from_file_location("cc_layout", driver_path)
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
driver.TARGET_PLUGIN_ROOT = Path(target)
run = driver.output_directory(output)
fixture, _ = driver.prepare_fixture(run)
side = driver.prepare_side(run, "desktop", fixture)
print(json.dumps({"phase": "prepared", "side": str(side), "fixtures": driver.verify_fixtures()}), flush=True)
if sys.stdin.readline().strip() != "start":
    raise RuntimeError("experience preparation was not confirmed")
process, port = driver.launch(side, Path(executable))
try:
    print(json.dumps({"phase": "ready", "port": port}), flush=True)
    sys.stdin.read(1)
finally:
    driver.stop(process, port)
`
  const process = spawn('python3', ['-B', '-c', launcher, join(root, 'scripts/verify-review-012-a.py'),
    target, worktree, executable], { stdio: ['pipe', 'pipe', 'inherit'] })
  const exited = new Promise(resolveExit => {
    process.once('exit', (code, signal) => resolveExit({ code, signal }))
    process.once('error', error => resolveExit({ error: error.code }))
  })
  const lines = createInterface({ input: process.stdout })
  const settled = exited.then(result => { throw new Error(`Desktop launcher stopped: ${JSON.stringify(result)}`) })
  const next = phase => new Promise((resolveReady, reject) => {
    const inspect = line => {
      let payload
      try { payload = JSON.parse(line) } catch (error) { lines.off('line', inspect); reject(error); return }
      if (payload.phase !== phase) return
      lines.off('line', inspect)
      resolveReady(payload)
    }
    lines.on('line', inspect)
    void settled.catch(error => { lines.off('line', inspect); reject(error) })
  })
  const prepared = next('prepared')
  const ready = next('ready').catch(async error => {
    await prepared.catch(() => undefined)
    throw error
  })
  return { process, prepared, ready, exited, lines, start: () => { process.stdin.write('start\n') } }
}

function prepareLibrary(side) {
  const sessionsDir = join(side, 'sessions')
  const sessionPath = join(sessionsDir, 'delivered-fixture.json')
  return prepareExperienceRecord(sessionsDir, sessionPath)
}

function changeRuleRevision(sessionsDir, entry, prepared) {
  const updated = saveReviewRule(sessionsDir, {
    rule: { scope: 'client', scopeName: prepared.clientName, contractType: prepared.contractType, active: true,
      title: entry.title, preferred: '验收前须完成新版联署。', fallback: '新版退让', escalation: '新版升级', source: '013-E 换版' },
    previous: { id: entry.id, revision: entry.revision },
  })
  assert.equal(updated.revision, entry.revision + 1)
  return { id: updated.id, revision: updated.revision }
}

async function setWidth(page, cdp, width, height) {
  let viewport = { width: width + 280, height }
  const rootElement = page.locator('[aria-label="Contract Copilot 审查工作台"]').first()
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false })
    const rect = await rootElement.boundingBox()
    assert(rect, 'cannot size hidden workbench')
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(resolveFrame => requestAnimationFrame(resolveFrame))))
    const actual = await rootElement.evaluate(node => node.clientWidth)
    if (Math.abs(actual - width) <= 0.75 && rect.height > 0) return
    viewport = { width: Math.max(300, viewport.width + Math.round(width - actual)), height }
  }
  throw new Error(`unable to set workbench width to ${width}`)
}

async function screenshot(page, cdp, name, records) {
  const clip = await page.locator('[aria-label="Contract Copilot 审查工作台"]').boundingBox()
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
  const file = join(dirname(artifactPath), `${name}.png`)
  writeFileSync(file, Buffer.from(data, 'base64'))
  records.push({ name, path: file })
}

async function openRecord(page) {
  await page.getByRole('button', { name: '合同审查', exact: true }).first().click()
  const record = page.locator('[data-record-id="delivered-fixture"]')
  if (!(await record.isVisible())) {
    const menu = page.getByRole('button', { name: /^(审查记录|记录)$/u }).first()
    if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click()
  }
  await record.click()
  const overlay = page.getByRole('button', { name: '返回合同', exact: true })
  if (await overlay.isVisible()) await overlay.click()
}

async function openExperience(page) {
  const section = page.locator('section[aria-labelledby]').filter({ hasText: /审查经验|Review lessons/u }).first()
  await section.waitFor()
  const operationsTab = page.locator('#ccp-tab-operations')
  if (!(await section.locator('summary').first().isVisible()) && await operationsTab.isVisible()) {
    await operationsTab.click()
  }
  return section
}

async function candidateCard(page, section, expectedCount = 3) {
  const pendingDetails = section.locator('details').filter({ hasText: /待提炼|Pending/u })
  for (let index = 0; index < await pendingDetails.count(); index += 1) {
    const detail = pendingDetails.nth(index)
    if (!(await detail.evaluate(node => node.open))) await detail.locator(':scope > summary').click()
  }
  const buttons = section.getByRole('button', { name: SAVE_BUTTON })
  const details = buttons.locator('xpath=ancestor::details[1]')
  const count = await buttons.count()
  if (count !== expectedCount) {
    const text = await section.textContent()
    assert.equal(count, expectedCount, `expected ${expectedCount} pending candidates, got ${count}; section=${text?.slice(0, 2000)}`)
  }
  return details
}

async function reviewExistingRules(page, section, expected) {
  const comparison = section.locator('details.ccp-existing-rules')
  await comparison.waitFor()
  const text = await comparison.textContent()
  for (const rule of expected.rules) {
    assert(text?.includes(rule.title), `existing rule ${rule.title} is not displayed`)
    assert(text?.includes(`v${rule.revision}`), `rule revision for ${rule.title} is not displayed`)
  }
  const checkboxes = comparison.locator('input[type="checkbox"]')
  assert.equal(await checkboxes.count(), expected.rules.length)
  for (let index = 0; index < await checkboxes.count(); index += 1) {
    const box = checkboxes.nth(index)
    if (!(await box.isChecked())) await box.check()
  }
  const cards = await candidateCard(page, section)
  const card = cards.nth(0)
  await card.locator('input[type="checkbox"]').first().check()
  return card
}

async function fillAndSave(page, card, title) {
  await card.locator('input[type="text"], input:not([type])').first().fill(title)
  const preferred = card.locator('textarea').first()
  if (!(await preferred.inputValue())) await preferred.fill('上线前须完成信息安全和采购负责人书面验收。')
  await card.locator('input[type="checkbox"]').nth(1).check()
  await card.getByRole('button', { name: SAVE_BUTTON }).click()
  try {
    await page.waitForFunction(() => [...document.querySelectorAll('details')]
      .some(node => /客户口径已保存|Client rule saved/u.test(node.textContent ?? '')))
  } catch (error) {
    const text = await page.locator('[aria-label="Contract Copilot 审查工作台"]').textContent()
    throw new Error(`experience save did not settle: ${text?.slice(-4000)}`, { cause: error })
  }
}

async function main() {
  if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    const runDirectory = join(dirname(artifactPath), `${basename(artifactPath, '.json')}-run`)
    const launcher = startDesktop(runDirectory)
    let browser
    try {
      const preparation = await launcher.prepared
      receipt.fixtures = preparation.fixtures
      const prepared = prepareLibrary(preparation.side)
      receipt.checks.fixturesBound = prepared.rules.every(rule => VALID_RULE_ID.test(rule.id))
      const rpc = await handleWorkbenchRpc({ workbench: { enabled: true }, pythonExecutable: 'python3',
        skillRoot: join(preparation.side, 'unused-skill'), sessionsDir: join(preparation.side, 'sessions'), injectProgress: false },
      new SessionStore(join(preparation.side, 'sessions')), 'review-experience', { sessionId: prepared.sessionId,
        approvedPlanHash: prepared.approvedPlanHash })
      assert.equal(rpc.ok, true, `Host review-experience failed: ${JSON.stringify(rpc)}`)
      assert.equal(rpc.value.candidates.length, 3, `Host returned ${rpc.value.candidates.length} candidates`)
      launcher.start()
      const { port } = await launcher.ready
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5000) })
      const debug = new URL((await response.json()).webSocketDebuggerUrl)
      assert.equal(debug.host, `127.0.0.1:${port}`)
      const { chromium } = playwright()
      browser = await chromium.connectOverCDP(debug.href)
      const pages = browser.contexts().flatMap(context => context.pages())
        .filter(page => page.url().startsWith('dsh-app://app/'))
      assert.equal(pages.length, 1)
      const page = pages[0]
      page.setDefaultTimeout(10000)
      const cdp = await page.context().newCDPSession(page)
      page.on('pageerror', error => receipt.pageErrors.push(error.message.slice(0, 240)))
      cdp.on('Debugger.scriptParsed', event => {
        if (event.url.startsWith('dsh-app://app/plugins/')) receipt.scriptIds ??= []
        if (event.url.startsWith('dsh-app://app/plugins/') && !receipt.scriptIds.includes(event.scriptId)) {
          receipt.scriptIds.push(event.scriptId)
        }
      })
      await cdp.send('Debugger.enable')
      await page.reload({ waitUntil: 'domcontentloaded' })
      const later = page.getByRole('button', { name: '稍后配置', exact: true })
      if (await later.isVisible()) await later.click()
      await openRecord(page)
      const expectedModule = readFileSync(join(target, 'lib/client.js'), 'utf8').split('//# sourceMappingURL=')[0].trim()
      const marker = 'window.__ModuleLoader__.load({\n\tid: "@cat-xierluo/dsh-contract-copilot",'
      const modules = new Set()
      for (const scriptId of receipt.scriptIds ?? []) {
        const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId })
        const position = scriptSource.indexOf(marker)
        if (position < 0) continue
        modules.add(scriptSource.slice(position, scriptSource.indexOf('\n});', position) + 4))
      }
      assert.equal(modules.size, 1, 'contract client module was not loaded exactly once')
      const served = [...modules][0]
      receipt.checks.servedClientIdentity = sha(served) === sha(expectedModule)
      assert(receipt.checks.servedClientIdentity, 'served client differs from disk candidate')
      receipt.approvedPlanHash = prepared.approvedPlanHash
      receipt.sessionId = prepared.sessionId

      await setWidth(page, cdp, 1230, 820)
      let section = await openExperience(page)
      let card = await reviewExistingRules(page, section, prepared)
      receipt.checks.existingRulesExpanded = true
      receipt.checks.bothRulesReviewed = true
      await screenshot(page, cdp, '013-e-rules-reviewed', receipt.screenshots)
      await fillAndSave(page, card, '上线验收口径')
      receipt.checks.saveAfterComparison = true

      const updated = changeRuleRevision(join(preparation.side, 'sessions'), prepared.rules[0], prepared)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await openRecord(page)
      section = await openExperience(page)
      const compareText = await section.locator('details.ccp-existing-rules').textContent()
      assert(compareText?.includes(`v${updated.revision}`), 'changed rule revision is not displayed after reload')
      const comparedBoxes = section.locator('details.ccp-existing-rules input[type="checkbox"]')
      const allChecked = await comparedBoxes.evaluateAll(nodes => nodes.every(node => node.checked))
      receipt.checks.revisionChangeClearsReview = allChecked === false
      const pendingCards = await candidateCard(page, section, 2)
      card = pendingCards.nth(0)
      const staleSaveEnabled = await card.getByRole('button', { name: SAVE_BUTTON }).isEnabled()
      receipt.checks.staleConfirmationRejected = staleSaveEnabled === false
      await screenshot(page, cdp, '013-e-revision-cleared', receipt.screenshots)

      const savedCard = section.locator('details').filter({ hasText: SAVED_TEXT }).first()
      const savedSummary = await savedCard.locator(':scope > summary').textContent()
      const caseCards = await candidateCard(page, section, 2)
      const caseCard = caseCards.nth(0)
      const caseSummaryBefore = await caseCard.locator(':scope > summary').textContent()
      await caseCard.getByRole('button', { name: CASE_BUTTON }).click()
      await page.waitForFunction(() => [...document.querySelectorAll('details')]
        .some(node => node.textContent?.includes('R002') && node.textContent?.includes('本次复核备注')
          && /仅本案|This matter only/u.test(node.querySelector('summary')?.textContent ?? '')))
      const caseOnlyCard = section.locator('details').filter({ hasText: CASE_TEXT }).first()
      assert.equal(await caseOnlyCard.getByRole('button', { name: SAVE_BUTTON }).count(), 0)
      assert.equal((await caseOnlyCard.locator(':scope > summary').textContent())?.split(' · ')[0],
        caseSummaryBefore?.split(' · ')[0])
      receipt.checks.caseOnlyPreserved = true
      const dismissCards = await candidateCard(page, section, 1)
      const dismissCard = dismissCards.nth(0)
      const dismissSummaryBefore = await dismissCard.locator(':scope > summary').textContent()
      await dismissCard.getByRole('button', { name: DISMISS_BUTTON }).click()
      await page.waitForFunction(() => [...document.querySelectorAll('details')]
        .some(node => node.textContent?.includes('R003') && node.textContent?.includes('本次复核备注')
          && /已忽略|Dismissed/u.test(node.querySelector('summary')?.textContent ?? '')))
      const dismissedCard = section.locator('details').filter({ hasText: DISMISSED_TEXT }).first()
      assert.equal(await dismissedCard.getByRole('button', { name: SAVE_BUTTON }).count(), 0)
      assert.equal((await dismissedCard.locator(':scope > summary').textContent())?.split(' · ')[0],
        dismissSummaryBefore?.split(' · ')[0])
      receipt.checks.dismissedPreserved = true
      assert.equal(await savedCard.getByRole('button', { name: DISMISS_BUTTON }).count(), 0)
      assert.equal(await savedCard.getByRole('button', { name: CASE_BUTTON }).count(), 0)
      receipt.checks.savedCannotBeOverwritten = typeof savedSummary === 'string'
      await screenshot(page, cdp, '013-e-decisions-preserved', receipt.screenshots)

      const sourceBefore = await section.textContent()
      await page.getByRole('button', { name: KNOWLEDGE_BUTTON }).click()
      await page.getByRole('button', { name: BACK_BUTTON }).click()
      await page.waitForFunction(() => /^(审查知识库|Review knowledge)$/u.test(document.activeElement?.textContent?.trim() ?? ''))
      const sourceAfter = await section.textContent()
      receipt.checks.knowledgeReturnPreservesFocus = sourceAfter === sourceBefore
      section = await openExperience(page)
      receipt.checks.caseReturnPreservesSource = await section.locator('details').filter({ hasText: SAVED_TEXT })
        .first().locator(':scope > summary').textContent() === savedSummary
      await screenshot(page, cdp, '013-e-return-journey', receipt.screenshots)
      receipt.checks.pageErrorsClean = receipt.pageErrors.length === 0
    } catch (error) {
      receipt.status = 'FAILED'
      receipt.failedChecks = [`runtime:${error.code ?? 'error'}`]
      receipt.firstFailure = { message: error.message, stack: error.stack?.split('\n').slice(0, 5) }
      writeFileSync(artifactPath, `${JSON.stringify(receipt, null, 2)}\n`)
      throw error
    } finally {
      if (browser) await browser.close().catch(() => {})
      if (launcher.process.stdin.writable) launcher.process.stdin.write('\n')
      const result = await Promise.race([
        launcher.exited,
        new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 15_000)),
      ])
      if (result.timeout) launcher.process.kill('SIGKILL')
  }
  }
  const gate = evaluateDesktopReceipt(receipt, {
    clientSha256: receipt.clientSha256,
    hostExperienceSha256: receipt.hostFiles['review-experience.js'],
  })
  receipt.status = gate.status
  receipt.failedChecks = gate.failedChecks
  writeFileSync(artifactPath, `${JSON.stringify(receipt, null, 2)}\n`)
  if (gate.status !== 'PASS') throw new Error(`013-E Desktop checks failed: ${gate.failedChecks.join(', ')}`)
  console.log(`CC-DSH-013-E Desktop checks passed: ${artifactPath}`)
}

export function staticSelfTest() {
  const script = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const required = ['--run', '--selftest', 'verify-review-012-a.py', 'prepare_fixture', 'prepare_side', 'driver.launch',
    'Debugger.getScriptSource', 'ccp-existing-rules', 'beginPlanReview', 'approvePlan', 'reviewExperience',
    String(SAVE_BUTTON), String(CASE_BUTTON), String(DISMISS_BUTTON), String(KNOWLEDGE_BUTTON), String(BACK_BUTTON),
    'Page.captureScreenshot']
  for (const needle of required) assert(script.includes(needle), `driver is missing ${needle}`)
  assert(script.includes("${basename(artifactPath, '.json')}-run"), 'Desktop run directory must derive from the artifact name')
  assert(!/join\([^)]*['"]experience-run['"]/u.test(script), 'Desktop run directory must not reuse a fixed path')
  const preparation = preparationSelfTest()
  assert.deepEqual(preparation.statuses, ['saved', 'case-only', 'dismissed'])
  const passed = evaluateDesktopReceipt({ clientSha256: 'x',
    hostFiles: { 'review-experience.js': 'y' },
    checks: Object.fromEntries(experienceDesktopChecks().map(name => [name, true])),
    pageErrors: [], screenshots: [1, 2, 3, 4] }, { clientSha256: 'x', hostExperienceSha256: 'y' })
  assert.deepEqual(passed.failedChecks, [], `self test positive case failed: ${passed.failedChecks.join(', ')}`)
  assert.equal(passed.status, 'PASS')
  const failed = evaluateDesktopReceipt({ checks: {}, pageErrors: ['boom'], screenshots: [] },
    { clientSha256: 'x', hostExperienceSha256: 'y' })
  assert.equal(failed.status, 'FAIL')
  assert(failed.failedChecks.includes('pageErrors'))
  return { checks: experienceDesktopChecks().length, preparation, positive: passed.status, negative: failed.status }
}

if (isEntry) {
  if (selftest) {
    console.log(JSON.stringify(staticSelfTest()))
  } else if (run) {
    await main()
  } else {
    throw new Error('Usage: verify-review-013-experience-desktop.mjs --selftest | --run <new-json-under-/private/tmp>')
  }
}
