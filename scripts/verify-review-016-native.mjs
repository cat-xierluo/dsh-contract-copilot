/** Native CC-DSH-016 layout acceptance. Run from an independent Terminal. */
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const pluginRoot = fileURLToPath(new URL('..', import.meta.url))
const outputArg = process.argv.indexOf('--output')
const output = outputArg < 0 ? '' : resolve(process.argv[outputArg + 1] ?? '')
if (!output || existsSync(output)) throw new Error('Usage: --output <new absolute directory>')
const dark = process.argv.includes('--dark')
const executable = '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
const contract = '[aria-label="Contract Copilot 审查工作台"]'
const sha = value => createHash('sha256').update(value).digest('hex')
const require = createRequire(join(pluginRoot, 'package.json'))
let playwright
try { playwright = require('playwright') } catch {
  const found = spawnSync('python3', ['-B', '-c', 'import pathlib, playwright; print(pathlib.Path(playwright.__file__).parent / "driver" / "package")'], { encoding: 'utf8' })
  playwright = require(found.stdout.trim())
}

const receipt = {
  schema: 'cc-016-native-v1', checks: [], screenshots: {}, widths: {}, pageErrors: [], consoleErrors: [],
  candidate: {
    head: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: pluginRoot, encoding: 'utf8' }).stdout.trim(),
    dirty: spawnSync('git', ['status', '--porcelain'], { cwd: pluginRoot, encoding: 'utf8' }).stdout.trim() !== '',
    artifacts: Object.fromEntries(['lib/client.js', 'lib/host-api.js', 'lib/word-engine/index.js', 'lib/word-engine/docx_wasm_bg.wasm']
      .map(file => [file, sha(readFileSync(join(pluginRoot, file)))])),
  },
  notVerified: ['常用 Desktop 安装', '真实模型两单全链', '长稿与复杂稿矩阵'],
}
const check = (name, pass, detail) => {
  receipt.checks.push({ name, pass: Boolean(pass), detail })
  if (!pass) console.error(`FAIL ${name}: ${JSON.stringify(detail)}`)
}

const code = String.raw`
import importlib.util, json, sys
from pathlib import Path
driver_path, target, output, executable, dark = sys.argv[1:]
spec = importlib.util.spec_from_file_location("cc_native_016", driver_path)
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
driver.TARGET_PLUGIN_ROOT = Path(target)
run = driver.output_directory(output)
fixture, _ = driver.prepare_fixture(run, comment_matrix=True)
side = driver.prepare_side(run, "desktop", fixture)
if dark == "1":
    path = side / "dsh-home" / "profiles" / "desktop" / "cordis.patch.yml"
    patch = json.loads(path.read_text())
    patch.append({"id": "ui-theme", "config": {"preference": "dark"}})
    path.write_text(json.dumps(patch, ensure_ascii=False, indent=2) + "\n")
process, port = driver.launch(side, Path(executable))
try:
    print(json.dumps({"port": port}), flush=True)
    sys.stdin.read(1)
finally:
    driver.stop(process, port)
`
const child = spawn('python3', ['-B', '-c', code, join(pluginRoot, 'scripts/verify-review-012-a.py'),
  pluginRoot, output, executable, dark ? '1' : '0'], { stdio: ['pipe', 'pipe', 'inherit'] })
const lines = createInterface({ input: child.stdout })
const exited = new Promise(done => { child.once('exit', (code, signal) => done({ code, signal })) })
let ready
try {
  ready = await new Promise((done, reject) => {
    lines.once('line', line => { try { done(JSON.parse(line)) } catch (error) { reject(error) } })
    void exited.then(result => reject(new Error(`launcher exited ${JSON.stringify(result)}`)))
  })
} catch (error) {
  receipt.verdict = 'DRIVER_ERROR'
  receipt.error = error instanceof Error ? error.stack ?? error.message : String(error)
  writeFileSync(join(output, dark ? 'dark.json' : 'light.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  console.error(JSON.stringify({ output, verdict: receipt.verdict, error: receipt.error }, null, 2))
  process.exit(2)
}
const debug = await (await fetch(`http://127.0.0.1:${ready.port}/json/version`)).json()
const browser = await playwright.chromium.connectOverCDP(debug.webSocketDebuggerUrl)
try {
  const page = browser.contexts().flatMap(context => context.pages()).find(candidate => candidate.url().startsWith('dsh-app://app/'))
  if (!page) throw new Error('Native application page missing')
  page.setDefaultTimeout(20000)
  const cdp = await page.context().newCDPSession(page)
  page.on('pageerror', error => receipt.pageErrors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') receipt.consoleErrors.push(message.text()) })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('button').first().waitFor({ state: 'visible', timeout: 45000 })
  await page.waitForTimeout(1200)
  const later = page.getByRole('button', { name: '稍后配置', exact: true })
  if (await later.isVisible().catch(() => false)) await later.click()
  await page.waitForTimeout(1800)
  const entry = page.getByRole('button', { name: '合同审查', exact: true }).first()
  await entry.waitFor({ state: 'visible', timeout: 45000 })
  if (!(await page.locator(contract).isVisible())) await entry.click()
  await page.locator(contract).waitFor({ state: 'visible' })
  const sample = page.locator('[data-record-id="sample-a"]')
  if (!(await sample.isVisible())) {
    await page.locator(contract).getByRole('button', { name: '审查记录', exact: true }).click()
  }
  await sample.waitFor({ state: 'visible' })
  await sample.click()
  await page.locator('[data-docx-page-surface]').first().waitFor({ timeout: 45000 })
  await page.waitForTimeout(700)

  const setWidth = async (name, width, height) => {
    let viewport = width + 280
    for (let attempt = 0; attempt < 8; attempt++) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport, height, deviceScaleFactor: 1, mobile: false })
      await page.waitForTimeout(250)
      const actual = await page.locator(contract).evaluate(node => node.clientWidth)
      if (Math.abs(actual - width) <= 1) break
      viewport = Math.max(320, viewport + Math.round(width - actual))
    }
    receipt.widths[name] = { requested: width, actual: await page.locator(contract).evaluate(node => node.clientWidth) }
  }
  const measure = () => page.locator(contract).evaluate(root => {
    const box = selector => {
      const node = root.querySelector(selector)
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height),
        visible: rect.width > 0 && rect.height > 0 }
    }
    const cards = [...root.querySelectorAll('[data-review-comment-card]')].filter(node => node.getClientRects().length)
    return {
      records: box('#ccp-records'), document: box('[data-review-document]'), operations: box('#ccp-panel-operations'),
      scroll: box('[data-review-scroll]'), cards: cards.length,
      engineWide: root.querySelector('.ccp-engine-reader')?.getAttribute('data-engine-wide'),
      engineGutter: root.querySelector('.ccp-engine-reader')?.getAttribute('data-engine-gutter'),
      workbenchGutter: root.querySelector('[data-review-document]')?.getAttribute('data-review-engine-gutter'),
      scrollClientWidth: root.querySelector('[data-review-scroll]')?.clientWidth,
      selectedCard: root.querySelector('[data-review-comment-card][data-selected="true"]')?.textContent?.trim() ?? '',
      commentsInOperations: Boolean(root.querySelector('#ccp-panel-operations [data-review-comments]')),
      commentsAboveDocument: Boolean(root.querySelector('[data-review-document] [data-review-comments]')),
      riskIndexInDesk: [...root.querySelectorAll('.ccp-desk .ccp-index')].some(node => node.getClientRects().length > 0),
      toolsInOperations: [...root.querySelectorAll('#ccp-panel-operations button[aria-expanded]')].some(node => node.getClientRects().length > 0),
      forbidden: ['连续阅读', '文字版', '核对分页'].filter(word => root.textContent?.includes(word)),
      overflow: root.scrollWidth - root.clientWidth,
      selectedTab: root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ?? '',
    }
  })
  const screenshot = async name => {
    const clip = await page.locator(contract).boundingBox()
    if (!clip) return
    const image = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
    const file = `${name}.png`
    writeFileSync(join(output, file), Buffer.from(image.data, 'base64'))
    receipt.screenshots[name] = file
  }
  const commentInDetail = () => page.locator(contract).evaluate(root => {
    const panel = root.querySelector('#ccp-panel-operations .ccp-detail').getBoundingClientRect()
    const comment = root.querySelector('#ccp-panel-operations [data-review-comments]').getBoundingClientRect()
    return comment.height > 0 && comment.bottom > panel.top + 1 && comment.top < panel.bottom - 1
  })
  const dimensions = async () => page.locator(contract).evaluate(root => ({
    records: Math.round(root.querySelector('#ccp-records').getBoundingClientRect().width),
    document: Math.round(root.querySelector('[data-review-document]').getBoundingClientRect().width),
    operations: Math.round(root.querySelector('#ccp-panel-operations').getBoundingClientRect().width),
  }))
  const changes = async previous => page.locator(contract).evaluate((root, before) => ({
    records: Math.round(root.querySelector('#ccp-records').getBoundingClientRect().width) - before.records,
    document: before.document - Math.round(root.querySelector('[data-review-document]').getBoundingClientRect().width),
    operations: Math.round(root.querySelector('#ccp-panel-operations').getBoundingClientRect().width) - before.operations,
  }), previous)
  const rightHandle = page.getByRole('separator', { name: '调整审查与成果栏宽度' })
  const leftHandle = page.getByRole('separator', { name: '调整审查记录栏宽度' })

  await setWidth('wide', 1400, 860)
  await page.waitForTimeout(500)
  let state = await measure()
  receipt.widths.wide.state = state
  check('宽窗三栏常驻', state.records.width >= 180 && state.document.width >= 600 && state.operations.width >= 280, state)
  check('宽窗页边批注与右栏审查同时可用', state.cards > 0 && !state.commentsAboveDocument && state.riskIndexInDesk, state)
  check('阅读工具不再提供第二阅读器', state.forbidden.length === 0 && state.toolsInOperations, state)
  const tools = page.locator('#ccp-panel-operations button[aria-expanded]').filter({ visible: true }).first()
  await tools.click()
  check('宽窗可打开稿件与设置', await page.locator('#ccp-panel-operations .ccp-review-tools').isVisible())
  await tools.click()
  await screenshot('wide')

  const before = await dimensions()
  const rightBox = await rightHandle.boundingBox()
  await page.mouse.move(rightBox.x + 1, rightBox.y + 80)
  await page.mouse.down()
  await page.mouse.move(rightBox.x - 39, rightBox.y + 80, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const afterRight = await dimensions()
  const rightDelta = await changes(before)
  check('右栏向左拖动变宽', rightDelta.operations > 25 && rightDelta.document > 25, { rightDelta, before, afterRight })
  await rightHandle.focus()
  const keyboardStart = await dimensions()
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(150)
  const afterLeftKey = await dimensions()
  const leftKeyDelta = await changes(keyboardStart)
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(150)
  const afterRightKey = await dimensions()
  const rightKeyDelta = await changes(afterLeftKey)
  check('右栏左右方向键与屏幕把手一致', leftKeyDelta.operations > 0 && leftKeyDelta.document > 0
    && rightKeyDelta.operations < 0 && rightKeyDelta.document < 0, { keyboardStart, afterLeftKey, afterRightKey, leftKeyDelta, rightKeyDelta })
  await rightHandle.dblclick()
  await page.waitForTimeout(200)
  const resetRight = await dimensions()
  check('右栏双击恢复默认', await page.locator(contract).evaluate(root =>
    Math.abs(root.querySelector('#ccp-panel-operations').getBoundingClientRect().width - 360) <= 1), resetRight)

  const beforeLeft = await dimensions()
  const leftBox = await leftHandle.boundingBox()
  await page.mouse.move(leftBox.x + 1, leftBox.y + 80)
  await page.mouse.down()
  await page.mouse.move(leftBox.x + 21, leftBox.y + 80, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(200)
  const afterLeft = await dimensions()
  const recordDelta = await changes(beforeLeft)
  check('记录栏向右拖动变宽', recordDelta.records > 10 && recordDelta.document > 10, { recordDelta, beforeLeft, afterLeft })
  await leftHandle.dblclick()
  await page.waitForTimeout(150)
  const stored = await page.evaluate(() => ({
    records: localStorage.getItem('contract-copilot.record-width.v1'),
    operations: localStorage.getItem('contract-copilot.operations-width.v1'),
  }))
  check('拖动与复位保存宽度偏好', stored.records === '230' && stored.operations === '360', stored)
  check('右栏读屏值为真实像素', await rightHandle.getAttribute('aria-valuenow') === '360'
    && await rightHandle.getAttribute('aria-valuetext') === '360px', await rightHandle.evaluate(node => ({
      now: node.getAttribute('aria-valuenow'), text: node.getAttribute('aria-valuetext'), min: node.getAttribute('aria-valuemin'), max: node.getAttribute('aria-valuemax'),
    })))

  const title = page.locator('[data-docx-paragraph-host]').filter({ hasText: '软件采购与实施合同' }).first()
  await title.scrollIntoViewIfNeeded()
  const titleBox = await title.boundingBox()
  await page.mouse.move(titleBox.x + 4, titleBox.y + titleBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(titleBox.x + Math.min(100, titleBox.width - 5), titleBox.y + titleBox.height / 2, { steps: 8 })
  await page.mouse.up()
  const selectedText = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  check('Word 正文可真实拖选', selectedText.includes('软件') && selectedText.length > 3, selectedText)
  const card = page.locator('[data-review-comment-card]').first()
  await card.click()
  await page.waitForTimeout(350)
  const expanded = await card.evaluate(node => ({
    selected: node.getAttribute('data-selected'), text: node.textContent?.trim() ?? '',
    overflow: getComputedStyle(node.lastElementChild).overflow,
    height: node.getBoundingClientRect().height, scroll: node.scrollHeight, client: node.clientHeight,
  }))
  check('页边批注原位展开全文', expanded.selected === 'true' && expanded.text.length > 10
    && expanded.overflow === 'visible' && expanded.scroll <= expanded.client + 2, expanded)
  await screenshot('wide-comment')
  const close = page.getByRole('button', { name: '收起批注', exact: true })
  await close.click()
  await page.waitForTimeout(200)
  const closedCard = await card.evaluate(node => ({
    selected: node.getAttribute('data-selected'), text: node.lastElementChild?.textContent ?? '',
    snippet: node.dataset.reviewCommentSnippet,
  }))
  check('批注可以关闭', closedCard.selected === 'false' && closedCard.text === closedCard.snippet, closedCard)
  const reopenComments = page.locator('.ccp-reader-actions button').filter({ hasText: '批注' }).first()
  if (!(await reopenComments.count())) {
    receipt.afterCloseButtons = await page.locator('.ccp-reader-actions button').allTextContents()
    receipt.afterCloseText = (await page.locator(contract).textContent())?.slice(0, 2000)
  }
  await reopenComments.click()
  await page.waitForTimeout(250)
  check('批注可以重新打开', (await measure()).cards > 0)
  check('仅打开批注目录不锁定当前决定', await page.locator('#ccp-panel-operations .ccp-choice:not([disabled])').count() > 0)

  const expandBox = await rightHandle.boundingBox()
  await page.mouse.move(expandBox.x + 1, expandBox.y + 80)
  await page.mouse.down()
  await page.mouse.move(expandBox.x - 119, expandBox.y + 80, { steps: 6 })
  await page.mouse.up()
  await setWidth('dockNarrow', 1290, 620)
  await page.locator('[data-review-comment-card]').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
  await page.waitForTimeout(250)
  state = await measure()
  receipt.widths.dockNarrow = { requested: 1290, actual: await page.locator(contract).evaluate(node => node.clientWidth), state }
  check('同档连续缩放仍保护页边批注', state.operations.width <= 440 && state.document.width >= 600 && state.cards > 0, state)
  await rightHandle.dblclick()
  await page.waitForTimeout(200)

  await setWidth('medium', 1000, 620)
  await page.waitForTimeout(450)
  state = await measure()
  receipt.widths.medium.state = state
  check('中窗记录收为抽屉并保留页边批注', state.records.width === 0 && state.document.width >= 600
    && state.cards > 0 && state.operations.width >= 280, state)
  check('中窗无横向溢出', state.overflow <= 1, state.overflow)
  check('中窗批注在页边或复核区可读', state.cards > 0 || await commentInDetail())
  await screenshot('medium')
  const recordButton = page.locator(contract).getByRole('button', { name: '审查记录', exact: true })
  await recordButton.click()
  await page.waitForTimeout(200)
  check('中窗记录抽屉可打开', (await measure()).records.visible && (await measure()).document.width === 0)
  await sample.click()
  await page.waitForTimeout(300)
  check('中窗选记录返回文档', (await measure()).document.width >= 600)

  await setWidth('narrow', 460, 620)
  await page.waitForTimeout(350)
  state = await measure()
  receipt.widths.narrow.state = state
  check('窄窗默认文档页签', state.selectedTab.includes('文档') && state.document.width >= 440 && state.records.width === 0, state)
  check('窄窗无横向溢出', state.overflow <= 1, state.overflow)
  await screenshot('narrow')
  const narrowToggle = page.locator('.ccp-reader-actions button[aria-pressed]').filter({ hasText: '批注' }).first()
  if (await narrowToggle.getAttribute('aria-pressed') === 'true') {
    await narrowToggle.click()
    await page.waitForTimeout(150)
  }
  await narrowToggle.click()
  await page.waitForTimeout(300)
  state = await measure()
  check('窄窗批注入口切到实际复核区', state.selectedTab.includes('复核') && state.commentsInOperations
    && !state.commentsAboveDocument, state)
  check('窄窗批注目录不锁定当前决定', await page.locator('#ccp-panel-operations .ccp-choice:not([disabled])').count() > 0)
  await page.locator('#ccp-panel-operations .ccp-comment-entry').first().click()
  await page.waitForTimeout(200)
  const narrowComment = await page.locator('#ccp-panel-operations [data-review-comments]').textContent()
  check('窄窗批注全文可见', /当前批注|批注阅读/u.test(narrowComment) && narrowComment.length > 20, narrowComment.slice(0, 240))
  await screenshot('narrow-comments')
  await page.locator('#ccp-tab-document').click()
  await page.locator('#ccp-tab-operations').click()
  check('窄窗往返保留批注', await page.locator('#ccp-panel-operations [data-review-comments]').isVisible())
  const commentVisible = await commentInDetail()
  check('切回复核时已选批注在可见范围', commentVisible)

  check('页面无未捕获异常', receipt.pageErrors.length === 0, receipt.pageErrors)
  check('控制台无错误', receipt.consoleErrors.length === 0, receipt.consoleErrors)
  receipt.verdict = receipt.checks.every(item => item.pass) ? 'PASS' : 'FAIL'
} catch (error) {
  receipt.verdict = 'DRIVER_ERROR'
  receipt.error = error instanceof Error ? error.stack ?? error.message : String(error)
} finally {
  try { await browser.close() } catch {}
  child.stdin.end()
  lines.close()
  writeFileSync(join(output, dark ? 'dark.json' : 'light.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  console.log(JSON.stringify({ output, verdict: receipt.verdict, checks: receipt.checks.length,
    failed: receipt.checks.filter(item => !item.pass).map(item => item.name), error: receipt.error }, null, 2))
  process.exitCode = receipt.verdict === 'PASS' ? 0 : receipt.verdict === 'FAIL' ? 1 : 2
}
