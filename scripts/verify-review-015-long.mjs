#!/usr/bin/env node
/** CC-DSH-015 long-document acceptance inside one isolated official Desktop.
 *
 * The E1 run proves the pending draft of a short contract. This driver keeps the
 * same candidate binding and adds what a short single-page sample cannot show:
 * a generated 18–24 page contract with split tables, footnotes, mixed scripts,
 * twelve comments and revisions inside a table cell, read at the 599/600/601px
 * boundary and in a short window.
 */
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { buildLongFixture } from './review-015-long-fixture.mjs'
import { prepareCandidate } from './verify-review-015-candidate.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(root, 'package.json'))
const sha = value => createHash('sha256').update(value).digest('hex')
const contract = '[aria-label="Contract Copilot 审查工作台"]'
const reader = '[data-review-word-engine]'
const MIN_READABLE_FONT = 12
const STAGES = [
  ['long-intake', '合同原件'],
  ['long-partial', '待复核修订稿'],
  ['long-delivered', '正式审查稿'],
]

export const requiredChecks = [
  'identity', 'recordsListed', 'structure', 'crossPageLocate', 'searchAcrossPages', 'lastPageJump',
  'denseMarks', 'boundary599', 'boundary600', 'boundary601', 'shortHeight', 'stages',
  'reducedMotion', 'keyboardLong', 'perf', 'requestsObserved', 'noFailures',
]

export function checkStructure(sample, meta) {
  if (!sample || !Number.isInteger(sample.pages) || !sample.tables || !sample.footnotes) return null
  const kinds = sample.tracked ?? {}
  const inserted = (kinds.insert ?? 0) + (kinds.insertion ?? 0)
  const deleted = (kinds.delete ?? 0) + (kinds.deletion ?? 0)
  const footnoteText = sample.footnotes.join('\n')
  const expectedFootnotes = meta?.footnotes ?? []
  return sample.pages >= 14
    && inserted >= 4 && deleted >= 4
    && sample.tables.distinct >= 3 && sample.tables.cells >= 150
    && sample.commentsListed >= 12
    && expectedFootnotes.length > 0
    && expectedFootnotes.every(text => footnoteText.includes(text))
    && sample.bodyChars > 8000
}

export function checkCrossPage(sample) {
  if (!sample || !Array.isArray(sample.risks) || sample.risks.length !== 4) return null
  const pages = new Set(sample.risks.map(risk => risk.page).filter(page => page !== null))
  return sample.risks.every(risk => risk.hits === 1 && risk.visible === true && risk.hit === true
    && risk.inComment === false && risk.page !== null)
    && sample.risks.find(risk => risk.id === 'R004')?.inTable === true
    && pages.size >= 3
    && sample.scrollAfterLast > 0
}

export function checkDenseMarks(sample) {
  if (!sample || !Number.isInteger(sample.entries) || !Array.isArray(sample.marks)) return null
  if (sample.available === false) return null
  return sample.entries === 12
    && sample.unreachable.length === 0
    && sample.overlaps.length === 0
    && sample.marks.length >= 4
    && sample.marks.every(mark => mark.visible === true && mark.hit === true)
}

export function checkBoundary(sample, expectedWidth) {
  if (!sample || !Number.isFinite(sample.readerWidth) || !sample.font) return null
  return Math.abs(sample.readerWidth - expectedWidth) <= 1
    && sample.hits === 1 && sample.visible === true && sample.hit === true
    && sample.font.insert >= MIN_READABLE_FONT && sample.font.delete >= MIN_READABLE_FONT
}

export function checkStages(sample) {
  if (!sample || !Array.isArray(sample.stages) || sample.stages.length !== 3) return null
  const [intake, partial, delivered] = sample.stages
  return intake.label === '合同原件'
    && partial.label === '待复核修订稿' && partial.partialNotice === true
    && delivered.label === '正式审查稿'
    && delivered.sourceLabel === '合同原件'
    && delivered.returnedLabel === '正式审查稿'
}

export function checkKeyboard(sample) {
  if (!sample || typeof sample.commentVisible !== 'boolean' || typeof sample.focusInComments !== 'boolean') return null
  return sample.commentVisible === true && sample.focusInComments === true
}

export function checkPerf(sample) {
  if (!sample || !Number.isFinite(sample.coldOpenMs) || !Array.isArray(sample.locateMs)) return null
  return sample.coldOpenMs < 30000 && sample.locateMs.length > 0 && Math.max(...sample.locateMs) < 10000
}

export function evaluateLong(receipt) {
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

function launch(target, output, executable, { dark = false, fixtureOnly = false } = {}) {
  const code = String.raw`
import importlib.util, json, sys
from pathlib import Path
driver_path, target, output, executable, dark, fixture_only = sys.argv[1:]
spec = importlib.util.spec_from_file_location("cc_long", driver_path)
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
if dark == "1":
    patch = side / "dsh-home" / "profiles" / "desktop" / "cordis.patch.yml"
    patch.write_text(json.dumps([*json.loads(patch.read_text()), {"id": "ui-theme", "config": {"preference": "dark"}}]))
if fixture_only == "1":
    print(json.dumps({"fixture": True}), flush=True)
    sys.exit(0)
process, port = driver.launch(side, Path(executable))
try:
    print(json.dumps({"port": port}), flush=True)
    sys.stdin.read(1)
finally:
    driver.stop(process, port)
`
  const child = spawn('python3', ['-B', '-c', code, join(root, 'scripts/verify-review-012-a.py'), target, output,
    executable, dark ? '1' : '0', fixtureOnly ? '1' : '0'], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })
  const exited = new Promise(done => {
    child.once('exit', (code, signal) => done({ code, signal }))
    child.once('error', error => done({ error: error.message }))
  })
  const ready = new Promise((done, reject) => {
    lines.once('line', line => { try { done(JSON.parse(line)) } catch (error) { reject(error) } })
    void exited.then(result => reject(new Error(`Desktop launcher exited: ${JSON.stringify(result)}`)))
  })
  return { child, lines, exited, ready, sessionsDir: join(output, 'desktop', 'sessions') }
}

async function setViewport(page, cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await page.evaluate(() => document.fonts.ready)
}

/** Size the workbench itself, as E1 does, so the two runs stay comparable. */
async function setWidth(page, cdp, width, height) {
  let viewportWidth = width + 280
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await setViewport(page, cdp, viewportWidth, height)
    const actual = await page.locator(contract).evaluate(node => node.clientWidth)
    if (Math.abs(actual - width) <= 1) return actual
    viewportWidth = Math.max(300, viewportWidth + Math.round(width - actual))
  }
  throw new Error(`could not size workbench to ${width}px`)
}

/** Size the reading area, which is what the 599/600/601 boundary is about. */
async function setReaderWidth(page, cdp, target, height) {
  let viewportWidth = 1230
  let previous = null
  for (let attempt = 0; attempt < 14; attempt += 1) {
    await setViewport(page, cdp, viewportWidth, height)
    const actual = await page.locator(reader).evaluate(node => node.clientWidth)
    if (Math.abs(actual - target) <= 1) return actual
    if (previous !== null && actual === previous) break
    previous = actual
    viewportWidth = Math.max(300, viewportWidth + (Math.abs(target - actual) <= 2 ? Math.sign(target - actual) : Math.round(target - actual)))
  }
  return page.locator(reader).evaluate(node => node.clientWidth)
}

async function openRecord(page, id, waitReader = true) {
  if (!(await page.locator(contract).isVisible())) await page.getByRole('button', { name: '合同审查', exact: true }).first().click()
  const record = page.locator(`[data-record-id="${id}"]`)
  if (!(await record.isVisible())) {
    // The asynchronous state snapshot may dock the list before this click.
    const toggle = page.locator(`${contract} .ccp-head button[aria-controls="ccp-records"]`)
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  }
  await record.waitFor({ state: 'visible' })
  await record.click()
  const back = page.getByRole('button', { name: '返回合同', exact: true })
  if (await back.isVisible()) await back.click()
  if (waitReader) await page.locator(`${reader} [data-docx-page-surface]`).first().waitFor({ timeout: 45000 })
}

async function pick(page, id) {
  const tab = page.locator('#ccp-tab-operations')
  if (await tab.isVisible() && await tab.getAttribute('aria-selected') !== 'true') await tab.click()
  const index = page.locator(`.ccp-index [data-item="${id}"]:visible`)
  if (await index.isVisible()) await index.click()
  else await page.locator('.ccp-picker select:visible').selectOption(id)
  await page.locator(`.ccp-detail[data-review-finding="${id}"]:visible`).waitFor()
}

async function locate(page, id, { narrow = false, settle = 850 } = {}) {
  await page.locator(`${reader} [data-cc-flash]`).waitFor({ state: 'hidden', timeout: 6000 }).catch(() => undefined)
  await pick(page, id)
  if (narrow) {
    const tab = page.locator('#ccp-tab-document')
    if (await tab.isVisible() && await tab.getAttribute('aria-selected') !== 'true') await tab.click()
  }
  const started = Date.now()
  const signal = await waitForLocate(page, 20000)
  if (!signal) {
    const debug = await page.locator(contract).evaluate(node => ({
      detail: node.querySelector('.ccp-detail[data-review-finding]')?.getAttribute('data-review-finding') ?? '',
      notice: node.querySelector('.ccp-notice')?.textContent
        ?? node.querySelector('.ccp-caution[role="status"]')?.textContent ?? '',
      flashes: node.querySelectorAll('[data-cc-flash]').length,
      mountedPages: node.querySelectorAll('[data-docx-page-wrapper][data-docx-page-index]').length,
      flowClauses: node.querySelectorAll('[data-review-scroll] [data-current-clause]').length,
      scroll: node.querySelector('[data-review-word-engine]')?.scrollTop ?? null,
      engineFailure: Boolean(node.querySelector('[data-review-engine-failure]')),
    })).catch(() => null)
    throw new Error(`locate ${id} produced no flash: ${JSON.stringify(debug)}`)
  }
  const mounted = Date.now() - started
  await page.waitForTimeout(settle)
  return { mounted, ...(await snapshot(page)) }
}

/** The engine flashes a paragraph; the continuous reader marks the current clause. */
async function waitForLocate(page, timeout) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const signal = await page.locator(contract).evaluate(node => ({
      engine: node.querySelectorAll('[data-review-word-engine] [data-cc-flash]').length,
      flow: node.querySelectorAll('[data-review-scroll] [data-current-clause]').length,
    })).catch(() => ({ engine: 0, flow: 0 }))
    if (signal.engine || signal.flow) return signal
    await page.waitForTimeout(120)
  }
  return null
}

async function snapshot(page) {
  return page.locator(contract).evaluate(rootElement => {
    const root = [...rootElement.querySelectorAll('[data-review-word-engine], [data-review-scroll]:has(.ccp-docx-word)')]
      .find(node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')
    const viewport = root?.getBoundingClientRect()
    const chosen = rootElement.querySelector('.ccp-detail[data-review-finding]')
    const mode = root?.matches('[data-review-word-engine]') ? 'engine' : 'flow'
    const selector = mode === 'engine' ? '[data-cc-flash]' : '[data-current-clause]'
    const fontOf = node => {
      const samples = { insert: [], delete: [] }
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const change = text.parentElement.closest('[data-docx-tracked-change]')
        if (!change) continue
        const kind = change.getAttribute('data-docx-tracked-change') ?? ''
        const bucket = /insert/u.test(kind) ? 'insert' : /delet/u.test(kind) ? 'delete' : null
        if (!bucket || !text.data.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(text)
        const rect = range.getBoundingClientRect()
        if (rect.height > 0) samples[bucket].push(rect.height)
      }
      const median = values => {
        const sorted = values.filter(Number.isFinite).sort((left, right) => left - right)
        return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
      }
      return { insert: median(samples.insert), delete: median(samples.delete) }
    }
    const hits = [...(root?.querySelectorAll(selector) ?? [])].map(node => {
      const rect = node.getBoundingClientRect()
      const x = (Math.max(rect.left, viewport.left) + Math.min(rect.right, viewport.right)) / 2
      const y = (Math.max(rect.top, viewport.top) + Math.min(rect.bottom, viewport.bottom)) / 2
      const middle = document.elementFromPoint(x, y)
      return {
        text: node.textContent.trim(), paper: mode === 'flow' || Boolean(node.closest('[data-docx-page-surface]')),
        inComment: Boolean(node.closest('[data-review-comment-card], [data-review-comments], [role="toolbar"]')),
        visible: rect.width > 0 && rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom,
        hit: middle !== null && node.contains(middle),
        page: node.closest('[data-docx-page-wrapper]')?.getAttribute('data-docx-page-index') ?? null,
        inTable: Boolean(node.closest('[data-docx-table-index]')),
        font: fontOf(node),
      }
    })
    return {
      mode, readerWidth: root?.clientWidth ?? null, scroll: root?.scrollTop ?? null,
      selected: chosen?.dataset.reviewFinding ?? '',
      decisionFinding: rootElement.querySelector('[data-review-decision-target]')?.getAttribute('data-review-decision-target') ?? '',
      hits,
      buttons: [...rootElement.querySelectorAll('.ccp-desk .ccp-choice')].map(node => {
        const rect = node.getBoundingClientRect()
        const middle = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        return { text: node.textContent.trim(), disabled: node.disabled, visible: rect.width > 0 && rect.height > 0,
          clickable: middle !== null && node.contains(middle) }
      }),
    }
  })
}

/** Mount every page once so structural counts describe the whole document. */
async function walkPages(page) {
  return page.locator(reader).evaluate(async root => {
    const seen = new Map()
    const collect = () => {
      for (const wrapper of root.querySelectorAll('[data-docx-page-wrapper][data-docx-page-index]')) {
        const index = wrapper.getAttribute('data-docx-page-index')
        if (seen.has(index)) continue
        seen.set(index, {
          index,
          tracked: [...wrapper.querySelectorAll('[data-docx-tracked-change]')].map(node => node.getAttribute('data-docx-tracked-change') ?? ''),
          comments: [...wrapper.querySelectorAll('[data-docx-comment-id], [data-docx-comment-ids]')]
            .flatMap(node => (node.getAttribute('data-docx-comment-id') ?? node.getAttribute('data-docx-comment-ids') ?? '')
              .split(/\s+/u).filter(Boolean)),
          footnotes: [...wrapper.querySelectorAll('[data-docx-footnotes-section]')].map(node => node.textContent.trim()),
          tables: [...wrapper.querySelectorAll('[data-docx-table-index]')].map(node => node.getAttribute('data-docx-table-index')),
          cells: wrapper.querySelectorAll('[data-docx-table-cell]').length,
          text: wrapper.textContent ?? '',
        })
      }
    }
    collect()
    for (let top = 0; top < root.scrollHeight; top += Math.max(240, root.clientHeight - 60)) {
      root.scrollTop = top
      await new Promise(done => setTimeout(done, 110))
      collect()
    }
    root.scrollTop = root.scrollHeight
    await new Promise(done => setTimeout(done, 200))
    collect()
    return [...seen.values()].sort((left, right) => Number(left.index) - Number(right.index))
  })
}

function aggregate(pages) {
  const tracked = {}
  const tables = new Set()
  const footnotes = []
  let cells = 0
  let commentAnchors = 0
  let bodyChars = 0
  for (const page of pages) {
    for (const kind of page.tracked) tracked[kind] = (tracked[kind] ?? 0) + 1
    for (const table of page.tables) tables.add(table)
    footnotes.push(...page.footnotes)
    cells += page.cells
    commentAnchors += page.comments.length
    bodyChars += page.text.length
  }
  return {
    pages: pages.length, pageIndices: pages.map(page => page.index), tracked,
    tables: { distinct: tables.size, cells },
    footnotes, commentAnchors, bodyChars,
  }
}

async function commentEntries(page) {
  const button = page.getByRole('button', { name: /^批注（\d+）$/u }).first()
  if (!(await button.isVisible())) return { available: false, entries: [] }
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click()
  await page.locator('[data-review-comments]').waitFor({ state: 'visible' })
  for (const detail of await page.locator('[data-review-comments] details').all()) {
    if (await detail.isVisible() && !(await detail.evaluate(node => node.open))) await detail.locator('summary').click()
  }
  const entries = await page.locator('[data-review-comments] [data-cc-comment-entry]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-cc-comment-entry')))
  return { available: true, entries }
}

async function denseMarks(page, expectedIds) {
  const list = await commentEntries(page)
  const marks = await page.locator('[data-cc-comment-layer] button[data-cc-comment-mark]').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect()
    const middle = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return { id: node.dataset.ccCommentMark, rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      visible: rect.width > 0 && rect.height > 0, hit: middle !== null && node.contains(middle) }
  }))
  const overlaps = []
  for (let left = 0; left < marks.length; left += 1) {
    for (let right = left + 1; right < marks.length; right += 1) {
      const first = marks[left].rect
      const second = marks[right].rect
      if (first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom) {
        overlaps.push([marks[left].id, marks[right].id])
      }
    }
  }
  return { entries: list.entries.length, available: list.available, marks, overlaps,
    unreachable: expectedIds.filter(id => !list.entries.includes(String(id))) }
}

async function main() {
  const { values } = parseArgs({ options: {
    output: { type: 'string' }, 'plugin-root': { type: 'string' }, oid: { type: 'string' },
    'min-font': { type: 'string', default: String(MIN_READABLE_FONT) },
  } })
  if (!values.output || !isAbsolute(values.output) || !resolve(values.output).startsWith('/private/tmp/')
    || existsSync(values.output)) throw new Error('--output must be a new absolute directory under /private/tmp')
  if (!/^[a-f0-9]{40}$/.test(values.oid ?? '')) throw new Error('--oid must be the full candidate commit OID')
  const target = realpathSync(values['plugin-root'] ?? root)
  const output = resolve(values.output)
  const executable = process.env.CC_EXECUTABLE ?? '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
  const receipt = { task: 'CC-DSH-015-LONG', candidateOid: values.oid, target, checks: {}, events: [],
    screenshots: [], requests: [], errors: [], aborted: [], startedAt: new Date().toISOString() }
  const record = (check, status, evidence) => { receipt.checks[check] = status; receipt.events.push({ check, status, evidence }) }
  /** One broken journey must not hide the evidence of the others. */
  const guard = async (check, body) => {
    try { await body() } catch (error) {
      if (receipt.checks[check] === undefined) {
        record(check, null, { driverError: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  receipt.candidate = prepareCandidate(target, values.oid)
  receipt.gitStatus = receipt.candidate.status
  receipt.disk = receipt.candidate.disk
  const launcher = launch(target, output, executable)
  let browser
  try {
    const ready = await launcher.ready
    // The launcher owns `output` and refuses an existing directory, so the
    // fixture is written only after that directory has been created.
    const fixtureDir = join(output, 'fixture-long')
    mkdirSync(fixtureDir, { recursive: true, mode: 0o700 })
    const fixture = buildLongFixture(fixtureDir)
    receipt.fixtures = fixture.meta
    seedSessions(launcher.sessionsDir, fixture)
    const debugResponse = await fetch(`http://127.0.0.1:${ready.port}/json/version`, { signal: AbortSignal.timeout(5000) })
    const debug = new URL((await debugResponse.json()).webSocketDebuggerUrl)
    if (debug.host !== `127.0.0.1:${ready.port}` || !debug.pathname.startsWith('/devtools/browser/')) throw new Error('unexpected debugger target')
    browser = await playwright().chromium.connectOverCDP(debug.href)
    const pages = browser.contexts().flatMap(context => context.pages()).filter(page => page.url().startsWith('dsh-app://app/'))
    if (pages.length !== 1) throw new Error(`expected one isolated page, got ${pages.length}`)
    const page = pages[0]
    page.setDefaultTimeout(20000)
    const cdp = await page.context().newCDPSession(page)
    const scripts = new Map()
    const bodies = []
    let injectingFault = false
    page.on('pageerror', error => { if (!injectingFault) receipt.errors.push(error.message) })
    page.on('requestfailed', request => {
      const reason = request.failure()?.errorText ?? ''
      if (!injectingFault && !reason.includes('ERR_ABORTED')) receipt.errors.push(`${request.url()}: ${reason}`)
      else receipt.aborted.push({ url: request.url(), reason })
    })
    page.on('response', response => {
      const url = response.url()
      if (!url.startsWith('dsh-app://app/') || !url.includes('/api/contract-copilot.')) return
      const item = { url, status: response.status(), phase: injectingFault ? 'injected-failure' : 'normal' }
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
    if (!(await page.locator(contract).isVisible())) await page.getByRole('button', { name: '合同审查', exact: true }).first().click()
    await page.locator(contract).waitFor({ state: 'visible' })
    await setWidth(page, cdp, 1230, 820)
    const listed = await recordIds(page)
    const expectedIds = ['long-review', 'long-partial', 'long-delivered', 'long-intake']
    record('recordsListed', expectedIds.every(id => listed.includes(id)) ? true : null, { listed, expectedIds })
    const marker = 'window.__ModuleLoader__.load({\n\tid: "@cat-xierluo/dsh-contract-copilot",'
    const expectedClient = readFileSync(join(target, 'lib/client.js'), 'utf8').split('//# sourceMappingURL=')[0].trim()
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
      && loaded.length === 1 && loaded[0] === expectedClient,
    { head: receipt.candidate.commit, tree: receipt.candidate.tree, module: receipt.runtimeClientSha256, expected: sha(expectedClient) })

    await page.evaluate(() => {
      window.__ccLongTasks = []
      try {
        new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__ccLongTasks.push(entry.duration) })
          .observe({ type: 'longtask', buffered: true })
      } catch {}
    })
    const openedAt = Date.now()
    await openRecord(page, 'long-review')
    const coldOpenMs = Date.now() - openedAt
    await page.locator('[data-review-page-count]').waitFor()
    const totalPages = Number(await page.locator('[data-review-page-count]').textContent().then(text => text.replace(/\D+/gu, '')))
    const mountedPages = await walkPages(page)
    const comments = await commentEntries(page)
    const structure = { ...aggregate(mountedPages), totalPages, commentsListed: comments.entries.length }
    record('structure', checkStructure(structure, fixture.meta), structure)
    const risks = []
    const locateMs = []
    const plan = JSON.parse(readFileSync(fixture.files.plan, 'utf8'))
    for (const id of ['R001', 'R002', 'R003', 'R004']) {
      const found = plan.findings.find(finding => finding.id === id)
      try {
        const state = await locate(page, id)
        locateMs.push(state.mounted)
        const hit = state.hits.find(item => item.text.replace(/\s+/gu, '').includes(String(found.target_text).replace(/\s+/gu, '')))
        risks.push({ id, page: hit?.page ?? null, hits: state.hits.length, visible: hit?.visible ?? false,
          hit: hit?.hit ?? false, inComment: hit?.inComment ?? true, inTable: hit?.inTable ?? false, text: hit?.text ?? '' })
      } catch (error) {
        risks.push({ id, error: error instanceof Error ? error.message : String(error) })
      }
    }
    record('crossPageLocate', checkCrossPage({ risks, scrollAfterLast: (await snapshot(page)).scroll ?? 0 }),
      { risks, scrollAfterLast: (await snapshot(page)).scroll })
    await guard('searchAcrossPages', async () => {
      const search = await exerciseSearch(page, 'SLA')
      record('searchAcrossPages', search ? search.pages.length >= 2 && search.results.length >= 2 : null, search)
    })
    await guard('lastPageJump', async () => {
      const jump = await exerciseLastPage(page, totalPages)
      record('lastPageJump', jump.topPage !== null && Number(jump.topPage) === totalPages - 1, jump)
    })
    await guard('denseMarks', async () => {
      await locate(page, 'R002')
      const dense = await denseMarks(page, fixture.meta.comments.map(comment => String(comment.id)))
      record('denseMarks', checkDenseMarks(dense), dense)
    })

    for (const width of [599, 600, 601]) {
      await guard(`boundary${width}`, async () => {
        await setReaderWidth(page, cdp, width, 820)
        const state = await locate(page, 'R002', { settle: 500 })
        const hit = state.hits[0]
        const sample = { readerWidth: state.readerWidth, hits: state.hits.length,
          visible: hit?.visible ?? false, hit: hit?.hit ?? false, font: hit?.font ?? null }
        record(`boundary${width}`, checkBoundary(sample, width), sample)
      })
    }
    await guard('shortHeight', async () => {
      await setWidth(page, cdp, 1230, 460)
      await locate(page, 'R002', { settle: 500 })
      const shortState = await snapshot(page)
      record('shortHeight', shortState.buttons.length === 4 && shortState.buttons.every(button => button.visible && button.clickable)
        && shortState.hits.length === 1 && shortState.hits[0].visible && shortState.hits[0].hit,
      { buttons: shortState.buttons, hits: shortState.hits })
    })

    await guard('stages', async () => {
      const stages = []
      for (const [id, expected] of STAGES) {
        await setWidth(page, cdp, 1230, 820)
        await openRecord(page, id)
        const label = await page.locator('[data-document-reader]').getAttribute('aria-label')
        const notice = await page.locator(`${contract}`).evaluate(node => node.querySelector('[role="status"], .ccp-notice')?.textContent ?? '')
        const text = await page.locator(`${contract}`).textContent()
        const stage = { id, expected, label, notice }
        if (id === 'long-partial') stage.partialNotice = /未完成|未能写入|重试/u.test(text)
        if (id === 'long-delivered') {
          const summary = page.getByText('已复核的条款', { exact: true }).first()
          if (await summary.isVisible() && !(await summary.evaluate(node => node.closest('details')?.open ?? false))) {
            await summary.click()
          }
          const clause = page.locator('.ccp-clause-link:visible').first()
          if (await clause.isVisible().catch(() => false)) {
            await clause.click()
            await page.locator('.ccp-source-bar').waitFor()
            stage.sourceLabel = await page.locator('[data-document-reader]').getAttribute('aria-label')
            await page.locator('.ccp-source-bar').getByRole('button', { name: '返回审查稿', exact: true }).click()
            await page.locator('.ccp-source-bar').waitFor({ state: 'hidden' })
            await page.waitForTimeout(600)
            stage.returnedLabel = await page.locator('[data-document-reader]').getAttribute('aria-label')
          }
        }
        stages.push(stage)
      }
      record('stages', checkStages({ stages }), { stages })
    })

    await guard('reducedMotion', async () => {
      await setWidth(page, cdp, 1230, 820)
      await openRecord(page, 'long-review')
      await locate(page, 'R002', { settle: 500 })
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
      const reduced = await page.locator(contract).evaluate(node => ({
        matches: matchMedia('(prefers-reduced-motion: reduce)').matches,
        running: node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length,
      }))
      const reducedState = await locate(page, 'R001', { settle: 300 })
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
      record('reducedMotion', reduced.matches === true && reduced.running === 0
        && reducedState.hits.length === 1 && reducedState.hits[0].visible && reducedState.hits[0].hit,
      { ...reduced, hits: reducedState.hits })
    })
    await guard('keyboardLong', async () => {
      await locate(page, 'R002', { settle: 400 })
      const mark = page.locator('[data-cc-comment-layer] button[data-cc-comment-mark="0"]')
      const keyboard = { commentVisible: false, focusInComments: false }
      if (await mark.isVisible().catch(() => false)) {
        await mark.focus()
        await page.keyboard.press('Enter')
        const entry = page.locator('[data-review-comments] article[aria-label="当前批注"] [data-cc-comment-entry="0"]')
        keyboard.commentVisible = await entry.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)
        keyboard.focusInComments = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-review-comments]')))
      }
      record('keyboardLong', checkKeyboard(keyboard), keyboard)
    })
    const longTasks = await page.evaluate(() => window.__ccLongTasks ?? [])
    record('perf', checkPerf({ coldOpenMs, locateMs }), { coldOpenMs, locateMs,
      longTasks: { count: longTasks.length, maxMs: longTasks.length ? Math.max(...longTasks) : 0 }, totalPages })

    await Promise.allSettled(bodies)
    for (const item of receipt.requests) {
      if (item.status !== 200 || item.sha256 || !item.bodyError || item.phase !== 'normal') continue
      if (!item.url.includes('.download') && !item.url.includes('.engine/')) continue
      item.refetched = true
      item.sha256 = await page.evaluate(async url => {
        const bytes = await (await fetch(url, { cache: 'no-store' })).arrayBuffer()
        const digest = await crypto.subtle.digest('SHA-256', bytes)
        return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
      }, item.url).catch(() => undefined)
    }
    const reviewed = receipt.requests.find(item => item.url.includes('draft-reviewed') && item.status === 200)
    const engine = receipt.requests.find(item => item.url.includes('.engine/index.js') && item.status === 200)
    const wasm = receipt.requests.find(item => item.url.includes('docx_wasm_bg.wasm') && item.status === 200)
    const observed = Boolean(reviewed?.sha256 && engine?.sha256 && wasm?.sha256)
    record('requestsObserved', !observed ? null : reviewed.sha256 === fixture.meta.files.reviewed.sha256
      && engine.sha256 === receipt.disk['lib/word-engine/index.js']
      && wasm.sha256 === receipt.disk['lib/word-engine/docx_wasm_bg.wasm'], receipt.requests)
    record('noFailures', receipt.errors.length === 0
      && receipt.requests.filter(item => item.phase === 'normal').every(item => item.status < 400), receipt.errors)
    for (const [name, width, height] of [['wide', 1230, 820], ['narrow', 460, 620]]) {
      await setWidth(page, cdp, width, height)
      await locate(page, 'R002', { narrow: width < 600, settle: 500 })
      const clip = await page.locator(contract).boundingBox()
      if (clip) {
        const image = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
        const file = `${name}.png`
        writeFileSync(join(output, file), Buffer.from(image.data, 'base64'))
        receipt.screenshots.push(file)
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
    Object.assign(receipt, evaluateLong(receipt))
    writeFileSync(join(output, 'long.json'), `${JSON.stringify(receipt, null, 2)}\n`)
    console.log(JSON.stringify({ verdict: receipt.verdict, firstFailure: receipt.firstFailure,
      failed: receipt.failed, missing: receipt.missing, driverError: receipt.driverError }, null, 2))
    process.exitCode = receipt.verdict === 'PASS' ? 0 : 1
  }
}

async function recordIds(page) {
  const toggle = page.locator(`${contract} .ccp-head`).getByRole('button', { name: /^(审查记录|记录)$/u }).first()
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  await page.locator('[data-record-id]').first().waitFor({ state: 'visible' })
  return page.locator('[data-record-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-record-id')))
}

async function exerciseSearch(page, query) {
  const input = page.getByRole('searchbox', { name: '查找正文', exact: true })
  if (!(await input.isVisible())) return null
  await input.fill(query)
  const sample = { query, results: [], pages: new Set() }
  for (let index = 0; index < 40; index += 1) {
    await page.locator(`${reader} [data-cc-flash]`).waitFor({ state: 'hidden', timeout: 4000 }).catch(() => undefined)
    await page.getByRole('button', { name: '查找下一处', exact: true }).click()
    await page.locator('[data-review-search-status]').waitFor()
    const flash = page.locator(`${reader} [data-cc-flash]`).first()
    await flash.waitFor({ state: 'visible', timeout: 15000 })
    const hit = await flash.evaluate(node => ({
      text: node.textContent.trim(),
      page: node.closest('[data-docx-page-wrapper]')?.getAttribute('data-docx-page-index') ?? null,
      inPaper: Boolean(node.closest('[data-docx-page-surface]')),
      inComment: Boolean(node.closest('[data-review-comment-card], [data-review-comments]')),
    }))
    if (!hit.inPaper || hit.inComment || hit.page === null) return { ...sample, pages: [...sample.pages], invalidHit: hit }
    sample.results.push(hit.text)
    sample.pages.add(hit.page)
    if (sample.pages.size >= 2 && sample.results.length >= 2) break
  }
  return { ...sample, pages: [...sample.pages] }
}

async function exerciseLastPage(page, totalPages) {
  const input = page.getByRole('spinbutton', { name: '页码', exact: true })
  if (!(await input.isVisible()) || !Number.isInteger(totalPages) || totalPages < 2) return { topPage: null, totalPages }
  await input.fill(String(totalPages))
  await page.getByRole('button', { name: '跳转', exact: true }).click()
  const topPage = () => page.locator(reader).evaluate(root => {
    const bounds = root.getBoundingClientRect()
    const pages = [...root.querySelectorAll('[data-docx-page-wrapper][data-docx-page-index]')]
      .map(node => ({ index: node.getAttribute('data-docx-page-index'), top: node.getBoundingClientRect().top }))
      .filter(item => item.top < bounds.bottom)
      .sort((left, right) => right.top - left.top)
    return pages[0]?.index ?? null
  })
  await page.waitForFunction(({ selector, total }) => {
    const root = document.querySelector(selector)
    if (!root) return false
    const bounds = root.getBoundingClientRect()
    const pages = [...root.querySelectorAll('[data-docx-page-wrapper][data-docx-page-index]')]
      .map(node => ({ index: node.getAttribute('data-docx-page-index'), top: node.getBoundingClientRect().top }))
      .filter(item => item.top < bounds.bottom)
      .sort((left, right) => right.top - left.top)
    return Number(pages[0]?.index) === total - 1
  }, { selector: reader, total: totalPages }, { timeout: 20000 }).catch(() => undefined)
  return { topPage: await topPage(), totalPages }
}

function seedSessions(sessionsDir, fixture) {
  const plan = JSON.parse(readFileSync(fixture.files.plan, 'utf8'))
  const planHash = sha(readFileSync(fixture.files.plan))
  const reviewedHash = sha(readFileSync(fixture.files.reviewed))
  const reportHash = sha(readFileSync(fixture.files.report))
  const sourceHash = sha(readFileSync(fixture.files.source))
  const base = {
    version: 1,
    contractPath: fixture.files.source,
    contractName: '智能设备采购与全生命周期服务合同',
    intake: {
      partyRole: '甲方', reviewPurpose: '签约前把关', reviewIntensity: '常规', clientName: '海泽数字（示例）',
      editPolicy: 'revise-first', reviewer: { author: '合成审查人', organization: '合成机构', confirmed: true },
    },
    planPath: fixture.files.plan,
    planReview: {
      sourcePlanHash: planHash, sourceFindings: plan.findings, status: 'awaiting-decisions', decisions: {},
      history: [{ kind: 'plan-generated', at: '2026-12-14T09:20:00.000Z', planHash }],
    },
    preflight: { sourceHash, excerpt: '智能设备采购与全生命周期服务合同', settings: {}, partyA: '海泽数字（示例）', partyB: '智能装备（示例）' },
    draft: {
      reviewedDocx: fixture.files.reviewed, reportDocx: fixture.files.report,
      stats: { applied: 5, failed: 0, skipped: 0, reportOnly: 1 },
      hashes: { reviewed: reviewedHash, report: reportHash },
      id: 'long-draft', sourcePlanHash: planHash, status: 'ready',
    },
    outputs: {}, progressCounter: 2, lastInjectedCounter: 0, history: [],
    createdAt: '2026-12-14T09:20:00.000Z',
    reviewContext: { contractType: 'sale', industry: '', materials: [], rules: [] },
    findingFollowups: [], findingEvidence: { sourcePlanHash: planHash, byFinding: {} },
  }
  const write = (id, patch) => {
    const session = { ...base, id, contractKey: `long-015-${id}`, updatedAt: '2026-12-14T10:00:00.000Z', ...patch }
    writeFileSync(join(sessionsDir, `${id}.json`), `${JSON.stringify(session, null, 2)}\n`, { mode: 0o600 })
  }
  write('long-review', { state: 'plan_ready' })
  write('long-partial', {
    state: 'partial',
    draft: { ...base.draft, status: 'partial', message: '合成部分失败：第 4 项修订未写入，需补齐后重试。',
      stats: { applied: 4, failed: 1, skipped: 0, reportOnly: 1 } },
  })
  const decisions = Object.fromEntries(plan.findings.map(finding => [finding.id, {
    findingId: finding.id, disposition: 'accept', severity: finding.severity,
    decidedAt: '2026-12-14T09:40:00.000Z', decidedBy: 'workbench-user',
  }]))
  const approvedHash = sha(`approved:${planHash}`)
  write('long-delivered', {
    state: 'delivered',
    outputs: { reviewedDocx: fixture.files.reviewed, reportDocx: fixture.files.report,
      stats: { applied: 5, failed: 0, skipped: 0, reportOnly: 1 }, hashes: { reviewed: reviewedHash, report: reportHash } },
    planReview: { ...base.planReview, status: 'approved', decisions, approvedPlanHash: approvedHash,
      history: [...base.planReview.history, { at: '2026-12-14T09:40:00.000Z', kind: 'plan-approved',
        sourcePlanHash: planHash, approvedPlanHash: approvedHash, decisions: Object.values(decisions) }] },
  })
  const intake = { ...base, id: 'long-intake', contractKey: 'long-015-long-intake', state: 'intake_done',
    updatedAt: '2026-12-14T10:00:00.000Z' }
  delete intake.planPath
  delete intake.planReview
  delete intake.draft
  writeFileSync(join(sessionsDir, 'long-intake.json'), `${JSON.stringify(intake, null, 2)}\n`, { mode: 0o600 })
}

// The 017 layout has different assertions, but exercises the same document bytes and native launcher.
export { launch, playwright, setWidth, seedSessions, openRecord, pick, snapshot, walkPages, aggregate, exerciseSearch, exerciseLastPage }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
