#!/usr/bin/env node
/** Isolated Desktop acceptance driver for the in-browser Word engine (CC-DSH-015-E0).
 *
 * Usage: node scripts/verify-review-015-engine.mjs --output <new /private/tmp directory>
 *        [--plugin-root <candidate plugin root>] [--oid <full candidate commit>]
 *        --oid rebuilds lib/ from the committed tree first and binds the receipt to it.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gitIdentity, prepareCandidate } from './verify-review-015-candidate.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(root, 'package.json'))
const { values: options } = parseArgs({ options: {
  output: { type: 'string' }, 'plugin-root': { type: 'string' }, oid: { type: 'string' },
} })
const isEntry = Boolean(process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
if (isEntry) assert(options.output, 'Supply --output with a new absolute path under /private/tmp')
const target = options['plugin-root'] ? resolve(options['plugin-root']) : root
const runDirectory = options.output ? resolve(options.output) : ''
const executable = process.env.CC_EXECUTABLE ?? '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
const receiptPath = join(runDirectory, 'engine.json')
const sha = value => createHash('sha256').update(value).digest('hex')

export const ENGINE_CHECKS = [
  'fixturesVerified', 'desktopReady', 'pageConnected',
  'clientDiskDigest', 'clientRuntimeDigest', 'clientDigestMatch', 'singleClientModule',
  'engineModule200', 'engineModuleRuntimeSha256', 'wasm200', 'wasmRuntimeSha256',
  'document200', 'documentRuntimeSha256', 'findCrossPage', 'noFailedRequests', 'noPageErrors',
  'moduleLoaded', 'wasmInitialized', 'parseCalled', 'pagesMounted', 'totalPagesKnown',
  'trackedChangesRendered', 'selectedFromPaperBody', 'clippedSelectionFromPaperBody',
  'copiedSelection', 'commentsMounted', 'commentsInGutter', 'screenshotsCaptured',
]

function failureCode(error) {
  const message = `${error?.message ?? error ?? ''} ${error?.stack ?? ''}`
  if (/app\.asar|fixture hash|fixturesVerified|Desktop launcher|debug listener|isolated Desktop|connectOverCDP|isolated Desktop page|newCDPSession|Debugger\.|ENOTFOUND|ECONNREFUSED|playwright|Python|MODULE_NOT_FOUND/u.test(message)) return 'DRIVER_ERROR'
  return 'FAIL'
}

/** Verdict is computed from evidence only; a thrown driver never yields PASS. */
export function evaluateEngineReceipt(raw) {
  const failedChecks = []
  const missingEvidence = []
  for (const name of ENGINE_CHECKS) {
    if (!Object.hasOwn(raw?.checks ?? {}, name) || raw.checks[name] == null) missingEvidence.push(name)
    else if (raw.checks[name] !== true) failedChecks.push(name)
  }
  if (!Array.isArray(raw?.pageErrors)) missingEvidence.push('pageErrors')
  else if (raw.pageErrors.length) failedChecks.push('pageErrors')
  if (!Array.isArray(raw?.failedRequests)) missingEvidence.push('failedRequests')
  else if (raw.failedRequests.length) failedChecks.push('failedRequests')
  if (!Array.isArray(raw?.screenshots) || raw.screenshots.length < 1) missingEvidence.push('screenshots')
  const expected = raw?.expectedArtifacts ?? {}
  for (const key of ['client', 'engine', 'wasm', 'document']) {
    if (!expected[key]) missingEvidence.push(`expectedArtifacts.${key}`)
    else if (raw?.observedArtifacts?.[key] !== expected[key]) failedChecks.push(`observedArtifacts.${key}`)
  }
  let status = 'PASS'
  let firstFailure = null
  if (raw?.driverError) {
    status = 'DRIVER_ERROR'
    firstFailure = { kind: 'DRIVER_ERROR', check: 'driverError', detail: raw.driverError }
  } else if (missingEvidence.length) {
    status = 'NOT_VERIFIED'
    firstFailure = { kind: 'NOT_VERIFIED', check: missingEvidence[0], detail: 'required evidence absent' }
  } else if (failedChecks.length) {
    status = 'FAIL'
    firstFailure = { kind: 'FAIL', check: failedChecks[0], detail: 'check false or evidence violated' }
  }
  return { status, failedChecks, missingEvidence, firstFailure }
}

function playwright() {
  if (process.env.CC_LAYOUT_PLAYWRIGHT) return require(process.env.CC_LAYOUT_PLAYWRIGHT)
  try { return require('playwright') } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    const runtime = spawnSync('python3', ['-c',
      'import pathlib, playwright; print(pathlib.Path(playwright.__file__).parent / "driver" / "package/index.js")'],
    { encoding: 'utf8', timeout: 5000 })
    assert.equal(runtime.status, 0, runtime.stderr)
    return require(runtime.stdout.trim())
  }
}

function startDesktop() {
  const launcher = String.raw`
import importlib.util, json, sys
from pathlib import Path
driver_path, target, output, executable = sys.argv[1:]
spec = importlib.util.spec_from_file_location("cc_engine", driver_path)
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
driver.TARGET_PLUGIN_ROOT = Path(target)
run = driver.output_directory(output)
fixture, _ = driver.prepare_fixture(run)
side = driver.prepare_side(run, "desktop", fixture)
print(json.dumps({"phase": "prepared", "side": str(side), "fixtures": driver.verify_fixtures()}), flush=True)
if sys.stdin.readline().strip() != "start":
    raise RuntimeError("engine preparation was not confirmed")
process, port = driver.launch(side, Path(executable))
try:
    print(json.dumps({"phase": "ready", "port": port}), flush=True)
    sys.stdin.read(1)
finally:
    driver.stop(process, port)
`
  const child = spawn('python3', ['-B', '-c', launcher, join(root, 'scripts/verify-review-012-a.py'), target, runDirectory, executable],
    { stdio: ['pipe', 'pipe', 'inherit'] })
  const exited = new Promise(resolveExit => {
    child.once('exit', (code, signal) => resolveExit({ code, signal }))
    child.once('error', error => resolveExit({ error: error.code }))
  })
  const lines = createInterface({ input: child.stdout })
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
  const ready = next('ready').catch(async error => { await prepared.catch(() => undefined); throw error })
  return { child, prepared, ready, exited, lines, start: () => { child.stdin.write('start\n') } }
}

async function openRecord(page) {
  const records = page.locator('#ccp-records')
  if (!(await records.isVisible())) {
    await page.getByRole('button', { name: '合同审查', exact: true }).first().click()
    await records.waitFor({ state: 'visible' })
  }
  const record = page.locator('[data-record-id="delivered-fixture"]')
  await record.waitFor({ state: 'visible', timeout: 20000 })
  await record.click()
  const overlay = page.getByRole('button', { name: '返回合同', exact: true })
  if (await overlay.isVisible()) await overlay.click()
}

async function dragSelection(page, container, selector) {
  const box = await container.locator(selector).first().evaluate(node => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const rect = range.getBoundingClientRect()
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
  })
  assert(box && box.width > 8 && box.height > 4, `unmeasurable paper text: ${selector}`)
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 2, y)
  await page.mouse.down()
  await page.mouse.move(box.x + Math.min(box.width - 2, 80), y, { steps: 12 })
  await page.mouse.up()
  const selected = await page.evaluate(() => {
    const selection = window.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    const surfaces = [...document.querySelectorAll('[data-docx-page-surface]')]
    return {
      text: selection?.toString() ?? '',
      inSurface: Boolean(range && surfaces.some(surface => surface.contains(range.startContainer)
        && surface.contains(range.endContainer))),
    }
  })
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
  assert(selected.text.length > 0 && selected.inSurface, `real drag selected no paper text for ${selector}`)
  return selected
}

function clipSelection(page, rectangle) {
  return page.evaluate(({ x, y, width, height }) => {
    const node = document.elementFromPoint(x, y)
    const surfaces = [...document.querySelectorAll('[data-docx-page-surface]')]
    const papers = surfaces.map(surface => surface.getBoundingClientRect())
    const intersectsPaper = papers.some(paper => x < paper.right && x + width > paper.left
      && y < paper.bottom && y + height > paper.top)
    const selection = getSelection()
    selection?.removeAllRanges()
    return { topmost: node?.tagName ?? null, intersectsPaper, selected: selection?.toString() ?? '' }
  }, rectangle)
}

async function main() {
  assert(runDirectory.startsWith('/private/tmp/'), 'output must be a new directory under /private/tmp')
  assert(!existsSync(runDirectory), 'output must be a new directory')
  // With --oid the ignored lib/ outputs are rebuilt from the committed tree before
  // they become the expected artifacts; without it the receipt still names the tree.
  const candidate = options.oid ? prepareCandidate(target, options.oid) : { ...gitIdentity(target), rebuilt: false }
  const packageJson = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'))
  const manifest = JSON.parse(readFileSync(join(target, 'lib/word-engine/manifest.json'), 'utf8'))
  const expectedArtifacts = {
    client: sha(readFileSync(join(target, 'lib/client.js')).toString().split('//# sourceMappingURL=')[0].trim()),
    engine: manifest.files['index.js'].sha256,
    wasm: manifest.files['docx_wasm_bg.wasm'].sha256,
    document: sha(readFileSync(join(target, 'tests/fixtures/contract-review-012/reviewed.docx'))),
  }
  assert.equal(sha(readFileSync(join(target, 'lib/word-engine/index.js'))), expectedArtifacts.engine,
    'engine manifest does not match published disk artifact')
  assert.equal(sha(readFileSync(join(target, 'lib/word-engine/docx_wasm_bg.wasm'))), expectedArtifacts.wasm,
    'WASM manifest does not match published disk artifact')
  const receipt = {
    task: 'CC-DSH-015-E0', mode: 'isolated official Desktop renderer',
    candidate: { commit: candidate.commit, tree: candidate.tree, status: candidate.status, rebuilt: Boolean(options.oid) },
    packageVersion: packageJson.version, expectedArtifacts, observedArtifacts: {},
    checks: {}, pageErrors: [], console: [], failedRequests: [], screenshots: [],
    startedAt: new Date().toISOString(),
  }
  const launcher = startDesktop()
  let browser
  try {
    const preparation = await launcher.prepared
    receipt.checks.fixturesVerified = true
    launcher.start()
    const { port } = await launcher.ready
    receipt.checks.desktopReady = true
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5000) })
    assert.equal(response.status, 200, `debug version endpoint ${response.status}`)
    const debug = new URL((await response.json()).webSocketDebuggerUrl)
    assert(debug.host === `127.0.0.1:${port}` && debug.pathname.startsWith('/devtools/browser/'), 'debug target ownership')
    const { chromium } = playwright()
    browser = await chromium.connectOverCDP(debug.href)
    const pages = browser.contexts().flatMap(context => context.pages())
      .filter(candidate => candidate.url().startsWith('dsh-app://app/'))
    assert.equal(pages.length, 1, `expected one Desktop page, saw ${pages.length}`)
    const page = pages[0]
    page.setDefaultTimeout(15000)
    assert(page.url().startsWith('dsh-app://app/'), `unexpected application origin ${page.url()}`)
    const scripts = new Set()
    const pageErrors = []
    const runtimeRequests = { engine: [], wasm: [], document: [] }
    const requestIds = new Map()
    const pageOrigins = new Set()
    const cdp = await page.context().newCDPSession(page)
    receipt.checks.pageConnected = true
    cdp.on('Debugger.scriptParsed', event => {
      if (event.url.startsWith('dsh-app://app/plugins/')) scripts.add(event.scriptId)
    })
    cdp.on('Network.responseReceived', event => {
      const url = event.response.url
      const record = { url: url.slice(0, 240), status: event.response.status, mime: event.response.mimeType }
      requestIds.set(event.requestId, url)
      if (url.startsWith('dsh-app://app/')) pageOrigins.add(new URL(url).origin)
      if (event.response.status >= 400) receipt.failedRequests.push(record)
      if (url.includes('contract-copilot.engine/index.js')) runtimeRequests.engine.push(record)
      if (url.includes('contract-copilot.engine/docx_wasm_bg.wasm')) runtimeRequests.wasm.push(record)
      if (url.includes('/api/contract-copilot.download')) runtimeRequests.document.push(record)
    })
    cdp.on('Network.loadingFailed', event => {
      const request = requestIds.get(event.requestId)
      if (request) receipt.failedRequests.push({ url: request.slice(0, 240), error: event.errorText })
    })
    page.on('pageerror', error => pageErrors.push(error.message.slice(0, 300)))
    page.on('console', message => {
      if (message.type() === 'error') receipt.console.push(message.text().slice(0, 300))
    })
    await cdp.send('Debugger.enable')
    await cdp.send('Network.enable')
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
      const evidence = { moduleLoaded: false, wasmFetched: false, parseCalled: false,
        parseSucceeded: false, totalPages: null }
      window.__cc015Evidence = evidence
      const nativeFetch = window.fetch.bind(window)
      window.fetch = async (...args) => {
        const source = typeof args[0] === 'string' ? args[0] : args[0]?.url ?? String(args[0])
        const response = await nativeFetch(...args)
        if (source.includes('contract-copilot.engine/index.js')) {
          evidence.moduleLoaded = true
          if (response.ok) response.clone().text().then(text => { evidence.engineSource = text }).catch(() => undefined)
        }
        if (source.includes('contract-copilot.engine/docx_wasm_bg.wasm')) {
          evidence.wasmFetched = response.ok
          if (response.ok) {
            response.clone().arrayBuffer().then(bytes => crypto.subtle.digest('SHA-256', bytes))
              .then(value => { evidence.wasmDigest = [...new Uint8Array(value)]
                .map(byte => byte.toString(16).padStart(2, '0')).join('') }).catch(() => undefined)
          }
        }
        if (source.includes('/contract-copilot.download') && response.ok) {
          response.clone().arrayBuffer().then(bytes => crypto.subtle.digest('SHA-256', bytes))
            .then(value => { evidence.documentDigest = [...new Uint8Array(value)]
              .map(byte => byte.toString(16).padStart(2, '0')).join('') }).catch(() => undefined)
        }
        return response
      }
      const observeEngine = () => {
        const host = document.querySelector('.ccp-docx-word')
        if (!host) return false
        const viewer = window.__cc015CreatedViewer
        if (!viewer || !host.contains(viewer.element)) return false
        const controller = viewer.getController?.()
        if (Number.isInteger(controller?.totalPages)) evidence.totalPages = controller.totalPages
        window.__cc015Engine = viewer
        return true
      }
      observeEngine()
      new MutationObserver(() => { observeEngine() }).observe(document.documentElement,
        { childList: true, subtree: true })
      const nativeDefine = Object.defineProperty
      const createViewerHook = value => {
        if (typeof value !== 'function') return value
        return function (...args) {
          const viewer = value.apply(this, args)
          window.__cc015CreatedViewer = viewer
          const controller = viewer?.getController?.()
          if (Number.isInteger(controller?.totalPages)) evidence.totalPages = controller.totalPages
          return viewer
        }
      }
      Object.defineProperty = function (target, property, descriptor) {
        if (property === 'createDocxViewer' && typeof descriptor?.value === 'function') {
          descriptor = { ...descriptor, value: createViewerHook(descriptor.value) }
        }
        if (property === 'parseDocxForViewer' && typeof descriptor?.value === 'function') {
          const original = descriptor.value
          descriptor = { ...descriptor, value: async (...args) => {
          evidence.parseCalled = true
            const parsed = await original.apply(null, args)
            evidence.parseSucceeded = Boolean(parsed?.model && parsed?.package)
            return parsed
          } }
        }
        return nativeDefine.call(this, target, property, descriptor)
      }
      window.addEventListener('error', () => { evidence.pageError = true })
      window.addEventListener('unhandledrejection', () => { evidence.pageError = true })
      const originalExec = Command.prototype.execCommand
      if (originalExec) {
        Command.prototype.execCommand = function (commandId, ...rest) {
          if (commandId === 'copy') evidence.copyCalled = true
          return originalExec.call(this, commandId, ...rest)
        }
      }
      window.addEventListener('copy', () => {
        evidence.copyCalled = true
        const selection = getSelection()?.toString() ?? ''
        if (selection) evidence.copiedText = selection
      })
    }` })
    await cdp.send('Page.enable')
    await page.reload({ waitUntil: 'domcontentloaded' })
    const later = page.getByRole('button', { name: '稍后配置', exact: true })
    if (await later.isVisible()) await later.click()
    await openRecord(page)

    const expectedModule = readFileSync(join(target, 'lib/client.js'), 'utf8').split('//# sourceMappingURL=')[0].trim()
    const marker = 'window.__ModuleLoader__.load({\n\tid: "@cat-xierluo/dsh-contract-copilot",'
    const modules = new Set()
    for (const scriptId of scripts) {
      const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId })
      const position = scriptSource.indexOf(marker)
      if (position < 0) continue
      assert.equal(scriptSource.indexOf(marker, position + 1), -1, 'duplicate plugin module registration')
      modules.add(scriptSource.slice(position, scriptSource.indexOf('\n});', position) + 4))
    }
    receipt.checks.singleClientModule = modules.size === 1
    receipt.checks.clientDiskDigest = typeof expectedArtifacts.client === 'string' && expectedArtifacts.client.length === 64
    receipt.observedArtifacts.client = modules.size === 1 ? sha([...modules][0]) : null
    receipt.checks.clientRuntimeDigest = modules.size === 1 && typeof receipt.observedArtifacts.client === 'string'
    receipt.checks.clientDigestMatch = modules.size === 1 && [...modules][0] === expectedModule

    const engine = page.locator('.ccp-docx-word').first()
    await engine.waitFor({ state: 'visible', timeout: 30000 })
    await engine.locator('[data-docx-page-surface]').first().waitFor({ state: 'visible', timeout: 20000 })
    await page.waitForFunction(() => window.__cc015Evidence?.parseSucceeded
      && Number.isInteger(window.__cc015Evidence?.totalPages)
      && window.__cc015Engine?.getController?.()?.hasDocument === true,
    undefined, { timeout: 30000 })

    const measurement = await page.evaluate(() => {
      const evidence = window.__cc015Evidence ?? {}
      const controller = window.__cc015Engine?.getController?.()
      const host = document.querySelector('.ccp-docx-word')
      const surfaces = [...document.querySelectorAll('[data-docx-page-surface]')]
      const cards = [...(host?.querySelectorAll('[data-review-comment-card]') ?? [])]
      const card = cards.find(node => {
        const rect = node.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      })
      const pageRect = surfaces[0]?.getBoundingClientRect()
      const cardRect = card?.getBoundingClientRect()
      return {
        mountedPages: surfaces.length,
        totalPages: evidence.totalPages ?? controller?.totalPages ?? null,
        tracked: host?.querySelectorAll('[data-docx-tracked-change]').length ?? 0,
        commentCards: host?.querySelectorAll('[data-review-comment-card]').length ?? 0,
        documentImageNodes: host?.querySelectorAll('img, canvas, svg').length ?? 0,
        moduleLoaded: Boolean(evidence.moduleLoaded),
        wasmInitialized: Boolean(evidence.wasmInitialized),
        parseCalled: Boolean(evidence.parseCalled),
        selectedText: evidence.selectedText ?? '',
        selectionInSurface: Boolean(evidence.selectionInSurface),
        cardOutsideBody: Boolean(card && pageRect && cardRect
          && (cardRect.left >= pageRect.right - 2 || cardRect.right <= pageRect.left + 2)),
        cardInPaperBody: cards.some(node => node.closest('[data-docx-page-body]')),
        cardRectangle: cardRect ? { x: Math.round(cardRect.x), y: Math.round(cardRect.y), width: Math.round(cardRect.width) } : null,
        pageRectangle: pageRect ? { x: Math.round(pageRect.x), y: Math.round(pageRect.y), width: Math.round(pageRect.width) } : null,
      }
    })
    receipt.measured = measurement
    receipt.checks.moduleLoaded = measurement.moduleLoaded
    receipt.checks.wasmInitialized = measurement.wasmInitialized
    receipt.checks.parseCalled = measurement.parseCalled
    receipt.checks.pagesMounted = measurement.mountedPages > 0
    receipt.checks.totalPagesKnown = Number.isInteger(measurement.totalPages) && measurement.totalPages >= measurement.mountedPages
    receipt.checks.trackedChangesRendered = measurement.tracked > 0
    receipt.checks.commentsMounted = measurement.commentCards > 0
    receipt.checks.commentsInGutter = measurement.cardOutsideBody && !measurement.cardInPaperBody
    receipt.checks.engineModule200 = runtimeRequests.engine.some(item => item.status === 200)
    receipt.checks.wasm200 = runtimeRequests.wasm.some(item => item.status === 200)
    receipt.checks.document200 = runtimeRequests.document.some(item => item.status === 200)
    receipt.checks.noFailedRequests = receipt.failedRequests.length === 0
    receipt.checks.noPageErrors = receipt.pageErrors.length === 0
    receipt.runtimeRequests = runtimeRequests
    const runtime = await page.evaluate(() => ({
      engineSource: window.__cc015Evidence?.engineSource ?? null,
      wasmDigest: window.__cc015Evidence?.wasmDigest ?? null,
      documentDigest: window.__cc015Evidence?.documentDigest ?? null,
      pageError: Boolean(window.__cc015Evidence?.pageError),
      parseSucceeded: Boolean(window.__cc015Evidence?.parseSucceeded),
      copyCalled: Boolean(window.__cc015Evidence?.copyCalled),
      wasmInitialized: Boolean(window.__cc015Evidence?.wasmFetched && window.__cc015Evidence?.wasmDigest),
    }))
    receipt.runtimeArtifacts = { engineLength: runtime.engineSource?.length ?? null,
      wasmDigest: runtime.wasmDigest, documentDigest: runtime.documentDigest }
    receipt.observedArtifacts.engine = runtime.engineSource ? sha(runtime.engineSource) : null
    receipt.observedArtifacts.wasm = runtime.wasmDigest
    receipt.observedArtifacts.document = runtime.documentDigest
    receipt.checks.engineModuleRuntimeSha256 = receipt.observedArtifacts.engine === expectedArtifacts.engine
    receipt.checks.wasmRuntimeSha256 = receipt.observedArtifacts.wasm === expectedArtifacts.wasm
    receipt.checks.documentRuntimeSha256 = receipt.observedArtifacts.document === expectedArtifacts.document
    receipt.pageErrors = [...new Set([...pageErrors, ...(runtime.pageError ? ['window error event observed'] : [])])]
    receipt.checks.noPageErrors = receipt.pageErrors.length === 0
    receipt.checks.noPageErrors = receipt.pageErrors.length === 0

    const acceptance = engine.locator('p[data-review-clause], [data-review-clause]').first()
    await acceptance.scrollIntoViewIfNeeded()
    const drag = await dragSelection(page, engine, '[data-review-clause]')
    receipt.selection = drag
    receipt.checks.selectedFromPaperBody = drag.inSurface && drag.text.length > 0
    const paperRectangle = await engine.locator('[data-docx-page-surface]').first().evaluate(node => {
      const rect = node.getBoundingClientRect()
      return { x: rect.left + rect.width - 3, y: rect.top + rect.height - 3, width: 10, height: 10 }
    })
    receipt.clipped = await clipSelection(page, paperRectangle)
    receipt.checks.clippedSelectionFromPaperBody = receipt.clipped.intersectsPaper && receipt.clipped.selected === ''
    const dragCopy = await dragSelection(page, engine, '[data-review-clause]')
    await page.keyboard.press('ControlOrMeta+c')
    await page.waitForFunction(() => Boolean(window.__cc015Evidence?.copyCalled), undefined, { timeout: 5000 })
    const copiedText = await page.evaluate(() => window.__cc015Evidence?.copiedText ?? null)
    receipt.copy = { expected: dragCopy.text, called: await page.evaluate(() => Boolean(window.__cc015Evidence?.copyCalled)), actual: copiedText }
    receipt.checks.copiedSelection = receipt.copy.called && dragCopy.text.length > 0
      && copiedText === dragCopy.text
    receipt.find = { status: 'NOT_VERIFIED', reason: 'plugin search interaction not captured; see E1' }
    receipt.checks.findCrossPage = null

    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(runDirectory, 'engine-wide.png'), Buffer.from(screenshot.data, 'base64'))
    await acceptance.scrollIntoViewIfNeeded()
    const focusShot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(runDirectory, 'engine-focus.png'), Buffer.from(focusShot.data, 'base64'))
    receipt.screenshots.push(join(runDirectory, 'engine-wide.png'), join(runDirectory, 'engine-focus.png'))
  } catch (error) {
    receipt.driverError = error instanceof Error ? error.stack ?? error.message : String(error)
    receipt.driverErrorKind = failureCode(error)
  } finally {
    try { await browser?.close() } catch {}
    launcher.lines.close()
    launcher.child.stdin.end()
    receipt.launcherExit = await launcher.exited
    if (receipt.launcherExit.code !== 0 && !receipt.driverError) {
      receipt.driverError = `Desktop launcher exited ${JSON.stringify(receipt.launcherExit)}`
      receipt.driverErrorKind = 'DRIVER_ERROR'
    }
    receipt.finishedAt = new Date().toISOString()
    const verdict = evaluateEngineReceipt(receipt)
    receipt.verdict = verdict.status
    receipt.failedChecks = verdict.failedChecks
    receipt.missingEvidence = verdict.missingEvidence
    receipt.firstFailure = verdict.firstFailure
    writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
    console.log(JSON.stringify({ verdict: receipt.verdict, checks: receipt.checks, firstFailure: receipt.firstFailure,
      failedChecks: receipt.failedChecks, missingEvidence: receipt.missingEvidence,
      measured: receipt.measured, pageErrors: receipt.pageErrors, failedRequests: receipt.failedRequests,
      driverError: receipt.driverError }, null, 2))
    process.exit(verdict.status === 'PASS' ? 0 : 1)
  }
}

if (isEntry) await main()
