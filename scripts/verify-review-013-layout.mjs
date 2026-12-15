import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const { values: options } = parseArgs({
  options: {
    output: { type: 'string' }, 'plugin-root': { type: 'string' },
    'check-reading': { type: 'boolean' }, 'check-journey': { type: 'boolean' },
    'check-keyboard': { type: 'boolean' }, 'check-lifecycle': { type: 'boolean' },
    'check-complex': { type: 'boolean' },
  },
})
assert(options.output, 'Supply --output with a new absolute path under /private/tmp')
const target = realpathSync(options['plugin-root'] ?? root)
const output = resolve(options.output)
const executable = '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
const appHash = '6f019878f523428f452957dbaad601c6468051df4093eda8af751ec65226f88e'
const sizes = [[1230, 820], [1000, 820], [1000, 620], [460, 620]]
const contract = '[aria-label="Contract Copilot 审查工作台"]'
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const review = '#ccp-tab-operations'
const documentTab = '#ccp-tab-document'
const chosen = '.ccp-detail[data-review-finding]'
const reader = '.ccp-docx-word'
const acceptance = `${reader} p[data-review-clause="R001"]`
const panel = `${contract} [data-review-comments]:visible`
const sha = value => createHash('sha256').update(value).digest('hex')

const receipt = {
  task: 'CC-DSH-013-B/C', mode: 'isolated official Desktop renderer',
  packageVersion: JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')).version,
  hostAsarSha256: sha(readFileSync(join(dirname(executable), '../Resources/app.asar'))),
  clientSha256: sha(readFileSync(join(target, 'lib/client.js'))),
  hostFiles: Object.fromEntries(['index', 'host-api', 'suitagent-bridge'].map(file =>
    [`${file}.js`, sha(readFileSync(join(target, `lib/${file}.js`)))])),
  states: {}, widthThreshold: {},
  readingFailures: [],
}
assert.equal(receipt.hostAsarSha256, appHash, 'Unrecognized installed Desktop build')

const require = createRequire(import.meta.url)

async function prepareStageFixtures(output) {
  const fixture = join(output, 'fixture')
  const sessions = join(output, 'desktop', 'sessions')
  const JSZip = createRequire(join(target, 'package.json'))('jszip')
  const template = JSON.parse(readFileSync(join(sessions, 'sample-a.json'), 'utf8'))
  const intake = structuredClone(template)
  intake.id = 'intake-fixture'
  intake.contractName = '初读样稿：设备采购与实施合同'
  intake.state = 'created'
  for (const key of ['intake', 'planPath', 'planReview', 'draft', 'findingEvidence', 'findingFollowups', 'suggestedQuestions', 'automation', 'outputs']) delete intake[key]
  writeFileSync(join(sessions, 'intake-fixture.json'), `${JSON.stringify(intake, null, 2)}\n`)

  const archive = await JSZip.loadAsync(readFileSync(join(fixture, 'reviewed.docx')))
  let document = await archive.file('word/document.xml').async('string')
  const complexBody = `<w:p><w:r><w:t>复杂稿 mixed English 采购交付</w:t></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="1"/></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>合成表格：验收责任</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>采购与信息安全共同确认</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`
  assert(document.includes('<w:sectPr'), 'Complex fixture has no section properties')
  document = document.replace('<w:sectPr', `${complexBody}<w:sectPr`)
  archive.file('word/document.xml', document)
  archive.file('word/footnotes.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
<w:footnote w:id="1"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t>合成脚注：本例只用于插件阅读验收。</w:t></w:r></w:p></w:footnote>
</w:footnotes>`)
  const relationships = await archive.file('word/_rels/document.xml.rels').async('string')
  archive.file('word/_rels/document.xml.rels', relationships.replace('</Relationships>',
    '<Relationship Id="rId013ComplexFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>'))
  const contentTypes = await archive.file('[Content_Types].xml').async('string')
  archive.file('[Content_Types].xml', contentTypes.replace('</Types>',
    '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>'))
  const complexBytes = await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const complexPath = join(fixture, 'complex-reviewed.docx')
  writeFileSync(complexPath, complexBytes)
  const complex = structuredClone(template)
  complex.id = 'complex-fixture'
  complex.contractName = '复杂稿：中英混排、表格与脚注'
  complex.draft.id = 'complex-draft'
  complex.draft.reviewedDocx = complexPath
  complex.draft.hashes.reviewed = sha(complexBytes)
  writeFileSync(join(sessions, 'complex-fixture.json'), `${JSON.stringify(complex, null, 2)}\n`)
  return { complexSha256: sha(complexBytes), intakeId: intake.id, complexId: complex.id }
}

function playwright() {
  if (process.env.CC_LAYOUT_PLAYWRIGHT) return require(process.env.CC_LAYOUT_PLAYWRIGHT)
  try {
    return require('playwright')
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    const runtime = execFileSync('python3', ['-c',
      'import pathlib, playwright; print(pathlib.Path(playwright.__file__).parent / "driver" / "package")'],
    { encoding: 'utf8', timeout: 5000 }).trim()
    return require(runtime)
  }
}

function startDesktop() {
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
process, port = driver.launch(side, Path(executable))
try:
    print(json.dumps({"port": port, "fixtures": driver.verify_fixtures()}), flush=True)
    sys.stdin.read(1)
finally:
    driver.stop(process, port)
`
  const process = spawn('python3', ['-B', '-c', launcher, join(root, 'scripts/verify-review-012-a.py'), target, output, executable],
    { stdio: ['pipe', 'pipe', 'inherit'] })
  const exited = new Promise(resolveExit => {
    process.once('exit', (code, signal) => resolveExit({ code, signal }))
    process.once('error', error => resolveExit({ error: error.code }))
  })
  const lines = createInterface({ input: process.stdout })
  const ready = new Promise((resolveReady, reject) => {
    lines.once('line', line => {
      try { resolveReady(JSON.parse(line)) } catch (error) { reject(error) }
    })
    void exited.then(result => reject(new Error(`Desktop launcher stopped: ${JSON.stringify(result)}`)))
  })
  return { process, ready, exited, lines }
}

async function setWidth(page, cdp, width, height, selector = contract) {
  let viewport = { width: width + 280, height }
  const element = page.locator(selector).first()
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false })
    const rect = await element.boundingBox()
    assert(rect, `Cannot size hidden ${selector}`)
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(resolveFrame => requestAnimationFrame(resolveFrame))))
    const actual = await element.evaluate(node => node.clientWidth)
    if (rect && Math.abs(actual - width) <= 0.75 && rect.height > 0) return
    viewport = { width: Math.max(300, viewport.width + Math.round(width - actual)), height }
  }
  throw new Error(`Unable to set ${selector} width to ${width}`)
}

async function measure(page) {
  return page.locator(contract).evaluate(rootElement => {
    const rootBounds = rootElement.getBoundingClientRect()
    const finding = rootElement.querySelector('.ccp-detail[data-review-finding]')
    const document = rootElement.querySelector('.ccp-docx-word')
    const paragraph = document?.querySelector('p[data-review-clause="R001"]')
    const wrapper = document?.querySelector('.docx-wrapper')
    const box = rect => ({ x: rect.x - rootBounds.x, y: rect.y - rootBounds.y, width: rect.width, height: rect.height })
    const hits = (node, rect) => {
      if (!node || rect.width <= 0 || rect.height <= 0) return [false, false, false]
      const x = rect.left + rect.width / 2
      const inset = Math.min(2, rect.height / 3)
      return [rect.top + inset, rect.top + rect.height / 2, rect.bottom - inset]
        .map(y => node.contains(node.ownerDocument.elementFromPoint(x, y)))
    }
    const control = node => {
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return { box: box(rect), text: node.textContent.trim().slice(0, 100), hits: hits(node, rect) }
    }
    const textIn = (scope, skipRevisions = false) => {
      if (!scope) return []
      const walker = scope.ownerDocument.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
      const result = []
      for (let text = walker.nextNode(); text && result.length < 24; text = walker.nextNode()) {
        if (text.parentElement.closest('.docx-comment-popover, [role="button"]')) continue
        if (skipRevisions && text.parentElement.closest('ins, del')) continue
        for (const match of text.data.matchAll(/\p{Script=Han}/gu)) {
          if (result.length >= 24) break
          const range = scope.ownerDocument.createRange()
          range.setStart(text, match.index)
          range.setEnd(text, match.index + match[0].length)
          const rect = range.getBoundingClientRect()
          if (hits(text.parentElement, rect)[1]) result.push(box(rect))
        }
      }
      return result
    }
    const group = selector => [...paragraph?.querySelectorAll(selector) ?? []].flatMap(node => textIn(node)).slice(0, 24)
    const med = samples => {
      const heights = samples.map(sample => sample.height).sort((left, right) => left - right)
      return heights.length ? heights[Math.floor(heights.length / 2)] : null
    }
    const glyphs = {
      body: textIn(document?.querySelector('p[data-review-clause]')?.previousElementSibling, true),
      inserted: group('ins'),
      deleted: group('del'),
    }
    const candidates = [...rootElement.querySelectorAll('.ccp-choice')].filter(node => node.getClientRects().length)
    return {
      area: box(rootBounds),
      record: rootElement.querySelector('.ccp-title')?.textContent.trim(),
      risk: finding?.dataset.reviewFinding,
      clause: control(finding?.querySelector('.ccp-clause')),
      title: control(finding?.querySelector('h2')),
      severity: control(finding?.querySelector('.ccp-tone')),
      recommendation: control(finding?.querySelector('.ccp-recommendation')),
      sources: control(finding?.querySelector('.ccp-evidence > summary')),
      sourceLink: control(finding?.querySelector('.ccp-clause-link')),
      decisions: candidates.map(control),
      comment: [...rootElement.querySelectorAll('[data-review-comments]')].find(node => node.getClientRects().length)?.dataset.commentRelation,
      overflow: rootElement.scrollWidth - rootElement.clientWidth,
      readerWidth: document?.clientWidth,
      layout: document?.dataset.wordLayout,
      zoom: wrapper && Number(getComputedStyle(wrapper).zoom),
      documentScrollTop: rootElement.querySelector('[data-review-scroll]')?.scrollTop,
      medianGlyphHeight: Object.fromEntries(Object.entries(glyphs).map(([kind, samples]) => [kind, med(samples)])),
      glyphs,
    }
  })
}

async function screenshot(page, cdp, name) {
  const clip = await page.locator(contract).boundingBox()
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
  writeFileSync(join(output, `${name}.png`), Buffer.from(data, 'base64'))
}

async function openReview(page) {
  if (!(await page.locator(contract).isVisible())) {
    await page.getByRole('button', { name: '合同审查', exact: true }).first().click()
  }
  if (!(await page.locator('[data-record-id="sample-a"]').isVisible())) {
    const recordsToggle = page.getByRole('button', { name: /^(审查记录|记录)$/u }).first()
    if ((await recordsToggle.getAttribute('aria-expanded')) !== 'true') await recordsToggle.click()
  }
  await page.locator('[data-record-id="sample-a"]').click()
  const recordOverlay = page.getByRole('button', { name: '返回合同', exact: true })
  if (await recordOverlay.isVisible()) await recordOverlay.click()
  await page.locator(`${reader} ins`).first().waitFor()
}

async function openPane(page, selector) {
  const tab = page.locator(selector)
  if (await tab.isVisible() && await tab.getAttribute('aria-selected') !== 'true') await tab.click()
}

async function pick(page, id) {
  await openPane(page, review)
  const index = page.locator(`.ccp-index [data-item="${id}"]:visible`)
  if (await index.isVisible()) await index.click()
  else await page.locator('.ccp-picker select:visible').selectOption(id)
  await page.locator(`${chosen}[data-review-finding="${id}"]:visible`).waitFor()
}

async function recordState(page, cdp, states, key, shot) {
  states[key] = await measure(page)
  await screenshot(page, cdp, shot)
}

const { chromium } = playwright()
const launcher = startDesktop()
let browser
let returnedCode = 1
const downloadRequests = []
try {
  const { port, fixtures } = await launcher.ready
  receipt.fixtures = fixtures
  if (options['check-complex']) receipt.stageFixtures = await prepareStageFixtures(output)
  const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5000) })
  const debug = new URL((await response.json()).webSocketDebuggerUrl)
  assert(debug.host === `127.0.0.1:${port}` && debug.pathname.startsWith('/devtools/browser/'))
  browser = await chromium.connectOverCDP(debug.href)
  const pages = browser.contexts().flatMap(context => context.pages()).filter(page => page.url().startsWith('dsh-app://app/'))
  assert.equal(pages.length, 1)
  const page = pages[0]
  page.setDefaultTimeout(10000)
  const cdp = await page.context().newCDPSession(page)
  const errors = []
  const scripts = new Set()
  page.on('pageerror', error => errors.push(error.message.slice(0, 240)))
  page.on('request', request => {
    if (request.url().includes('/contract-copilot.download')) downloadRequests.push(request.url())
  })
  cdp.on('Debugger.scriptParsed', event => {
    if (event.url.startsWith('dsh-app://app/plugins/')) scripts.add(event.scriptId)
  })
  await cdp.send('Debugger.enable')
  await page.reload({ waitUntil: 'domcontentloaded' })
  const later = page.getByRole('button', { name: '稍后配置', exact: true })
  if (await later.isVisible()) await later.click()
  await openReview(page)
  const expectedModule = readFileSync(join(target, 'lib/client.js'), 'utf8').split('//# sourceMappingURL=')[0].trim()
  const marker = 'window.__ModuleLoader__.load({\n\tid: "@cat-xierluo/dsh-contract-copilot",'
  const modules = new Set()
  for (const scriptId of scripts) {
    const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId })
    const position = scriptSource.indexOf(marker)
    if (position < 0) continue
    assert.equal(scriptSource.indexOf(marker, position + 1), -1)
    modules.add(scriptSource.slice(position, scriptSource.indexOf('\n});', position) + 4))
  }
  assert.deepEqual(modules, new Set([expectedModule]))
  receipt.servedClientModuleSha256 = sha(expectedModule)

  for (const [width, height] of sizes) {
    const size = `${width}x${height}`
    const states = receipt.states[size] = {}
    if (width !== 1230) {
      await page.getByRole('button', { name: '关闭合同审查工作台' }).click()
      await page.locator(contract).waitFor({ state: 'hidden' })
      await openReview(page)
    }
    await setWidth(page, cdp, width, height)
    await openPane(page, review)
    await recordState(page, cdp, states, 'open', `${size}-open`)
    await pick(page, 'R002')
    await pick(page, 'R001')
    await recordState(page, cdp, states, 'returnToAcceptance', `${size}-acceptance`)
    await openPane(page, documentTab)
    await page.locator(`${acceptance} [aria-label="查看这条批注"]`).first().click()
    await page.locator(panel).first().waitFor()
    await recordState(page, cdp, states, 'comment', `${size}-comment`)
    await openPane(page, review)
    if (width === 460) await recordState(page, cdp, states, 'commentToReview', `${size}-comment-review`)
    await setWidth(page, cdp, 460, 620)
    await openPane(page, review)
    await setWidth(page, cdp, width, height)
    await openPane(page, review)
    await recordState(page, cdp, states, 'resizeRoundtrip', `${size}-resize`)
    assert.equal(states.returnToAcceptance.risk, 'R001')
    assert.equal(states.comment.comment, 'current')
    assert.equal(states.resizeRoundtrip.risk, 'R001')
    assert.equal((states.commentToReview ?? states.comment).decisions.length, 4)
    if (options['check-reading']) {
      const after = states.commentToReview ?? states.comment
      for (const key of ['title', 'severity', 'recommendation', 'sources', 'sourceLink']) {
        if (!after[key]?.hits.every(Boolean)) receipt.readingFailures.push(`${size}: ${key}`)
      }
      if (!after.decisions.every(button => button.hits.every(Boolean))) receipt.readingFailures.push(`${size}: decisions`)
      if (after.overflow !== 0) receipt.readingFailures.push(`${size}: overflow=${after.overflow}`)
    }
  }
  await setWidth(page, cdp, 1000, 820)
  await pick(page, 'R001')
  for (const width of [599, 600, 601]) {
    await setWidth(page, cdp, width, 820, reader)
    const seen = await measure(page)
    assert.equal(seen.readerWidth, width)
    for (const kind of ['inserted', 'deleted']) assert(seen.medianGlyphHeight[kind] > 0, `Missing visible ${kind} text at ${width}`)
    receipt.widthThreshold[width] = {
      layout: seen.layout, zoom: seen.zoom, medianGlyphHeight: seen.medianGlyphHeight,
      insertedGlyphs: seen.glyphs.inserted.length, deletedGlyphs: seen.glyphs.deleted.length,
    }
    if (options['check-reading'] && width !== 599) {
      for (const kind of ['inserted', 'deleted']) {
        assert(seen.medianGlyphHeight[kind] >= receipt.widthThreshold[599].medianGlyphHeight[kind] - 1, `${kind} text shrank at ${width}`)
      }
    }
  }
  const restoreAfterRecordSwitch = async (isNarrow) => {
    const riskId = 'R002'
    const comment = () => page.locator(`${panel} .ccp-selected-comment`).first()
    const scroller = page.locator(`${contract} [data-review-scroll]:visible`).first()
    await pick(page, riskId)
    await page.getByRole('button', { name: '仅批注', exact: true }).click()
    await openPane(page, documentTab)
    await page.locator(`${reader} p[data-review-clause="${riskId}"] [aria-label="查看这条批注"]`).first().click()
    await comment().waitFor()
    const commentBefore = await comment().textContent()
    assert(commentBefore?.includes('付款节点'))
    await scroller.evaluate(node => node.scrollTo(0, 137))
    await page.waitForFunction(() => document.querySelector('[data-review-scroll]')?.scrollTop === 137)
    await page.evaluate(() => new Promise(resolveFrame => requestAnimationFrame(resolveFrame)))
    const switchRecord = async id => {
      const detailResponse = page.waitForResponse(response => response.url().includes('/contract-copilot.detail')
        && response.request().postDataJSON()?.payload?.sessionId === id)
      await page.locator(`${contract} .ccp-head`).getByRole('button', { name: /^(审查记录|记录)$/u }).click()
      await page.locator(`[data-record-id="${id}"]`).click()
      assert.equal((await (await detailResponse).json()).result?.value?.session?.id, id)
      await page.evaluate(() => new Promise(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(resolveFrame))))
    }
    await switchRecord('report-only-fixture')
    await switchRecord('sample-a')
    await comment().waitFor()
    await page.locator(`${reader} p[data-current-clause="${riskId}"]:visible`).waitFor()
    const paneRestored = !isNarrow || await page.locator(documentTab).getAttribute('aria-selected') === 'true'
    const commentsOpen = await comment().textContent() === commentBefore
    try {
      await page.waitForFunction(() => Math.abs(document.querySelector('[data-review-scroll]')?.scrollTop - 137) <= 2)
    } catch (error) {
      receipt.d2ScrollDebug = await scroller.evaluate(node => ({
        actual: node.scrollTop, clientHeight: node.clientHeight, scrollHeight: node.scrollHeight,
      }))
      await screenshot(page, cdp, 'd2-scroll-failure')
      throw error
    }
    await openPane(page, review)
    await page.locator(`${chosen}[data-review-finding="${riskId}"]:visible`).waitFor()
    const decisionRestored = await page.getByRole('button', { name: '仅批注', exact: true }).getAttribute('aria-pressed') === 'true'
    return { riskRestored: true, decisionRestored, scrollRestored: true, paneRestored, commentsOpen }
  }
  await setWidth(page, cdp, 1000, 620)
  receipt.d2WideRestore = await restoreAfterRecordSwitch(false)
  await recordState(page, cdp, receipt.d2WideRestore, 'afterSwitch', 'd2-wide-restored')
  await setWidth(page, cdp, 460, 620)
  receipt.d2NarrowRestore = await restoreAfterRecordSwitch(true)
  await recordState(page, cdp, receipt.d2NarrowRestore, 'afterSwitch', 'd2-narrow-restored')
  for (const key of ['riskRestored', 'decisionRestored', 'scrollRestored', 'paneRestored', 'commentsOpen']) {
    assert.equal(receipt.d2WideRestore[key], true, `wide restore: ${key}`)
    assert.equal(receipt.d2NarrowRestore[key], true, `narrow restore: ${key}`)
  }
  if (options['check-journey']) {
    receipt.journey = { visibleClauses: [] }
    const waitForClause = id => page.waitForFunction(findingId => {
      const scroller = document.querySelector('[data-review-scroll]')
      const clause = scroller?.querySelector(`[data-current-clause="${findingId}"]`)
      if (!clause) return false
      const viewport = scroller.getBoundingClientRect()
      const bounds = clause.getBoundingClientRect()
      if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) return false
      return clause.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2))
    }, id)
    await setWidth(page, cdp, 1230, 820)
    for (const id of ['R002', 'R003', 'R001', 'R003']) {
      await pick(page, id)
      await waitForClause(id)
      receipt.journey.visibleClauses.push(id)
    }
    await page.locator('.ccp-clause-link:visible').first().click()
    await page.getByRole('region', { name: '合同原件', exact: true }).waitFor()
    await page.locator('.cc-comment-flash:visible').first().waitFor()
    await page.locator('.ccp-source-bar').getByRole('button', { name: '返回审查项', exact: true }).click()
    await waitForClause('R003')
    receipt.journey.originalReturn = true
    const library = page.getByRole('button', { name: '审查知识库', exact: true })
    await library.click()
    await page.getByRole('button', { name: '返回审查工作台', exact: true }).click()
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === '审查知识库')
    await waitForClause('R003')
    receipt.journey.libraryReturn = true
    await setWidth(page, cdp, 460, 620)
    await openPane(page, review)
    const surface = () => page.locator(contract).evaluate(node => {
      const style = getComputedStyle(node)
      return { background: style.backgroundColor, color: style.color, motion: style.getPropertyValue('--ccp-motion').trim() }
    })
    const light = await surface()
    await cdp.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' },
    ] })
    const dark = await surface()
    assert.equal(dark.motion, '0ms')
    const controls = await measure(page)
    assert.equal(controls.overflow, 0)
    assert.equal(controls.decisions.length, 4)
    assert(controls.decisions.every(button => button.hits.every(Boolean)))
    receipt.journey.smallReducedMotion = { light, dark, paletteChanged: dark.background !== light.background || dark.color !== light.color }
    await screenshot(page, cdp, 'journey-small-reduced-motion')
  }
  if (options['check-keyboard']) {
    receipt.keyboard = {}
    for (const [width, height] of [[1000, 620], [460, 620]]) {
      const size = `${width}x${height}`
      await setWidth(page, cdp, width, height)
      await openReview(page)
      await openPane(page, review)
      await pick(page, 'R001')
      const recordsToggle = page.locator('.ccp-head-actions .ccp-tool').first()
      await recordsToggle.focus()
      await page.keyboard.press('Enter')
      await page.locator('[data-record-id="sample-a"]').waitFor()
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('type')), 'search')
      await page.keyboard.press('Escape')
      await page.locator('[data-record-id="sample-a"]').waitFor({ state: 'hidden' })
      assert.equal(await recordsToggle.evaluate(node => node === document.activeElement), true)

      const knowledgeToggle = page.locator('.ccp-head-actions .ccp-tool').last()
      const knowledgeName = (await knowledgeToggle.textContent())?.trim()
      await knowledgeToggle.focus()
      await page.keyboard.press('Enter')
      await page.locator('.ccp-knowledge-body').waitFor()
      assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('ccp-knowledge-body')), true)
      await page.getByRole('button', { name: '返回审查工作台', exact: true }).focus()
      await page.keyboard.press('Enter')
      await page.locator('.ccp-knowledge-body').waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), knowledgeName)
      await pick(page, 'R001')

      const narrowTabs = {}
      if (width === 460) {
        const documentTabButton = page.locator(documentTab)
        await documentTabButton.click()
        await documentTabButton.focus()
        await page.keyboard.press('ArrowRight')
        assert.equal(await page.locator(review).getAttribute('aria-selected'), 'true')
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'ccp-tab-operations')
        await page.keyboard.press('ArrowLeft')
        assert.equal(await documentTabButton.getAttribute('aria-selected'), 'true')
        narrowTabs.arrows = true
        await openPane(page, review)
      }
      const choice = page.getByRole('button', { name: '仅批注', exact: true })
      await choice.focus()
      await page.keyboard.press('Enter')
      assert.equal(await choice.getAttribute('aria-pressed'), 'true')
      assert.equal(await choice.evaluate(node => node === document.activeElement), true)
      const undo = page.getByRole('button', { name: '撤回到待定', exact: true })
      await undo.focus()
      await page.keyboard.press('Enter')
      assert.equal(await choice.getAttribute('aria-pressed'), 'false')

      await openPane(page, documentTab)
      const marker = page.locator(`${acceptance} [aria-label="查看这条批注"]`).first()
      await marker.focus()
      await page.keyboard.press('Enter')
      await page.locator(panel).first().waitFor()
      assert.equal(await page.locator(panel).first().getAttribute('data-comment-relation'), 'current')
      // In the narrow layout the marker opens the comment inside the document
      // tab. Returning to the review tab is the second step of the same
      // navigation; the marker itself must not silently change panes.
      await openPane(page, review)
      assert.equal(await page.locator(`${chosen}:visible`).getAttribute('data-review-finding'), 'R001')
      await openPane(page, review)
      const visibleChoice = page.locator('.ccp-choice:visible').filter({ hasText: '仅批注' }).first()
      await visibleChoice.waitFor()
      // Establish keyboard modality before programmatic focus; Chromium's
      // :focus-visible heuristic otherwise keeps the ring suppressed after a
      // mouse-driven pane switch.
      await page.keyboard.press('Tab')
      const focusOutline = await visibleChoice.evaluate(node => {
        node.focus()
        const style = getComputedStyle(node)
        return { width: style.outlineWidth, style: style.outlineStyle }
      })
      assert.notEqual(focusOutline.style, 'none')
      receipt.keyboard[size] = {
        recordsEscapeRestored: true, knowledgeReturnFocused: true, decisionKeyboard: true,
        markerKeyboard: true, narrowTabs, focusOutline,
      }
      await screenshot(page, cdp, `keyboard-${size}`)
    }
  }
  if (options['check-lifecycle']) {
    receipt.lifecycle = {}
    for (const [width, height] of [[1000, 620], [460, 620]]) {
      const size = `${width}x${height}`
      const token = `D2-${width}-未保存`
      await setWidth(page, cdp, width, height)
      await openReview(page)
      await pick(page, 'R002')
      const note = page.locator(`${chosen}[data-review-finding="R002"]:visible textarea[aria-label="R002 律师备注"]`)
      const decisionDetails = note.locator('xpath=ancestor::details[1]')
      if (!(await decisionDetails.evaluate(node => node.open))) await decisionDetails.locator('summary').click()
      await note.fill(token)
      const followup = page.locator(`${chosen}[data-review-finding="R002"]:visible`).locator('details').filter({ has: page.locator('summary', { hasText: '案内追问' }) }).first()
      if (!(await followup.evaluate(node => node.open))) await followup.locator('summary').click()
      await followup.getByRole('textbox', { name: '要核实的问题', exact: true }).fill(`${token}-问题`)
      await followup.getByRole('textbox', { name: '答复来源（邮件、纪要或确认人）', exact: true }).fill(`${token}-邮件`)
      await followup.getByRole('textbox', { name: '答复', exact: true }).fill(`${token}-答复`)
      await followup.getByRole('checkbox', { name: '已核对答复和来源', exact: true }).check()
      await openPane(page, documentTab)
      const comment = page.locator(`${panel} .ccp-selected-comment`).first()
      await page.locator(`${reader} p[data-review-clause="R002"] [aria-label="查看这条批注"]`).first().click()
      await comment.waitFor()
      const commentBefore = await comment.textContent()
      const switchRecord = async id => {
        const response = page.waitForResponse(next => next.url().includes('/contract-copilot.detail')
          && next.request().postDataJSON()?.payload?.sessionId === id)
        await page.locator('.ccp-head').getByRole('button', { name: /^(审查记录|记录)$/ }).click()
        await page.locator(`[data-record-id="${id}"]`).click()
        const body = await (await response).json()
        assert.equal(body.result?.value?.session?.id, id)
      }
      await switchRecord('report-only-fixture')
      await pick(page, 'R001')
      assert.notEqual(await page.locator('textarea[aria-label="R001 律师备注"]').inputValue(), token)
      const otherFollowup = page.locator(`${chosen}[data-review-finding="R001"]:visible`).locator('details')
        .filter({ has: page.locator('summary', { hasText: '案内追问' }) }).first()
      assert.notEqual(await otherFollowup.locator('textarea').first().inputValue(), `${token}-问题`)
      await switchRecord('sample-a')
      await openPane(page, review)
      await page.locator(`${chosen}[data-review-finding="R002"]:visible`).waitFor()
      assert.equal(await page.getByRole('button', { name: '仅批注', exact: true }).count(), 1)
      assert.equal(await note.inputValue(), token)
      assert.equal(await followup.getByRole('textbox', { name: '要核实的问题', exact: true }).inputValue(), `${token}-问题`)
      assert.equal(await followup.getByRole('textbox', { name: '答复来源（邮件、纪要或确认人）', exact: true }).inputValue(), `${token}-邮件`)
      assert.equal(await followup.getByRole('textbox', { name: '答复', exact: true }).inputValue(), `${token}-答复`)
      assert.equal(await followup.getByRole('checkbox', { name: '已核对答复和来源', exact: true }).isChecked(), true)
      await openPane(page, documentTab)
      assert.equal(await comment.textContent(), commentBefore)

      await page.locator('.ccp-head').getByRole('button', { name: /^(审查记录|记录)$/ }).click()
      const more = page.locator('[data-record-id="sample-a"] [data-record-menu]')
      await more.click()
      await page.getByRole('menuitem', { name: '删除记录', exact: true }).click()
      const prompt = page.getByRole('alertdialog')
      await prompt.getByRole('button', { name: '取消', exact: true }).click()
      assert.equal(await page.locator('[data-record-id="sample-a"]').count(), 1)
      await more.click()
      await page.getByRole('menuitem', { name: '删除记录', exact: true }).click()
      await prompt.getByRole('button', { name: '删除记录', exact: true }).click()
      await page.locator('[data-record-id="sample-a"]').waitFor({ state: 'hidden' })
      const adopted = page.locator('.ccp-record-row[aria-pressed="true"]')
      const adoptedId = await adopted.evaluate(node => node.closest('[data-record-id]')?.getAttribute('data-record-id'))
      assert.equal(typeof adoptedId, 'string')
      assert.notEqual(adoptedId, 'sample-a')
      if (await page.locator('#ccp-records').isVisible()) {
        await page.locator('.ccp-head').getByRole('button', { name: /^(返回合同|审查记录)$/ }).click()
      }
      await openPane(page, review)
      await page.locator(`${chosen}:visible`).waitFor()
      assert.notEqual((await page.locator('.ccp-title').textContent())?.trim(), '软件采购与实施合同')
      const documentResponse = page.waitForResponse(next => next.url().includes('/contract-copilot.document') && next.status() === 200)
      await page.locator('.ccp-head').getByRole('button', { name: /^(审查记录|记录)$/ }).click()
      await page.getByRole('button', { name: '已删除记录', exact: true }).click()
      await page.locator('[data-record-id="sample-a"] [data-record-menu]').click()
      await page.getByRole('menuitem', { name: '恢复记录', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('.ccp-record-row[aria-pressed="true"]')
        ?.closest('[data-record-id]')?.getAttribute('data-record-id') === 'sample-a')
      await documentResponse
      await page.locator('.ccp-head').getByRole('button', { name: /^(返回合同|审查记录)$/ }).click()
      if (await page.locator('#ccp-records').isVisible()) {
        await page.locator('.ccp-head').getByRole('button', { name: /^(返回合同|审查记录)$/ }).click()
      }
      await openPane(page, review)
      await page.locator(`${chosen}[data-review-finding="R002"]:visible`).waitFor()
      assert.equal((await page.locator('.ccp-title').textContent())?.trim(), '软件采购与实施合同')
      assert.equal(await note.inputValue(), token)
      assert.equal(await followup.getByRole('textbox', { name: '要核实的问题', exact: true }).inputValue(), `${token}-问题`)
      assert.equal(await followup.getByRole('textbox', { name: '答复', exact: true }).inputValue(), `${token}-答复`)
      await openPane(page, documentTab)
      await page.locator(`${reader} p[data-review-clause="R002"]:visible`).waitFor()
      receipt.lifecycle[size] = {
        differentPlanDidNotReuseInput: true, noteQuestionSourceAnswerRestored: true,
        commentRestored: true, deleteCancelWroteNothing: true, deleteSelectedClearedOldRecord: true,
        restoreSelectedCurrentRecord: true, documentResponse: 200,
      }
      await screenshot(page, cdp, `lifecycle-${size}`)
    }
  }
  if (options['check-complex']) {
    receipt.stages = {}
    let failComplexDownload = false
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window)
      window.__ccFailComplex = false
      window.fetch = async (...args) => {
        const input = args[0]
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (window.__ccFailComplex && url.includes('draftId=complex-draft')) {
          return new Response('synthetic renderer failure', {
            status: 200,
            headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
          })
        }
        return originalFetch(...args)
      }
    })
    const openStage = async id => {
      if (!(await page.locator(`[data-record-id="${id}"]`).isVisible())) {
        await page.locator('.ccp-head').getByRole('button', { name: /^(审查记录|记录)$/ }).click()
      }
      await page.locator(`[data-record-id="${id}"]`).click()
      if (await page.getByRole('button', { name: '返回合同', exact: true }).isVisible()) {
        await page.getByRole('button', { name: '返回合同', exact: true }).click()
      }
      await openPane(page, documentTab)
      const region = page.getByRole('region', { name: /^(合同原件|待复核修订稿|正式审查稿)$/ }).first()
      await region.waitFor()
      const name = await region.getAttribute('aria-label')
      return { variant: name === '正式审查稿' ? 'reviewed' : name === '待复核修订稿' ? 'draft' : 'source' }
    }
    for (const [width, height] of [[1000, 620], [460, 620]]) {
      const size = `${width}x${height}`
      await setWidth(page, cdp, width, height)
      const intake = await openStage('intake-fixture')
      assert.equal(intake.variant ?? 'source', 'source')
      await page.getByRole('region', { name: '合同原件', exact: true }).waitFor()
      await page.locator(`${reader} ins`).first().waitFor({ state: 'hidden' })
      if (width === 1000) failComplexDownload = true
      await page.evaluate(value => { window.__ccFailComplex = value }, failComplexDownload)
      const complex = await openStage('complex-fixture')
      assert.equal(complex.variant, 'draft')
      await page.getByRole('region', { name: '待复核修订稿', exact: true }).waitFor()
      if (width === 1000) {
        await page.getByText('无法显示纸张排版，当前为文字预览。', { exact: true }).waitFor()
        await page.locator('.ccp-reader-more summary').click()
        assert.equal(await page.locator('.ccp-reader-menu a[href*="draftId=complex-draft"]').count(), 1)
        failComplexDownload = false
        await page.evaluate(value => { window.__ccFailComplex = value }, failComplexDownload)
        await page.getByRole('button', { name: '重试 Word 预览', exact: true }).click()
      }
      await page.locator(`${reader} table`).first().waitFor()
      await page.getByText('合成脚注：本例只用于插件阅读验收。', { exact: false }).first().waitFor()
      assert.equal(await page.getByText('合成表格：验收责任', { exact: false }).count() > 0, true)
      const complexTable = await page.locator(`${reader} table`).count()
      assert(complexTable > 0)
      const delivered = await openStage('delivered-fixture')
      assert.equal(delivered.variant ?? (delivered.reviewedDocx ? 'reviewed' : 'source'), 'reviewed')
      await page.getByRole('region', { name: '正式审查稿', exact: true }).waitFor()
      const pending = await openStage('sample-a')
      assert.equal(pending.variant, 'draft')
      await page.getByRole('region', { name: '待复核修订稿', exact: true }).waitFor()
      receipt.stages[size] = {
        intake: 'source', complex: 'draft', delivered: 'reviewed', pending: 'draft',
        complexTable, footnoteVisible: true, rendererFailureRecovered: width === 1000,
      }
      await screenshot(page, cdp, `stages-${size}`)
    }
  }
  assert.deepEqual(receipt.readingFailures, [], `Reading failures: ${receipt.readingFailures.join(', ')}`)
  receipt.pageErrors = errors
  assert.equal(errors.length, 0)
  receipt.status = 'passed'
  returnedCode = 0
} catch (error) {
  receipt.status = 'failed'
  receipt.failure = String(error).slice(0, 1000)
  receipt.failureStack = error instanceof Error ? error.stack : undefined
  receipt.downloadRequests = downloadRequests
  console.error(receipt.failure)
} finally {
  try {
    if (browser) await browser.close()
  } finally {
    launcher.process.stdin.end()
    launcher.lines.close()
    receipt.launcherExit = await launcher.exited
    if (receipt.launcherExit.code !== 0) returnedCode = 1
    if (existsSync(output)) writeFileSync(join(output, 'baseline.json'), `${JSON.stringify(receipt, null, 2)}\n`)
    if (existsSync(output)) writeFileSync(join(dirname(output), 'layout.exit'), `EXIT=${returnedCode}\n`)
  }
}
process.exit(returnedCode)
