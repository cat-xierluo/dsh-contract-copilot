/** Synthetic cases for the contract workbench. Only operate on a fresh temporary profile. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { launch, playwright, seedSessions, setWidth } from './verify-review-015-long.mjs'
import { buildLongFixture } from './review-015-long-fixture.mjs'
import { diskDigests, gitIdentity, prepareCandidate, sha } from './verify-review-015-candidate.mjs'

const requiredChecks = [
  'finalReturn', 'wasmRetryReturn', 'documentRetryReturn',
  'singleInspector', 'markerFromReview', 'linkAction', 'finalInspector', 'longInspector',
  'recordStates', 'focusRing', 'linkedPalette', 'decisionPalette', 'tabPalette',
  'client', 'version', 'theme', 'paper', 'records', 'splitter0', 'splitter1', 'reset', 'externalLocked', 'hideComments', 'reopen',
  'payment', 'noteSteps', 'noteEscape', 'reverse', 'sameParagraph', 'restoreLinked', 'draft', 'externalReturn', 'dragText', 'zoom',
  'source', 'sourceReturn', 'caseReturn', 'width1290', 'width1230', 'width1160', 'width1100', 'width1099', 'width1000',
  'width841', 'width840', 'width621', 'width620', 'width619', 'width460', 'width360', 'drawer', 'drawerReturn',
  'narrowLink', 'narrowHit', 'narrowDecision', 'intake', 'approvedFailure', 'delivered', 'deliveredLink',
  'deliveredExternal', 'finalClause', 'experienceReturn', 'experienceCount', 'experienceInspect', 'experienceConsent',
  'staleLocked', 'retryKeptDraft', 'knowledgeSource', 'suggestedOnly', 'suggestionSource', 'explicitRule',
  'roleIsolation', 'typeIsolation', 'clientIsolation', 'setupReturn', 'setup', 'downloads', 'touch', 'reducedMotion', 'short',
  'structure', 'crossPage', 'longAnchor', 'hiddenPaper', 'manualReading', 'directScroll', 'search', 'lastPage', 'wasmRetry', 'documentRetry', 'requests', 'noOfficePreview', 'cleanExit',
]
const root = fileURLToPath(new URL('../', import.meta.url))
const app = '/Applications/DeepSeek Harness.app/Contents'
const region = '[aria-label="Contract Copilot 审查工作台"]'
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })

async function seed(output, sessionsDir) {
  const fixtureDir = join(output, 'fixture-long')
  mkdirSync(fixtureDir, { mode: 0o700 })
  const fixture = buildLongFixture(fixtureDir)
  seedSessions(sessionsDir, fixture)
  const { approvePlan, beginPlanReview } = await import('../lib/plan-review.js')
  const { createReviewClient } = await import('../lib/review-context.js')
  const sample = read(join(sessionsDir, 'sample-a.json'))
  const client = createReviewClient(sessionsDir, { name: sample.intake.clientName, background: '合成软件采购' })
  const other = createReviewClient(sessionsDir, { name: sample.intake.clientName, background: '合成同名异客' })
  const reviewContext = { ...sample.reviewContext, client }
  const accepted = (id, failed) => {
    const planPath = join(output, 'fixture', id + '.plan.json')
    writeFileSync(planPath, readFileSync(sample.planPath))
    const planReview = beginPlanReview(planPath)
    const session = { ...sample, id, planPath, planReview, reviewContext, contractKey: id,
      contractName: failed ? '正式出件失败样稿' : '采购合同（已交付）' }
    const approved = approvePlan(session, planReview.sourcePlanHash, planReview.sourceFindings.map(finding => ({
      findingId: finding.id, disposition: failed && finding.id === 'R002' ? 'comment-only' : 'accept',
      note: finding.id === 'R002' ? '付款前须收到书面验收证明和合规发票。' : '',
    })), '2026-12-13T00:00:00.000Z')
    const outputs = failed ? {} : read(join(sessionsDir, 'delivered-fixture.json')).outputs
    write(join(sessionsDir, id + '.json'), { ...session, ...approved, state: failed ? 'plan_ready' : 'delivered',
      outputs, automation: { status: failed ? 'failed' : 'delivered', ...failed && { error: '合成出件失败' } } })
  }
  accepted('approval-failed', true)
  accepted('approval-done', false)
  const setup = { ...sample, id: 'setup-new', state: 'created', contractKey: 'setup-new', contractName: '初读样稿' }
  for (const key of ['planReview','reviewContext','draft','intake','planPath','findingEvidence','automation']) delete setup[key]
  setup.preflight.excerpt = '长合同初读摘要，查验原文，不遮挡纸面。'.repeat(36)
  write(join(sessionsDir, 'setup-new.json'), setup)
  return { fixture, sample, clientId: client.id, otherId: other.id }
}

function serve(output, sessionsDir) {
  const proc = spawn(process.execPath, [join(root, 'scripts/serve-record-preview.mjs'), join(output, 'preview'), '0'],
    { cwd: root, env: { ...process.env, CC_SESSIONS_DIR: sessionsDir }, stdio: ['ignore', 'pipe', 'inherit'] })
  const lines = createInterface({ input: proc.stdout })
  const exited = new Promise(done => { proc.once('exit', done); proc.once('error', () => done(-1)) })
  const ready = new Promise((done, reject) => {
    lines.once('line', line => { try { done(JSON.parse(line).url) } catch (error) { reject(error) } })
    void exited.then(() => reject(new Error('preview exited before startup')))
  })
  return { ready, async stop() { lines.close(); proc.kill(); return await exited } }
}

export async function run({ output, oid, browserOnly = false, dark = false }, measure) {
  assert(output && resolve(output) === output && (realpathSync(dirname(output)) + '/').startsWith('/private/tmp/')
    && !existsSync(output), 'supply a new absolute output directory in /private/tmp')
  const candidate = oid ? prepareCandidate(root, oid) : { ...gitIdentity(root), disk: diskDigests(root) }
  const receipt = { candidate, mode: browserOnly ? 'browser' : 'Desktop', dark, errors: [], checks: {}, measurements: {},
    hostVersion: execFileSync('plutil', ['-extract', 'CFBundleShortVersionString','raw',join(app, 'Info.plist')], { encoding: 'utf8' }).trim(),
    asar: sha(readFileSync(join(app, 'Resources/app.asar'))) }
  const pkg = read(join(root, 'package.json'))
  receipt.pluginVersion = pkg.version
  receipt.checks.version = pkg.dependencies['@deepseek-ai/dsh-agent'] === receipt.hostVersion
    && pkg.devDependencies['@deepseek-ai/dsh-client-ui-layout'] === receipt.hostVersion
  const launcher = launch(root, output, join(app, 'MacOS/DeepSeek Harness'), { dark, fixtureOnly: browserOnly })
  let browser, server
  try {
    const ready = await launcher.ready
    const cases = await seed(output, launcher.sessionsDir)
    let page, url
    if (browserOnly) {
      assert(ready.fixture)
      server = serve(output, launcher.sessionsDir)
      url = await server.ready
      assert.equal(new URL(url).hostname, '127.0.0.1')
      browser = await playwright().chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
      page = await browser.newPage({ viewport: { width: 1740, height: 1100 } })
    } else {
      const address = '127.0.0.1:' + ready.port
      const version = await fetch('http://' + address + '/json/version', { signal: AbortSignal.timeout(5000) })
      const debug = new URL((await version.json()).webSocketDebuggerUrl)
      assert.equal(debug.host, address)
      assert(debug.pathname.startsWith('/devtools/browser/'))
      browser = await playwright().chromium.connectOverCDP(debug.href)
      const pages = browser.contexts().flatMap(context => context.pages()).filter(p => p.url().startsWith('dsh-app://app/'))
      assert.equal(pages.length, 1)
      page = pages[0]
    }
    page.setDefaultTimeout(10000)
    const cdp = await page.context().newCDPSession(page)
    const bench = page.locator(region)
    const size = async (width, height) => {
      if (browserOnly) await page.locator('#shell').evaluate((node, [w,h]) => {
        node.style.gridTemplateColumns = '200px ' + w + 'px'
        node.style.height = h + 'px'
      }, [width, height])
      else await setWidth(page, cdp, width, height)
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))) })
      await page.waitForTimeout(280)
      assert(Math.abs(await bench.evaluate(node => node.clientWidth) - width) <= 1)
    }
    const screenshot = async name => {
      const clip = await bench.boundingBox()
      const png = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 }, captureBeyondViewport: true })
      writeFileSync(join(output, name + '.png'), Buffer.from(png.data, 'base64'))
    }
    const observed = new Map()
    const pending = []
    const moduleIds = new Set()
    let pagesRequested = 0
    page.on('pageerror', error => receipt.errors.push(error.message.slice(0, 250)))
    page.on('response', res => {
      const u = new URL(res.url())
      if (u.pathname.endsWith('/contract-copilot.pages')) pagesRequested++
      if (res.status() !== 200 || !(u.pathname.includes('.engine/') || u.pathname.endsWith('.download'))) return
      const key = u.pathname.endsWith('.download') ? u.searchParams.get('sessionId') + '/' + u.searchParams.get('kind') : u.pathname.split('/').at(-1)
      if (observed.has(key)) return
      const item = { url: res.url() }
      observed.set(key, item)
      pending.push(res.body().then(data => { item.sha = sha(data) }).catch(() => {}))
    })
    cdp.on('Debugger.scriptParsed', event => {
      if (browserOnly ? event.url === url + '/client.js' : event.url.startsWith('dsh-app://app/') && event.url.includes('/plugins/')) moduleIds.add(event.scriptId)
    })
    await cdp.send('Debugger.enable')
    moduleIds.clear()
    if (browserOnly) await page.goto(url, { waitUntil: 'domcontentloaded' })
    else await page.reload({ waitUntil: 'domcontentloaded' })
    const entry = page.getByRole('button', { name: '合同审查', exact: true }).first()
    const later = page.getByRole('button', { name: '稍后配置', exact: true })
    await entry.or(later).first().waitFor({ timeout: 45000 })
    if (await later.isVisible()) await later.click()
    if (!await bench.isVisible()) await entry.click()
    await bench.waitFor({ state: 'visible', timeout: 45000 })
    const client = readFileSync(join(root, 'lib/client.js'), 'utf8').split('//# sourceMappingURL=')[0].trim()
    const actual = []
    for (const scriptId of moduleIds) {
      const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId }).catch(() => ({}))
      if (scriptSource?.includes(client)) actual.push(sha(client))
    }
    receipt.runtimeClient = actual
    receipt.checks.client = actual.length === 1
    await cdp.send('Debugger.disable')
    await measure({ page, bench, cdp, size, screenshot, receipt, output, ...cases })
    await Promise.all(pending)
    const expected = { 'index.js': candidate.disk['lib/word-engine/index.js'], 'docx_wasm_bg.wasm': candidate.disk['lib/word-engine/docx_wasm_bg.wasm'],
      'sample-a/draft-reviewed': cases.sample.draft.hashes.reviewed, 'long-review/draft-reviewed': cases.fixture.meta.files.reviewed.sha256 }
    receipt.requests = {}
    for (const [key, digest] of Object.entries(expected)) {
      const item = observed.get(key)
      const observedSha = item?.sha ?? (item && await page.evaluate(async url => {
        const r = await fetch(url, { cache: 'no-store' })
        if (!r.ok) return null
        const hash = await crypto.subtle.digest('SHA-256', await r.arrayBuffer())
        return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
      }, item.url))
      receipt.requests[key] = { expected: digest, observed: observedSha, refetched: !!item && !item.sha }
    }
    receipt.checks.requests = Object.values(receipt.requests).every(item => item.expected && item.expected === item.observed)
    receipt.checks.noOfficePreview = pagesRequested === 0
  } catch (error) {
    receipt.driverError = String(error.stack ?? error).slice(0, 1200)
  } finally {
    await browser?.close().catch(() => {})
    if (server) receipt.serverExit = await server.stop()
    launcher.child.stdin.end()
    launcher.lines.close()
    receipt.launcherExit = await launcher.exited
    receipt.checks.cleanExit = receipt.errors.length === 0 && receipt.launcherExit.code === 0 && (!browserOnly || receipt.serverExit === 0)
    const failed = Object.keys(receipt.checks).filter(check => receipt.checks[check] !== true)
    receipt.missing = requiredChecks.filter(key => !Object.hasOwn(receipt.checks, key))
    if (oid) {
      const after = gitIdentity(root)
      receipt.checks.unchanged = after.commit === oid && after.status.length === 0
        && JSON.stringify(candidate.disk) === JSON.stringify(diskDigests(root))
      if (!receipt.checks.unchanged) failed.push('unchanged')
    }
    receipt.verdict = receipt.driverError ? 'DRIVER_ERROR' : failed.length ? 'FAIL'
      : !oid ? 'OBSERVATION' : receipt.missing.length ? 'NOT_VERIFIED' : 'PASS'
    if (existsSync(output)) write(join(output, 'result.json'), receipt)
    console.log(JSON.stringify({ verdict: receipt.verdict, failed, count: Object.keys(receipt.checks).length, error: receipt.driverError }))
    process.exitCode = receipt.verdict === 'PASS' || receipt.verdict === 'OBSERVATION' ? 0 : 1
  }
}
