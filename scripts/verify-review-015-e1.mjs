#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve, isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { prepareCandidate } from './verify-review-015-candidate.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(root, 'package.json'))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const contract = '[aria-label="Contract Copilot 审查工作台"]'
const reader = '[data-review-word-engine]'
const expectedSelection = '乙方负责软件交付'
const risks = [
  { id: 'R002', text: '尾款在书面验收通过' },
  { id: 'R003', text: '区分商业秘密和其他保密' },
  { id: 'R001', text: '涉及生产环境上线的项目' },
]

export function checkSelection(sample) {
  if (!sample || typeof sample.text !== 'string' || typeof sample.anchorInBody !== 'boolean'
    || typeof sample.focusInBody !== 'boolean' || typeof sample.anchorInComment !== 'boolean'
    || typeof sample.focusInComment !== 'boolean') return null
  return sample.text === expectedSelection && sample.anchorInBody && sample.focusInBody
    && !sample.anchorInComment && !sample.focusInComment
}

export function checkLocation(sample, risk) {
  if (!sample || !risk || !Array.isArray(sample.hits) || typeof sample.selected !== 'string'
    || typeof sample.decisionFinding !== 'string' || typeof sample.documentVariant !== 'string') return null
  return sample.selected === risk.id && sample.decisionFinding === risk.id && sample.documentVariant === 'draft'
    && sample.hits.length === 1 && sample.hits[0].text.replace(/\s+/gu, '').includes(risk.text.replace(/\s+/gu, ''))
    && sample.hits[0].paper === true && sample.hits[0].visible === true
    && sample.hits[0].hit === true && sample.hits[0].inComment === false
    && (sample.mode !== 'flow' || (sample.hits[0].clauseId === risk.id && sample.hits[0].highlighted === true))
}

export function checkSearch(sample) {
  if (!sample || typeof sample.query !== 'string' || !Array.isArray(sample.results)
    || !Array.isArray(sample.pagesVisited) || typeof sample.usedPluginSearch !== 'boolean') return null
  return sample.usedPluginSearch && sample.query.length > 0 && sample.results.length >= 2
    && sample.results.every(result => result.includes(sample.query))
    && new Set(sample.pagesVisited).size >= 2
}

export function checkPageJump(sample) {
  if (!sample || !Number.isInteger(sample.requested) || typeof sample.topPage !== 'string') return null
  return sample.requested === 2 && sample.topPage === '1'
}

export function checkDisabledChoices(sample) {
  if (!sample || typeof sample.before !== 'string' || typeof sample.after !== 'string'
    || !Array.isArray(sample.buttons) || typeof sample.draftKept !== 'boolean') return null
  return sample.before === sample.after && sample.buttons.length === 4
    && sample.buttons.every(button => button.disabled === true)
    && sample.draftKept === true
}

export function checkRecovery(sample) {
  if (!sample || !Number.isInteger(sample.hits) || sample.hits === 0) return null
  return sample.failureShown === true && sample.retryAvailable === true && sample.flowAvailable === true
    && sample.retried === true && sample.secondFailure === true && sample.continuous === true
}

export function checkModules(modules) {
  if (!Array.isArray(modules) || modules.length === 0 || !modules.some(module => module.name === 'index.js')) return null
  if (modules.some(module => !module.sha256 || !module.expectedSha256)) return null
  return modules.every(module => module.sha256 === module.expectedSha256)
}

export const requiredChecks = [
  'identity', 'loadedModules', 'selection', 'copy', 'search', 'pageJump', 'wideR002', 'wideR003', 'wideR001',
  'mediumR002', 'mediumR003', 'mediumR001', 'narrowR002', 'narrowR003', 'narrowR001',
  'comment0', 'compactCommentMarks', 'unlinkedBlocked', 'unlinkedReturn', 'ambiguousBlocked', 'ambiguousReturn', 'sourceLocation', 'sourceReturn',
  'recordReturn', 'wasmRecovery', 'badDocxRecovery', 'requestsObserved', 'noFailures',
]

export function evaluateE1(receipt) {
  const failed = []
  const missing = []
  for (const key of requiredChecks) {
    if (receipt?.checks?.[key] === true) continue
    if (receipt?.checks?.[key] === false) failed.push(key)
    else missing.push(key)
  }
  const first = receipt?.events?.find(event => event.status === false || event.status === null)
  if (receipt?.driverError) return { verdict: 'DRIVER_ERROR', failed, missing, firstFailure: first ?? { check: 'driver', detail: receipt.driverError } }
  if (failed.length) return { verdict: 'FAIL', failed, missing, firstFailure: first ?? { check: failed[0], status: false } }
  if (missing.length) return { verdict: 'NOT_VERIFIED', failed, missing, firstFailure: first ?? { check: missing[0], status: null } }
  return { verdict: 'PASS', failed, missing, firstFailure: null }
}

function playwright() {
  if (process.env.CC_LAYOUT_PLAYWRIGHT) return require(process.env.CC_LAYOUT_PLAYWRIGHT)
  try { return require('playwright') } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    const result = spawnSync('python3', ['-c', 'import pathlib, playwright; print(pathlib.Path(playwright.__file__).parent / "driver" / "package")'], { encoding: 'utf8', timeout: 5000 })
    if (result.status !== 0) throw new Error(`playwright unavailable: ${result.stderr}`)
    return require(result.stdout.trim())
  }
}

function launch(target, output, executable) {
  const code = String.raw`
import importlib.util, json, sys
from pathlib import Path
driver_path, target, output, executable = sys.argv[1:]
spec = importlib.util.spec_from_file_location("cc_e1", driver_path)
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
driver.TARGET_PLUGIN_ROOT = Path(target)
run = driver.output_directory(output)
fixture, _ = driver.prepare_fixture(run, comment_matrix=True)
side = driver.prepare_side(run, "desktop", fixture)
delivered_path = side / "sessions" / "delivered-fixture.json"
delivered = json.loads(delivered_path.read_text())
delivered["outputs"]["hashes"]["reviewed"] = driver.sha(fixture / "reviewed.docx")
delivered_path.write_text(json.dumps(delivered, ensure_ascii=False, indent=2) + "\n")
process, port = driver.launch(side, Path(executable))
try:
    print(json.dumps({"port": port, "fixtures": driver.verify_fixtures(), "reviewedSha256": driver.sha(fixture / "reviewed.docx")}), flush=True)
    sys.stdin.read(1)
finally:
    driver.stop(process, port)
`
  const child = spawn('python3', ['-B', '-c', code, join(root, 'scripts/verify-review-012-a.py'), target, output, executable], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })
  const exited = new Promise(done => {
    child.once('exit', (code, signal) => done({ code, signal }))
    child.once('error', error => done({ error: error.message }))
  })
  const ready = new Promise((done, reject) => {
    lines.once('line', line => { try { done(JSON.parse(line)) } catch (error) { reject(error) } })
    void exited.then(result => reject(new Error(`Desktop launcher exited: ${JSON.stringify(result)}`)))
  })
  return { child, lines, exited, ready }
}

async function setWidth(page, cdp, width, height) {
  let viewportWidth = width + 280
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewportWidth, height, deviceScaleFactor: 1, mobile: false })
    await page.evaluate(() => document.fonts.ready)
    const actual = await page.locator(contract).evaluate(node => node.clientWidth)
    if (Math.abs(actual - width) <= 1) return actual
    viewportWidth = Math.max(300, viewportWidth + Math.round(width - actual))
  }
  throw new Error(`could not size workbench to ${width}px`)
}

async function openRecord(page, id, waitReader = true) {
  if (!(await page.locator(contract).isVisible())) await page.getByRole('button', { name: '合同审查', exact: true }).first().click()
  const record = page.locator(`[data-record-id="${id}"]`)
  if (!(await record.isVisible())) {
    const toggle = page.locator(`${contract} .ccp-head`).getByRole('button', { name: /^(审查记录|记录)$/u }).first()
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  }
  await record.waitFor({ state: 'visible' })
  await record.click()
  const back = page.getByRole('button', { name: '返回合同', exact: true })
  if (await back.isVisible()) await back.click()
  if (waitReader) await page.locator(`${reader} [data-docx-page-surface]`).first().waitFor({ timeout: 30000 })
}

async function pick(page, id) {
  const tab = page.locator('#ccp-tab-operations')
  if (await tab.isVisible() && await tab.getAttribute('aria-selected') !== 'true') await tab.click()
  const index = page.locator(`.ccp-index [data-item="${id}"]:visible`)
  if (await index.isVisible()) await index.click()
  else await page.locator('.ccp-picker select:visible').selectOption(id)
  await page.locator(`.ccp-detail[data-review-finding="${id}"]:visible`).waitFor()
}

async function snapshot(page) {
  return page.locator(contract).evaluate(rootElement => {
    const root = [...rootElement.querySelectorAll('[data-review-word-engine], [data-review-scroll]:has(.ccp-docx-word)')]
      .find(node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')
    const viewport = root?.getBoundingClientRect()
    const chosen = rootElement.querySelector('.ccp-detail[data-review-finding]')
    // The disposition grid is a sibling of the detail body inside the desk.
    const choices = [...rootElement.querySelectorAll('.ccp-desk .ccp-choice')]
    const desk = rootElement.querySelector('.ccp-desk')
    const mode = root?.matches('[data-review-word-engine]') ? 'engine' : 'flow'
    const selector = mode === 'engine' ? '[data-cc-flash]' : '[data-current-clause]'
    const hits = [...(root?.querySelectorAll(selector) ?? [])].map(node => {
      const rect = node.getBoundingClientRect()
      const x = (Math.max(rect.left, viewport.left) + Math.min(rect.right, viewport.right)) / 2
      const y = (Math.max(rect.top, viewport.top) + Math.min(rect.bottom, viewport.bottom)) / 2
      return {
        text: node.textContent.trim(), paper: mode === 'flow' || Boolean(node.closest('[data-docx-page-surface]')),
        inComment: Boolean(node.closest('[data-review-comment-card], [data-review-comments], [role="toolbar"]')),
        visible: rect.width > 0 && rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom,
        hit: node.contains(document.elementFromPoint(x, y)),
        page: node.closest('[data-docx-page-wrapper]')?.getAttribute('data-docx-page-index') ?? null,
        clauseId: node.getAttribute('data-current-clause'),
        highlighted: mode === 'flow' && (getComputedStyle(node).outlineStyle !== 'none'
          || getComputedStyle(node).backgroundColor !== 'rgba(0, 0, 0, 0)'),
      }
    })
    const region = root?.closest('[data-document-reader][aria-label]')
    return { mode, selected: chosen?.dataset.reviewFinding ?? '',
      decisionFinding: rootElement.querySelector('[data-review-decision-target]')?.getAttribute('data-review-decision-target') ?? '',
      documentVariant: region?.getAttribute('aria-label') === '待复核修订稿' ? 'draft' : region?.getAttribute('aria-label') ?? '',
      scroll: root?.scrollTop ?? null, hits,
      buttons: choices.map(node => ({ disabled: node.disabled, text: node.textContent.trim() })),
      draft: {
        pressed: choices.filter(node => node.getAttribute('aria-pressed') === 'true').map(node => node.textContent.trim()),
        severity: desk?.querySelector('select[aria-label$="风险等级"]')?.value ?? null,
        note: desk?.querySelector('textarea[aria-label$="律师备注"]')?.value ?? null,
      },
      notice: rootElement.querySelector('.ccp-notice')?.textContent
        ?? rootElement.querySelector('.ccp-caution[role="status"]')?.textContent ?? null,
      engineFailure: Boolean(rootElement.querySelector('[data-review-engine-failure]')) }
  })
}

async function dragExact(page) {
  const endpoints = await page.locator(`${reader} [data-docx-page-surface]`).first().evaluate(surface => {
    const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const start = text.data.indexOf('乙方负责软件交付')
      if (start < 0 || text.parentElement.closest('[data-review-comment-card]')) continue
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, start + '乙方负责软件交付'.length)
      const rect = range.getBoundingClientRect()
      return { x: rect.left + 1, endX: rect.right - 1, y: rect.top + rect.height / 2 }
    }
    return null
  })
  if (!endpoints) return null
  await page.mouse.move(endpoints.x, endpoints.y)
  await page.mouse.down()
  await page.mouse.move(endpoints.endX, endpoints.y, { steps: 24 })
  await page.mouse.up()
  return page.evaluate(() => {
    const selection = getSelection()
    const parent = node => node?.nodeType === 3 ? node.parentElement : node
    const anchor = parent(selection?.anchorNode)
    const focus = parent(selection?.focusNode)
    return { text: selection?.toString() ?? '',
      anchorInBody: Boolean(anchor?.closest('[data-docx-page-body]') && anchor?.closest('[data-docx-page-surface]')),
      focusInBody: Boolean(focus?.closest('[data-docx-page-body]') && focus?.closest('[data-docx-page-surface]')),
      anchorInComment: Boolean(anchor?.closest('[data-review-comment-card], [data-review-comments]')),
      focusInComment: Boolean(focus?.closest('[data-review-comment-card], [data-review-comments]')) }
  })
}

async function exercisePageJump(page) {
  const input = page.getByRole('spinbutton', { name: '页码', exact: true })
  if (!(await input.isVisible())) return null
  const topPage = () => page.locator(reader).evaluate(root => {
    const bounds = root.getBoundingClientRect()
    const pages = [...root.querySelectorAll('[data-docx-page-wrapper][data-docx-page-index]')]
      .map(node => ({ index: node.getAttribute('data-docx-page-index'), top: node.getBoundingClientRect().top }))
      .filter(item => item.top < bounds.bottom)
      .sort((a, b) => b.top - a.top)
    return pages[0]?.index ?? null
  })
  await input.fill('2')
  await page.getByRole('button', { name: '跳转', exact: true }).click()
  // Page 2 is index 1; the bisecting mount may need a moment to land.
  await page.waitForFunction(selector => {
    const root = document.querySelector(selector)
    if (!root) return false
    const bounds = root.getBoundingClientRect()
    const pages = [...root.querySelectorAll('[data-docx-page-wrapper][data-docx-page-index]')]
      .map(node => ({ index: node.getAttribute('data-docx-page-index'), top: node.getBoundingClientRect().top }))
      .filter(item => item.top < bounds.bottom)
      .sort((a, b) => b.top - a.top)
    return pages[0]?.index === '1'
  }, reader, { timeout: 6000 }).catch(() => undefined)
  return { requested: 2, topPage: await topPage() }
}

async function exerciseSearch(page) {
  const input = page.getByRole('searchbox', { name: '查找正文', exact: true })
  if (!(await input.isVisible())) return null
  await input.fill('附件记录')
  const sample = { query: '附件记录', usedPluginSearch: true, results: [], pagesVisited: [], statuses: [] }
  for (let index = 0; index < 30; index += 1) {
    await page.locator(`${reader} [data-cc-flash]`).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined)
    await page.getByRole('button', { name: '查找下一处', exact: true }).click()
    await page.locator('[data-review-search-status]').waitFor()
    const flash = page.locator(`${reader} [data-cc-flash]`).first()
    await flash.waitFor({ state: 'visible', timeout: 5000 })
    const hit = await flash.evaluate(node => ({
      text: node.textContent.trim(),
      page: node.closest('[data-docx-page-wrapper]')?.getAttribute('data-docx-page-index') ?? null,
      inPaper: Boolean(node.closest('[data-docx-page-surface]')),
      inComment: Boolean(node.closest('[data-review-comment-card], [data-review-comments]')),
    }))
    const status = await page.locator('[data-review-search-status]').textContent()
    sample.statuses.push(status)
    if (!hit.inPaper || hit.inComment || hit.page === null) return { ...sample, invalidHit: hit }
    sample.results.push(hit.text)
    sample.pagesVisited.push(hit.page)
    if (new Set(sample.pagesVisited).size >= 2) break
  }
  return sample
}

async function reopenForFault(page, pattern, payload, toggleFault) {
  let hits = 0
  const intercept = async route => {
    if (!payload.matches(route.request().url())) return route.continue()
    hits += 1
    await route.fulfill(payload.response)
  }
  await page.route(pattern, intercept)
  toggleFault(true)
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    const later = page.getByRole('button', { name: '稍后配置', exact: true })
    if (await later.isVisible()) await later.click()
    await openRecord(page, 'sample-a', false)
    const failure = page.locator('[data-review-engine-failure]')
    const shown = await failure.waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false)
    const retry = shown && await failure.getByRole('button', { name: '重试打开', exact: true }).isVisible()
    const flow = shown && await failure.getByRole('button', { name: '改用连续阅读', exact: true }).isVisible()
    if (!shown || !retry || !flow) return { hits, failureShown: shown, retryAvailable: retry, flowAvailable: flow }
    await page.unroute(pattern, intercept)
    toggleFault(false)
    await failure.getByRole('button', { name: '重试打开', exact: true }).click()
    const retried = await page.locator(`${reader} [data-docx-page-surface]`).first()
      .waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false)
    await page.route(pattern, intercept)
    toggleFault(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    if (await later.isVisible()) await later.click()
    await openRecord(page, 'sample-a', false)
    const secondFailure = await failure.waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false)
    let continuous = false
    if (secondFailure) {
      // Lift the injected fault first: the file itself is intact, only the engine path failed.
      await page.unroute(pattern, intercept)
      toggleFault(false)
      await failure.getByRole('button', { name: '改用连续阅读', exact: true }).click()
      continuous = await page.locator('[data-review-scroll] .ccp-docx-word .docx-wrapper').first()
        .waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false)
    }
    return { hits, failureShown: shown, retryAvailable: retry, flowAvailable: flow, retried, secondFailure, continuous }
  } finally {
    await page.unroute(pattern, intercept).catch(() => undefined)
    toggleFault(false)
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    output: { type: 'string' }, 'plugin-root': { type: 'string' }, oid: { type: 'string' },
  } })
  if (!values.output || !isAbsolute(values.output) || !resolve(values.output).startsWith('/private/tmp/')
    || existsSync(values.output)) throw new Error('--output must be a new absolute directory under /private/tmp')
  if (!/^[a-f0-9]{40}$/.test(values.oid ?? '')) throw new Error('--oid must be the full candidate commit OID')
  const target = realpathSync(values['plugin-root'] ?? root)
  const output = resolve(values.output)
  const executable = process.env.CC_EXECUTABLE ?? '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
  const receipt = { task: 'CC-DSH-015-E1', candidateOid: values.oid, target, checks: {}, events: [],
    screenshots: [], requests: [], errors: [], aborted: [], startedAt: new Date().toISOString() }
  const record = (check, status, evidence) => { receipt.checks[check] = status; receipt.events.push({ check, status, evidence }) }
  // Rebuild lib/ from the committed candidate before it can be measured or loaded.
  receipt.candidate = prepareCandidate(target, values.oid)
  receipt.gitStatus = receipt.candidate.status
  receipt.hostAsarSha256 = sha(readFileSync(join(dirname(executable), '../Resources/app.asar')))
  const disk = receipt.candidate.disk
  receipt.disk = disk
  const launcher = launch(target, output, executable)
  let browser
  try {
    const ready = await launcher.ready
    receipt.fixtures = ready.fixtures
    const debugResponse = await fetch(`http://127.0.0.1:${ready.port}/json/version`, { signal: AbortSignal.timeout(5000) })
    const debug = new URL((await debugResponse.json()).webSocketDebuggerUrl)
    if (debug.host !== `127.0.0.1:${ready.port}` || !debug.pathname.startsWith('/devtools/browser/')) throw new Error('unexpected debugger target')
    browser = await playwright().chromium.connectOverCDP(debug.href)
    const pages = browser.contexts().flatMap(context => context.pages()).filter(page => page.url().startsWith('dsh-app://app/'))
    if (pages.length !== 1) throw new Error(`expected one isolated page, got ${pages.length}`)
    const page = pages[0]
    page.setDefaultTimeout(15000)
    const cdp = await page.context().newCDPSession(page)
    const scripts = new Map()
    const bodies = []
    let injectingFault = false
    page.on('pageerror', error => { if (!injectingFault) receipt.errors.push(error.message) })
    page.on('requestfailed', request => {
      const reason = request.failure()?.errorText ?? ''
      // Leaving a record aborts its in-flight document and engine requests by design (C2).
      if (!injectingFault && !reason.includes('ERR_ABORTED')) receipt.errors.push(`${request.url()}: ${reason}`)
      else receipt.aborted.push({ url: request.url(), reason })
    })
    page.on('response', response => {
      const url = response.url()
      if (!url.startsWith('dsh-app://app/') || !url.includes('/api/contract-copilot.')) return
      const item = { url, status: response.status(), method: response.request().method(), phase: injectingFault ? 'injected-failure' : 'normal' }
      receipt.requests.push(item)
      if (response.status() >= 400 && !injectingFault) receipt.errors.push(`${response.status()} ${url}`)
      if (response.status() === 200 && (url.includes('.download') || url.includes('.engine/'))) {
        bodies.push(response.body().then(body => { item.sha256 = sha(body) }).catch(error => { item.bodyError = error.message }))
      }
    })
    cdp.on('Debugger.scriptParsed', event => {
      if (event.url.startsWith('dsh-app://app/') && (event.url.includes('/plugins/') || event.url.includes('/contract-copilot.engine/'))) {
        scripts.set(event.scriptId, event.url)
      }
    })
    await cdp.send('Debugger.enable')
    await page.reload({ waitUntil: 'domcontentloaded' })
    const later = page.getByRole('button', { name: '稍后配置', exact: true })
    if (await later.isVisible()) await later.click()
    await openRecord(page, 'sample-a')
    const marker = 'window.__ModuleLoader__.load({\n\tid: "@cat-xierluo/dsh-contract-copilot",'
    const expected = readFileSync(join(target, 'lib/client.js'), 'utf8').split('//# sourceMappingURL=')[0].trim()
    const loaded = []
    for (const [scriptId, url] of scripts) {
      if (!url.includes('/plugins/')) continue
      const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId })
      const position = scriptSource.indexOf(marker)
      if (position >= 0) loaded.push(scriptSource.slice(position, scriptSource.indexOf('\n});', position) + 4))
    }
    receipt.runtimeClientSha256 = loaded.length === 1 ? sha(loaded[0]) : null
    record('identity', /^[a-f0-9]{40}$/u.test(receipt.candidate.tree ?? '')
      && receipt.candidate.commit === values.oid && receipt.gitStatus.length === 0
      && loaded.length === 1 && loaded[0] === expected,
      { head: receipt.candidate.commit, tree: receipt.candidate.tree, module: receipt.runtimeClientSha256, expected: sha(expected), disk })
    await setWidth(page, cdp, 1230, 820)
    const selection = await dragExact(page)
    record('selection', checkSelection(selection), selection)
    const selectionBeforeCopy = await page.evaluate(() => getSelection()?.toString() ?? '')
    await page.keyboard.press('Meta+c')
    await page.evaluate(() => {
      const receiver = document.createElement('textarea')
      receiver.setAttribute('data-e1-paste-receiver', '')
      receiver.setAttribute('aria-label', '合成验收粘贴区')
      receiver.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;width:200px;height:50px'
      document.body.append(receiver)
      receiver.focus()
    })
    await page.keyboard.press('Meta+v')
    const copied = await page.locator('[data-e1-paste-receiver]').inputValue()
    await page.locator('[data-e1-paste-receiver]').evaluate(node => node.remove())
    record('copy', copied === null ? null : copied === selectionBeforeCopy && copied === expectedSelection, { selection: selectionBeforeCopy, copied })
    const search = await exerciseSearch(page)
    record('search', checkSearch(search), search)
    const pageJump = await exercisePageJump(page)
    record('pageJump', checkPageJump(pageJump), pageJump)
    for (const [size, width, height] of [['wide', 1230, 820], ['medium', 1000, 620], ['narrow', 460, 620]]) {
      await setWidth(page, cdp, width, height)
      for (const risk of risks) {
        await page.locator(`${reader} [data-cc-flash]`).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined)
        await pick(page, risk.id)
        if (size === 'narrow') {
          const tab = page.locator('#ccp-tab-document')
          if (await tab.isVisible() && await tab.getAttribute('aria-selected') !== 'true') await tab.click()
        }
        await page.waitForTimeout(850)
        const state = await snapshot(page)
        record(`${size}${risk.id}`, checkLocation(state, risk), state)
      }
      const clip = await page.locator(contract).boundingBox()
      if (clip) {
        const image = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
        const name = `${size}.png`
        writeFileSync(join(output, name), Buffer.from(image.data, 'base64'))
        receipt.screenshots.push(name)
      }
    }
    await setWidth(page, cdp, 1230, 820)
    const documentTab = page.locator('#ccp-tab-document')
    if (await documentTab.isVisible() && await documentTab.getAttribute('aria-selected') !== 'true') await documentTab.click()
    await page.locator(`${reader} [data-docx-page-surface]`).first().waitFor({ state: 'visible', timeout: 30000 })
    await pick(page, 'R003')
    const commentButton = page.getByRole('button', { name: /^批注（\d+）$/u }).first()
    if (await commentButton.isVisible()) {
      if (await commentButton.getAttribute('aria-pressed') !== 'true') await commentButton.click()
      const entry = page.locator('[data-cc-comment-entry="0"]:visible').first()
      await entry.waitFor()
      await entry.click()
      await page.waitForTimeout(400)
      const selected = await page.locator('.ccp-detail[data-review-finding]').getAttribute('data-review-finding')
      const decision = await page.locator('[data-review-decision-target]').getAttribute('data-review-decision-target').catch(() => null)
      record('comment0', selected === 'R001' && decision === 'R001', { selected, decision })
    } else {
      record('comment0', null, { reason: 'comments entry unavailable' })
    }
    const compact = []
    for (const id of ['90', '0']) {
      const before = await page.locator('[data-review-comments] article[aria-label="当前批注"] [data-cc-comment-entry]')
        .first().getAttribute('data-cc-comment-entry', { timeout: 1500 }).catch(() => null)
      const mark = page.locator(`[data-cc-comment-layer] button[data-cc-comment-mark="${id}"]`)
      await mark.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
      if (!(await mark.isVisible())) { compact.push({ id, visible: false }); continue }
      const geometry = await mark.evaluate(node => {
        const box = node.getBoundingClientRect()
        const midpoint = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return { inEngine: Boolean(node.closest('[data-review-word-engine]')), hit: midpoint === node,
          siblings: [...node.parentElement.querySelectorAll('[data-cc-comment-mark]')].map(button => button.dataset.ccCommentMark) }
      })
      if (id === '90') { await mark.focus(); await page.keyboard.press('Enter') }
      else await mark.click()
      const selected = await page.locator(`[data-review-comments] article[aria-label="当前批注"] [data-cc-comment-entry="${id}"]`)
        .waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)
      compact.push({ id, before, visible: true, ...geometry, selected })
    }
    record('compactCommentMarks', compact.length === 2 && compact.every(mark => mark.visible && !mark.inEngine
      && mark.hit && mark.before !== null && mark.before !== mark.id && mark.selected && mark.siblings.includes('0') && mark.siblings.includes('90')), compact)
    for (const [id, blockedKey, returnKey] of [
      ['91', 'unlinkedBlocked', 'unlinkedReturn'], ['90', 'ambiguousBlocked', 'ambiguousReturn'],
    ]) {
      await pick(page, 'R003')
      if (await commentButton.isVisible()) {
        if (!(await page.locator('[data-review-comments]').isVisible())) await commentButton.click()
        const details = page.locator('[data-review-comments] details')
        for (const detail of await details.all()) {
          if (await detail.isVisible() && !(await detail.evaluate(node => node.open))) await detail.locator('summary').click()
        }
        const entry = page.locator(`[data-cc-comment-entry="${id}"]:visible`).first()
        if (!(await entry.isVisible())) {
          record(blockedKey, null, { reason: `synthetic comment ${id} not visible` })
          record(returnKey, null, { reason: `synthetic comment ${id} unavailable` })
          continue
        }
        const beforeComment = await snapshot(page)
        await entry.click()
        const blocked = await snapshot(page)
        const sample = { before: 'R003', after: blocked.selected, buttons: blocked.buttons,
          draftKept: JSON.stringify(beforeComment.draft) === JSON.stringify(blocked.draft),
          draftBefore: beforeComment.draft, draftAfter: blocked.draft }
        record(blockedKey, checkDisabledChoices(sample) && blocked.decisionFinding === 'R003', sample)
        const back = page.locator('.ccp-comment-return').getByRole('button', { name: '返回审查项', exact: true })
        if (await back.isVisible()) {
          await back.click()
          await page.waitForTimeout(850)
          const returned = await snapshot(page)
          record(returnKey, returned.selected === 'R003' && returned.decisionFinding === 'R003'
            && returned.buttons.length === 4 && returned.buttons.every(button => !button.disabled), returned)
        } else record(returnKey, null, { reason: 'return control absent' })
      } else {
        record(blockedKey, null, { reason: 'comment list unavailable' })
        record(returnKey, null, { reason: 'comment list unavailable' })
      }
    }
    await pick(page, 'R003')
    const scroller = page.locator(reader)
    // Let the R003 location finish before fixing the reading position that the
    // round trip is expected to restore; an in-flight locate would move it again.
    await page.locator(`${reader} [data-cc-flash]`).first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
    await page.locator(`${reader} [data-cc-flash]`).first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined)
    const beforeSource = await scroller.evaluate(node => {
      node.scrollTop = Math.min(840, node.scrollHeight - node.clientHeight)
      return node.scrollTop
    })
    await page.waitForTimeout(300)
    const settledSource = await scroller.evaluate(node => node.scrollTop)
    const sourceButton = page.locator('.ccp-clause-link:visible').first()
    if (await sourceButton.isVisible()) {
      await sourceButton.click()
      await page.locator('.ccp-source-bar').waitFor()
      await page.locator(`${reader} [data-docx-page-surface]`).first().waitFor()
        await page.locator(`${reader} [data-cc-flash]`).first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
        await page.waitForTimeout(400)
      const source = await snapshot(page)
      const sourceHit = source.hits.some(hit => hit.paper && hit.visible && hit.hit && !hit.inComment
        && hit.text.includes('双方对履约过程中获取的全部'))
      record('sourceLocation', sourceHit, source)
      await page.locator('.ccp-source-bar').getByRole('button', { name: '返回审查稿', exact: true }).click()
      await page.locator('.ccp-source-bar').waitFor({ state: 'hidden' })
      await page.locator(`${reader} [data-docx-page-surface]`).first().waitFor()
        // Let the restore and any re-layout settle before reading the position.
        await page.waitForTimeout(1500)
      const afterSource = await snapshot(page)
      record('sourceReturn', beforeSource > 0 && Math.abs(settledSource - beforeSource) <= 3
        && Number.isFinite(afterSource.scroll) && Math.abs(afterSource.scroll - beforeSource) <= 3,
      { beforeSource, settledSource, afterSource })
    } else {
      record('sourceLocation', null, { reason: 'source button not visible' })
      record('sourceReturn', null, { reason: 'source journey unavailable' })
    }
    const beforeSwitch = await scroller.evaluate(node => {
      node.scrollTop = Math.min(400, node.scrollHeight - node.clientHeight)
      return node.scrollTop
    })
    await openRecord(page, 'delivered-fixture')
    await openRecord(page, 'sample-a')
    await page.waitForTimeout(850)
    const afterSwitch = await snapshot(page)
    record('recordReturn', beforeSwitch > 0 && Number.isFinite(afterSwitch.scroll)
      && Math.abs(afterSwitch.scroll - beforeSwitch) <= 3 && afterSwitch.selected === 'R003',
    { beforeSwitch, afterSwitch })
    const runtimeModules = []
    for (const [scriptId, url] of scripts) {
      const prefix = '/contract-copilot.engine/'
      if (!url.includes(prefix)) continue
      const name = new URL(url).pathname.split(prefix)[1]
      // WASM is reported as a script but has no JS source; its bytes are checked
      // against the served response in requestsObserved instead.
      if (name.endsWith('.wasm')) continue
      if (!name || name.split('/').some(segment => segment === '..' || segment === '.')) {
        runtimeModules.push({ url, error: 'invalid module path' })
        continue
      }
      const path = join(target, 'lib/word-engine', name)
      try {
        const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId })
        runtimeModules.push({ url, name, sha256: sha(scriptSource),
          expectedSha256: existsSync(path) ? sha(readFileSync(path)) : null })
      } catch (error) {
        runtimeModules.push({ url, name, error: error instanceof Error ? error.message : String(error) })
      }
    }
    record('loadedModules', checkModules(runtimeModules), runtimeModules)
    await Promise.allSettled(bodies)
    // The inspector evicts large bodies (the 15 MB WASM) before they can be read.
    // Hash what the same Host route serves on a second request and label it as such.
    for (const item of receipt.requests) {
      if (item.status !== 200 || item.sha256 || !item.bodyError || item.phase !== 'normal') continue
      if (!item.url.includes('.download') && !item.url.includes('.engine/')) continue
      item.refetched = true
      item.sha256 = await page.evaluate(async url => {
        const bytes = await (await fetch(url, { cache: 'no-store' })).arrayBuffer()
        const digest = await crypto.subtle.digest('SHA-256', bytes)
        return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
      }, item.url).catch(error => { item.refetchError = String(error); return undefined })
    }
    const expectedDocument = ready.reviewedSha256
    const documentResponse = receipt.requests.find(item => item.url.includes('.download')
      && item.url.includes('draft-reviewed') && item.status === 200)
    const engineResponse = receipt.requests.find(item => item.url.includes('.engine/index.js') && item.status === 200)
    const wasmResponse = receipt.requests.find(item => item.url.includes('.engine/docx_wasm_bg.wasm') && item.status === 200)
    const evidenceAvailable = Boolean(documentResponse?.sha256 && engineResponse?.sha256 && wasmResponse?.sha256 && expectedDocument)
    record('requestsObserved', !evidenceAvailable ? null : documentResponse.sha256 === expectedDocument
      && engineResponse.sha256 === disk['lib/word-engine/index.js']
      && wasmResponse.sha256 === disk['lib/word-engine/docx_wasm_bg.wasm'],
    receipt.requests)
    record('noFailures', receipt.errors.length === 0
      && receipt.requests.filter(item => item.phase === 'normal').every(item => item.status < 400), receipt.errors)
    const faults = [
      { check: 'wasmRecovery', pattern: '**/contract-copilot.engine/docx_wasm_bg.wasm',
        payload: { matches: url => url.includes('/contract-copilot.engine/docx_wasm_bg.wasm'),
          response: { status: 404, contentType: 'text/plain', body: 'synthetic missing WASM' } } },
      { check: 'badDocxRecovery', pattern: '**/contract-copilot.download**',
        payload: { matches: url => url.includes('/contract-copilot.download') && url.includes('draft-reviewed'),
          response: { status: 200, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            body: 'synthetic invalid DOCX' } } },
    ]
    for (const fault of faults) {
      try {
        const result = await reopenForFault(page, fault.pattern, fault.payload, value => { injectingFault = value })
        record(fault.check, checkRecovery(result), result)
      } catch (error) {
        record(fault.check, null, { driverError: error instanceof Error ? error.message : String(error) })
      }
    }
  } catch (error) {
    receipt.driverError = error instanceof Error ? error.stack ?? error.message : String(error)
  } finally {
    try { await browser?.close() } catch {}
    launcher.child.stdin.end()
    launcher.lines.close()
    receipt.launcherExit = await launcher.exited
    if (receipt.launcherExit.code !== 0 && !receipt.driverError) receipt.driverError = JSON.stringify(receipt.launcherExit)
    receipt.finishedAt = new Date().toISOString()
    Object.assign(receipt, evaluateE1(receipt))
    if (existsSync(output)) writeFileSync(join(output, 'e1.json'), `${JSON.stringify(receipt, null, 2)}\n`)
    console.log(JSON.stringify({ verdict: receipt.verdict, firstFailure: receipt.firstFailure,
      failed: receipt.failed, missing: receipt.missing, driverError: receipt.driverError }, null, 2))
    process.exitCode = receipt.verdict === 'PASS' ? 0 : 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
