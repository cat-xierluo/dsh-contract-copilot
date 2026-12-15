#!/usr/bin/env node
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const SHA256 = /^[a-f0-9]{64}$/
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
const timeout = ms => new Promise(resolve => {
  const timer = setTimeout(resolve, ms)
  timer.unref()
})

export function parseArguments(args) {
  const options = {}
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]
    const value = args[index + 1]
    if (!key?.startsWith('--') || !value || value.startsWith('--') || options[key]) throw new Error(`invalid argument ${key}`)
    options[key] = value
  }
  const allowed = new Set(['--plugin-root', '--output', '--mode', '--client-sha256', '--host-sha256', '--playwright', '--browser'])
  for (const key of Object.keys(options)) if (!allowed.has(key)) throw new Error(`unsupported argument ${key}`)
  if (!['normal', 'retry', 'reconnect'].includes(options['--mode'])) throw new Error('--mode must be normal, retry or reconnect')
  for (const key of ['--client-sha256', '--host-sha256']) {
    if (!SHA256.test(options[key] ?? '')) throw new Error(`${key} requires a SHA-256`)
  }
  for (const key of ['--plugin-root', '--output']) {
    if (!path.isAbsolute(options[key] ?? '')) throw new Error(`${key} must be an absolute path`)
  }
  const resolvedOutput = path.resolve(options['--output'])
  if (!resolvedOutput.startsWith('/private/tmp/') || existsSync(resolvedOutput)) throw new Error('--output must be a new directory under /private/tmp')
  options['--output'] = resolvedOutput
  return options
}

export function validateArtifactUrl(href, origin, expectedKind, expectedSession) {
  const url = new URL(href, origin)
  if (url.origin !== new URL(origin).origin || url.pathname !== '/api/contract-copilot.download'
      || url.searchParams.get('kind') !== expectedKind || !url.searchParams.get('sessionId')
      || url.searchParams.getAll('kind').length !== 1 || url.searchParams.getAll('sessionId').length !== 1
      || (expectedSession && url.searchParams.get('sessionId') !== expectedSession)) {
    throw new Error(`unexpected ${expectedKind} download identity`)
  }
  if (expectedKind.startsWith('draft-') && (url.searchParams.getAll('draftId').length !== 1 || !url.searchParams.get('draftId'))) throw new Error('draft identity missing')
  return url
}

export async function captureDownload(context, href, origin, kind, expectedSession, requests) {
  const url = validateArtifactUrl(href, origin, kind, expectedSession)
  const response = await context.request.get(url.toString(), { maxRedirects: 0 })
  const responseUrl = validateArtifactUrl(response.url(), origin, kind, expectedSession)
  if (responseUrl.toString() !== url.toString()) throw new Error(`${kind} response URL differs from request`)
  const contentType = response.headers()['content-type'] ?? ''
  const bytes = await response.body()
  const entry = { url: url.toString(), status: response.status(), contentType, byteLength: bytes.length, sha256: digest(bytes) }
  requests.push(entry)
  if (!response.ok() || !contentType.startsWith(DOCX_MIME)
      || bytes.length < 5 || !bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    throw new Error(`${kind} download failed validation`)
  }
  return entry
}

export async function createSecondContract(JSZip, bytes) {
  const archive = await JSZip.loadAsync(bytes)
  const file = archive.file('word/document.xml')
  if (!file) throw new Error('source DOCX has no document.xml')
  const xml = await file.async('string')
  const title = '软件采购与实施合同'
  const bodyEnd = '<w:sectPr'
  if (!xml.includes(title) || !xml.includes(bodyEnd)) throw new Error('fixture XML structure changed')
  const revised = xml.replace(title, `${title}（第二单变体）`)
    .replace(bodyEnd, '<w:p><w:r><w:t>第 9 条 售后：供应商提供软件维护。</w:t></w:r></w:p>' + bodyEnd)
  archive.file('word/document.xml', revised)
  const result = await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  if (digest(result) === digest(bytes)) throw new Error('second contract did not change')
  return result
}

export async function finalizePageErrors(page, observed, checks) {
  try {
    const unhandled = page ? await page.evaluate(() => [...(window.__ccfPageErrors ?? []), ...(window.__cc013Errors ?? [])]) : null
    if (!Array.isArray(unhandled)) throw new Error('invalid page error monitor')
    checks.pageErrors = [...new Set([...observed, ...unhandled.map(String)])]
  } catch (error) {
    checks.pageErrors = [...new Set([...observed, `page error monitor unavailable: ${error.message}`])]
  }
  return checks.pageErrors
}

export function applyEvidenceGate(summary, evaluator, gateOptions) {
  if (summary.status !== 'passed' || summary.failedChecks.length || summary.pageErrors.length) return
  const result = evaluator(summary, gateOptions)
  summary.evidenceGate = result
  if (result.status !== 'PASS') {
    summary.status = result.status === 'NOT_VERIFIED' ? 'not_verified' : 'failed'
    summary.failedChecks.push(...result.failedChecks)
    summary.notVerified.push(...result.notVerified)
  }
}

async function startServer(root, output, mode) {
  const serverPath = path.join(root, 'scripts/verify-review-012-f-server.mjs')
  const server = spawn('node', [serverPath], {
    cwd: root,
    env: { ...process.env, CC_F_RUNTIME: path.join(output, 'host-runtime'), CC_F_RETRY_DELIVERY: mode === 'retry' ? '1' : '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  server.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-32_000) })
  const lines = createInterface({ input: server.stdout })
  let timer
  try {
    const first = await Promise.race([
      new Promise((resolve, reject) => {
        lines.once('line', resolve)
        server.once('error', reject)
        server.once('exit', code => reject(new Error(`isolated host exited before ready: ${code}`)))
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('isolated host start timed out')), 30_000) }),
    ])
    const payload = JSON.parse(first)
    if (payload.ready !== true || new URL(payload.url).hostname !== '127.0.0.1') throw new Error('unexpected isolated host address')
    return { server, payload, serverErrors: () => stderr }
  } catch (error) {
    server.kill('SIGTERM')
    throw error
  } finally {
    clearTimeout(timer)
    lines.close()
  }
}

async function stopServer(server) {
  if (!server || server.exitCode !== null || server.signalCode !== null) return true
  const exited = new Promise(resolve => server.once('exit', resolve))
  server.kill('SIGTERM')
  const result = await Promise.race([exited.then(() => true), timeout(10_000).then(() => false)])
  if (!result && server.exitCode === null && server.signalCode === null) {
    server.kill('SIGKILL')
    await Promise.race([exited, timeout(3000)])
  }
  return server.exitCode !== null || server.signalCode !== null
}

async function loadPlaywright(root, explicit) {
  const candidates = [explicit, path.join(root, 'node_modules/playwright'), '/opt/homebrew/lib/node_modules/playwright'].filter(Boolean)
  for (const candidate of candidates) {
    try {
      const require = createRequire(path.join(root, 'package.json'))
      const module = require(candidate)
      if (module.chromium) return module
    } catch { /* Try the next already-installed entry. */ }
  }
  throw new Error('Node Playwright unavailable; pass --playwright with an existing package path')
}

async function fixtures(root, output) {
  const source = await readFile(path.join(root, 'tests/fixtures/contract-review-012/source.docx'))
  const JSZip = createRequire(path.join(root, 'package.json'))('jszip')
  const second = await createSecondContract(JSZip, source)
  const result = {}
  for (const [name, bytes] of [['first', source], ['second', second], ['other', source], ['same-a', source], ['same-b', source]]) {
    const directory = path.join(output, 'sources', name)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const filename = name.startsWith('same') ? '同名样稿.docx'
      : name === 'first' ? '两单甲软件采购与实施合同.docx'
        : name === 'second' ? '两单乙软件采购与实施合同.docx' : '隔离样稿软件采购与实施合同.docx'
    result[name] = path.join(directory, filename)
    await writeFile(result[name], bytes, { mode: 0o600 })
  }
  return { paths: result, checks: { firstSha256: digest(source), secondSha256: digest(second), isolationSha256: digest(source), sameNameControl: 'two copies of first source' } }
}

async function importFile(page, file) {
  await page.locator('input[aria-label="选择本机合同 DOCX"]').first().setInputFiles(file)
  await page.locator('.ccp-docx-word').first().waitFor({ state: 'visible', timeout: 45_000 })
  await page.getByText('确认本次审查设置').first().waitFor({ state: 'visible', timeout: 20_000 })
}

async function fillSetup(page, { client, createClient, side }) {
  await page.getByLabel('合同类型（必选）').first().selectOption({ label: '买卖合同' })
  await page.getByLabel('审查立场').first().selectOption({ label: side })
  await page.getByLabel('审查目的').first().selectOption({ label: '签约前把关' })
  if (createClient) {
    await button(page, '新建客户档案').click()
    await page.getByLabel('客户名称').first().fill(client)
    await page.getByLabel('主要业务和常见交易（选填）').first().fill('设备采购、部署实施、验收与售后。')
    await button(page, '创建并选用').click()
    await button(page, '创建并选用').waitFor({ state: 'hidden', timeout: 15_000 })
  } else if (client) await page.getByLabel('委托方档案').first().selectOption({ label: client })
  await page.getByLabel('本轮重点').first().fill('核对验收、付款、保密和交付清单；保留业务口径。')
  await page.getByLabel('审查口径').first().selectOption({ label: '常规' })
  await page.getByLabel('署名审查人').first().fill('合成审查人')
  await page.getByLabel('署名机构').first().fill('合成机构')
  await button(page, '确认设置并生成候审双稿').click()
}

async function decideAll(page, firstRound = false) {
  for (const id of ['R001', 'R002', 'R003']) {
    await page.locator(`[data-item="${id}"]`).first().click()
    if (id === 'R001' && firstRound) {
      if (!await page.getByLabel('R001 律师备注').first().isVisible()) await page.getByText('等级与内部备注', { exact: true }).first().click()
      await page.getByLabel('R001 律师备注').first().fill('验收须提交测试报告，并由采购及信息安全负责人书面确认。')
    }
    await button(page, '按建议处理').click()
  }
  await page.locator('[data-item="R004"]').first().click()
  await button(page, firstRound ? '排除本项' : '仅意见书').click()
  await button(page, '核对决定 →').click()
  let omissionGate
  if (firstRound) {
    await page.getByText('将排除 1 项风险').first().waitFor({ state: 'visible' })
    const final = button(page, '确认逐项决定并生成正式双件')
    const disabledBefore = await final.isDisabled()
    await page.getByLabel('我确认以上风险不写入修订稿和意见书').check()
    const enabledAfter = await final.isEnabled()
    omissionGate = { disabledBefore, enabledAfter }
    if (!disabledBefore || !enabledAfter) throw new Error('omission confirmation did not gate final generation')
  }
  await button(page, '确认逐项决定并生成正式双件').click()
  return omissionGate
}

async function pendingDraft(page, context, origin, requests) {
  await page.locator('[data-review-finding="R001"]').first().waitFor({ state: 'visible', timeout: 120_000 })
  await button(page, '稿件与设置').click()
  const pending = page.locator('[aria-label="本轮待审批成果"]').first()
  await pending.waitFor({ state: 'visible', timeout: 60_000 })
  const reviewed = await pending.getByRole('link', { name: '修订稿', exact: true }).first().getAttribute('href')
  const report = await pending.getByRole('link', { name: '意见书', exact: true }).first().getAttribute('href')
  const parsed = validateArtifactUrl(reviewed, origin, 'draft-reviewed')
  const sessionId = parsed.searchParams.get('sessionId')
  const reportUrl = validateArtifactUrl(report, origin, 'draft-report', sessionId)
  if (parsed.searchParams.get('draftId') !== reportUrl.searchParams.get('draftId')) throw new Error('draft versions do not match')
  await captureDownload(context, reviewed, origin, 'draft-reviewed', sessionId, requests)
  await captureDownload(context, report, origin, 'draft-report', sessionId, requests)
  await button(page, '返回审查项').click()
  await page.locator('[data-review-finding="R001"]').first().waitFor({ state: 'visible', timeout: 30_000 })
  return { sessionId, draftId: parsed.searchParams.get('draftId') }
}

async function readDelivery(page, context, origin, requests, expectedSession) {
  await page.locator('[aria-label="本轮交付"]').first().waitFor({ state: 'visible', timeout: 120_000 })
  const reviewedLink = page.getByRole('link', { name: '下载正式审查稿' }).first()
  const reportLink = page.getByRole('link', { name: '下载意见书' }).first()
  await reviewedLink.waitFor({ state: 'visible', timeout: 30_000 })
  await reportLink.waitFor({ state: 'visible', timeout: 30_000 })
  const reviewed = await reviewedLink.getAttribute('href')
  const report = await reportLink.getAttribute('href')
  const reviewedUrl = validateArtifactUrl(reviewed, origin, 'reviewed', expectedSession)
  const sessionId = reviewedUrl.searchParams.get('sessionId')
  const reviewedEntry = await captureDownload(context, reviewed, origin, 'reviewed', sessionId, requests)
  const reportEntry = await captureDownload(context, report, origin, 'report', sessionId, requests)
  const sourceUrl = new URL(reviewedUrl)
  sourceUrl.searchParams.set('kind', 'source')
  sourceUrl.searchParams.delete('draftId')
  await captureDownload(context, sourceUrl.toString(), origin, 'source', sessionId, requests)
  return { sessionId, reviewed, report, reviewedHash: reviewedEntry.sha256, reportHash: reportEntry.sha256 }
}

async function hostDetail(context, origin, sessionId) {
  const endpoint = 'contract-copilot.detail'
  const response = await context.request.post(new URL(`/api/${endpoint}`, origin).toString(), {
    data: { type: 'client-request', rpcId: 'cc013-detail', method: endpoint, payload: { sessionId } },
    headers: { 'content-type': 'application/json' },
  })
  const body = await response.json()
  if (!response.ok() || body.result?.ok !== true || body.result.value?.session?.id !== sessionId) throw new Error('Host detail unavailable')
  return body.result.value.session
}

async function hostFindingDetail(context, origin, sessionId) {
  const endpoint = 'contract-copilot.detail'
  const response = await context.request.post(new URL(`/api/${endpoint}`, origin).toString(), {
    data: { type: 'client-request', rpcId: 'cc013-f-evidence', method: endpoint, payload: { sessionId } },
    headers: { 'content-type': 'application/json' },
  })
  const body = await response.json()
  if (!response.ok() || body.result?.ok !== true || body.result.value?.session?.id !== sessionId) throw new Error('Host finding detail unavailable')
  return body.result.value
}

async function addEvidenceMaterials(page, root) {
  const section = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^本轮材料（/ }) }).first()
  await section.locator('summary').first().click()
  for (const material of [
    { kind: '邮件', status: '已确认', source: '合成确认邮件', text: '业务确认：采购负责人应书面确认验收。' },
    { kind: '聊天记录', status: '对方提议', source: '合成对方聊天', text: '对方提议五天内结清，尚未达成一致。' },
  ]) {
    await section.getByRole('button', { name: '添加粘贴文字', exact: true }).click()
    const card = section.locator('div').filter({ has: page.getByRole('button', { name: '移除', exact: true }) }).filter({
      has: page.locator('textarea'),
    }).last()
    await card.getByLabel('类型').selectOption({ label: material.kind })
    await card.getByLabel('状态').selectOption({ label: material.status })
    await card.getByLabel('来源').fill(material.source)
    await card.getByLabel('材料正文').fill(material.text)
  }
  await section.locator('input[aria-label="选择截图（PNG / JPEG）"]').setInputFiles(path.join(root, 'tests/fixtures/context-ocr-privacy.png'))
  const screenshot = section.locator('div').filter({ hasText: '截图识别' }).filter({ has: page.getByLabel('核对识别文字') }).last()
  await screenshot.getByLabel('核对识别文字').waitFor({ state: 'visible', timeout: 30_000 })
  await screenshot.getByLabel('来源').fill('合成截图')
  await screenshot.getByLabel('识别文字（可编辑）').fill('截图文字：联署要求尚待业务确认。')
  const before = await button(page, '确认设置并生成候审双稿').isDisabled()
  await screenshot.getByLabel('核对识别文字').check()
  return { disabledBeforeTranscriptionCheck: before, screenshotStatus: await screenshot.getByLabel('状态').inputValue() }
}

async function analysisCount(context, origin, sessionId) {
  const response = await context.request.get(new URL('/__driver/diagnostics', origin).toString())
  if (!response.ok()) throw new Error('analysis diagnostics unavailable')
  const diagnostics = await response.json()
  return (diagnostics.agentEvents ?? []).filter(event => event.id === sessionId && event.phase === 'analysis' && event.event === 'settle-start').length
}

async function revealRecords(page) {
  const control = page.getByRole('button', { name: /^(审查记录|返回合同|隐藏记录)$/ }).first()
  await control.waitFor({ state: 'visible', timeout: 20_000 })
  if ((await control.innerText()).trim() === '审查记录') await control.click()
  await page.locator('[data-record-id]').first().waitFor({ state: 'visible', timeout: 20_000 })
}

async function uploadSameName(context, origin, file) {
  const response = await context.request.post(new URL('/api/contract-copilot.import-docx', origin).toString(), {
    data: await readFile(file), headers: { 'content-type': DOCX_MIME, 'x-cc-file-name': encodeURIComponent(path.basename(file)) },
  })
  if (!response.ok()) throw new Error(`same-name upload failed: ${response.status()}`)
}

async function runFirst(page, context, origin, input, checks, output, mode) {
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-key="contract-copilot"]').first().click()
  await page.locator('[aria-label="Contract Copilot 审查工作台"]').waitFor({ state: 'visible', timeout: 30_000 })
  await page.getByText('尚无审查记录。选择本机 DOCX 即可开始初读。').first().waitFor({ state: 'visible' })
  checks.emptyState = true
  await importFile(page, input.first)
  await fillSetup(page, { client: '海泽数字（示例）', createClient: true, side: '甲方' })
  const draft = await pendingDraft(page, context, origin, checks.docxRequests)
  await page.getByText('待复核修订稿', { exact: true }).first().waitFor({ state: 'visible', timeout: 60_000 })
  await page.locator('.ccp-docx-word ins').first().waitFor({ state: 'visible', timeout: 30_000 })
  checks.firstChainDraft = {
    comments: await page.locator('.ccp-docx-word [role=button]').count(),
    inserts: await page.locator('.ccp-docx-word ins').count(),
    deletes: await page.locator('.ccp-docx-word del').count(),
  }
  await page.screenshot({ path: path.join(output, 'first-draft.png') })
  checks.omissionGate = await decideAll(page, true)
  if (mode === 'retry') {
    await button(page, '按已批准决定重试').waitFor({ state: 'visible', timeout: 60_000 })
    const before = await hostDetail(context, origin, draft.sessionId)
    const analysisBefore = await analysisCount(context, origin, draft.sessionId)
    if (before.planReview?.status !== 'approved' || !before.planReview.approvedPlanHash) throw new Error('approved plan unavailable before retry')
    await button(page, '按已批准决定重试').click()
    await page.locator('[aria-label="本轮交付"]').first().waitFor({ state: 'visible', timeout: 120_000 })
    await page.getByRole('link', { name: '下载正式审查稿' }).first().waitFor({ state: 'visible', timeout: 30_000 })
    await page.getByRole('link', { name: '下载意见书' }).first().waitFor({ state: 'visible', timeout: 30_000 })
    const after = await hostDetail(context, origin, draft.sessionId)
    checks.retryDelivery = {
      approvedHashBefore: before.planReview.approvedPlanHash,
      approvedHashAfter: after.planReview?.approvedPlanHash,
      decisionsUnchanged: JSON.stringify(before.planReview.decisions) === JSON.stringify(after.planReview?.decisions),
      analysisCountBefore: analysisBefore,
      analysisCountAfter: await analysisCount(context, origin, draft.sessionId),
      finalPairVisible: await page.getByRole('link', { name: '下载正式审查稿' }).first().isVisible()
        && await page.getByRole('link', { name: '下载意见书' }).first().isVisible(),
    }
  }
  const delivery = await readDelivery(page, context, origin, checks.docxRequests, draft.sessionId)
  const candidate = page.getByText('R001 · 验收标准与签字人未明确 · 待提炼').first()
  await candidate.waitFor({ state: 'visible', timeout: 30_000 })
  checks.firstDelivery = { reviewedHash: delivery.reviewedHash, reportHash: delivery.reportHash, experienceCandidate: await candidate.count() === 1 }
  return delivery
}

async function runReconnect(page, context, origin, first, checks) {
  const labelBefore = await page.locator('[data-document-reader]').first().getAttribute('aria-label')
  if (!labelBefore) throw new Error('document reader label unavailable')
  const banner = page.getByText('与工作台的连接已断开，正在重新连接…', { exact: true })
  const loadError = page.getByText('工作台连接失败：', { exact: false })
  let offlineIndicatorKind = 'unknown'
  try {
    await context.setOffline(true)
    await page.waitForFunction(() => [...document.querySelectorAll('[role="status"],[role="alert"]')]
      .some(node => node.getClientRects().length && (node.textContent.includes('与工作台的连接已断开，正在重新连接')
        || node.textContent.includes('工作台连接失败：'))), null, { timeout: 30_000 })
    offlineIndicatorKind = await banner.isVisible() ? 'banner' : await loadError.isVisible() ? 'load-error' : 'unknown'
  } finally { await context.setOffline(false) }
  const started = Date.now()
  await banner.waitFor({ state: 'hidden', timeout: 45_000 })
  await loadError.waitFor({ state: 'hidden', timeout: 45_000 })
  const after = await readDelivery(page, context, origin, checks.docxRequests, first.sessionId)
  checks.reconnect = {
    offlineIndicatorVisible: offlineIndicatorKind !== 'unknown', offlineIndicatorKind,
    offlineIndicatorsCleared: !await banner.isVisible() && !await loadError.isVisible(),
    sameSession: first.sessionId === after.sessionId,
    sameDocumentLabel: await page.locator('[data-document-reader]').first().getAttribute('aria-label') === labelBefore,
    reviewedHashUnchanged: after.reviewedHash === first.reviewedHash,
    reportHashUnchanged: after.reportHash === first.reportHash,
    recoverySeconds: (Date.now() - started) / 1000,
    liveUpdatesPausedVisible: await page.getByText('实时更新已暂停', { exact: false }).isVisible(),
    scope: 'browser offline/online, no browser or Host restart',
  }
}

async function runRest(page, context, origin, input, checks, first, output, root) {
  await page.getByText('R001 · 验收标准与签字人未明确 · 待提炼').first().click()
  await page.getByPlaceholder('遇到什么情形，应当怎么处理？').first().fill('生产环境上线前必须提交测试报告，并由采购及信息安全负责人书面确认。')
  await page.getByText('确认适用于该客户的同类合同，且代表立场相同').first().check()
  await button(page, '确认加入客户口径').click()
  await page.getByText('客户口径已保存').first().waitFor({ state: 'visible', timeout: 20_000 })
  checks.firstExperienceSaved = true
  await button(page, '审查知识库').click()
  await page.getByRole('heading', { name: '审查知识库' }).waitFor({ state: 'visible', timeout: 20_000 })
  await page.getByLabel('搜索口径').first().fill('生产环境')
  await page.getByText('生产环境上线前必须提交测试报告，并由采购及信息安全负责人书面确认。').first().waitFor({ state: 'visible' })
  const overflow = await page.evaluate(() => {
    const root = document.querySelector('.ccp-workbench')
    const panel = document.querySelector('.ccp-knowledge-body')
    return !root || !panel || root.scrollWidth > root.clientWidth + 1 || panel.scrollWidth > panel.clientWidth + 1
  })
  await page.screenshot({ path: path.join(output, 'knowledge-first.png') })
  await button(page, '返回审查工作台').click()
  await page.locator('[data-review-document]').first().waitFor({ state: 'visible', timeout: 20_000 })
  checks.knowledgeFirst = { visible: true, overflow, focusRestored: await button(page, '审查知识库').evaluate(node => document.activeElement === node) }
  await revealRecords(page)
  const firstRow = page.locator(`[data-record-id="${first.sessionId}"]`).first()
  await firstRow.waitFor({ state: 'visible', timeout: 20_000 })
  await importFile(page, input.second)
  await page.getByLabel('合同类型（必选）').first().selectOption({ label: '买卖合同' })
  await page.getByLabel('审查立场').first().selectOption({ label: '甲方' })
  await page.getByLabel('委托方档案').first().selectOption({ label: '海泽数字（示例）' })
  const recommendation = page.locator('[aria-label="本轮可选口径"]').first()
  await recommendation.waitFor({ state: 'visible', timeout: 20_000 })
  const rule = page.getByLabel('验收标准与签字人未明确 · v1').first()
  checks.secondRecommendation = {
    visible: await recommendation.isVisible(),
    defaultSelected: await rule.isChecked(),
    sourceVisible: await page.getByText('查看来源和适用范围').first().isVisible(),
  }
  await rule.check()
  checks.materialSetup = await addEvidenceMaterials(page, root)
  await fillSetup(page, { client: '海泽数字（示例）', createClient: false, side: '甲方' })
  const secondDraft = await pendingDraft(page, context, origin, checks.docxRequests)
  const secondDetail = await hostFindingDetail(context, origin, secondDraft.sessionId)
  const frozenRule = secondDetail.session.reviewContext?.rules?.[0]
  const cited = secondDetail.findingEvidence?.R001
  if (!frozenRule || cited?.rules?.length !== 1 || cited.rules[0].id !== frozenRule.id
      || cited.rules[0].revision !== frozenRule.revision || cited.materialIds?.length !== 3) {
    throw new Error('second R001 evidence does not match frozen rule and materials')
  }
  const evidence = page.locator('[data-review-finding="R001"] .ccp-evidence').first()
  await evidence.waitFor({ state: 'visible', timeout: 30_000 })
  if (!await evidence.evaluate(node => node.open)) await evidence.locator('summary').first().click()
  for (const item of await evidence.locator('details.ccp-evidence-item').all()) {
    if (!await item.evaluate(node => node.open)) await item.locator('summary').first().click()
  }
  const evidenceText = await evidence.innerText()
  const expectedTexts = [
    `${frozenRule.title} · v${frozenRule.revision}`, frozenRule.preferred,
    '业务确认：采购负责人应书面确认验收。', '对方提议五天内结清，尚未达成一致。',
    '截图文字：联署要求尚待业务确认。', '已确认', '对方提议', '待核实',
  ]
  for (const text of expectedTexts) if (!evidenceText.includes(text)) throw new Error(`second R001 evidence missing ${text}`)
  checks.secondFindingEvidence = {
    sessionId: secondDraft.sessionId, ruleId: frozenRule.id, ruleRevision: frozenRule.revision,
    citedRuleId: cited.rules[0].id, citedRuleRevision: cited.rules[0].revision,
    materialIds: cited.materialIds, opened: true, ruleVisible: true, materialsVisible: true, statusesVisible: true,
  }
  await page.screenshot({ path: path.join(output, 'second-finding-evidence.png') })
  await button(page, '稿件与设置').click()
  const frozen = page.locator('.ccp-review-tools details').filter({ hasText: '本轮已确认的审查设置' }).first()
  await frozen.waitFor({ state: 'visible', timeout: 30_000 })
  if (!await frozen.evaluate(node => node.open)) await frozen.locator('summary').first().click()
  const details = frozen.locator('details').filter({ hasText: '本轮材料与口径' }).first()
  if (!await details.evaluate(node => node.open)) await details.locator('summary').first().click()
  await page.getByText('生产环境上线前必须提交测试报告，并由采购及信息安全负责人书面确认。').first().waitFor({ state: 'visible', timeout: 30_000 })
  await button(page, '返回审查项').click()
  checks.secondRuleFrozen = true
  await decideAll(page)
  const second = await readDelivery(page, context, origin, checks.docxRequests, secondDraft.sessionId)
  checks.secondChainDelivered = true
  checks.secondDeliveryHashes = { reviewed: second.reviewedHash, report: second.reportHash }
  await page.screenshot({ path: path.join(output, 'second-delivered.png') })
  await revealRecords(page)
  await page.getByLabel('搜索审查记录').first().fill('隔离样稿')
  await importFile(page, input.other)
  await page.getByLabel('合同类型（必选）').first().selectOption({ label: '买卖合同' })
  await page.getByLabel('审查立场').first().selectOption({ label: '甲方' })
  await page.getByLabel('委托方档案').first().selectOption({ label: '海泽数字（示例）' })
  await page.getByLabel('验收标准与签字人未明确 · v1').first().check()
  await page.getByLabel('审查立场').first().selectOption({ label: '乙方' })
  await page.getByText('所选口径已变更、停用或不再匹配，请清除后重新选择。').first().waitFor({ state: 'visible' })
  checks.sideSwitchNoRecommendation = await page.locator('[aria-label="本轮可选口径"]').count() === 0
  await button(page, '清除失效选择').click()
  await page.getByLabel('审查立场').first().selectOption({ label: '甲方' })
  await page.getByLabel('验收标准与签字人未明确 · v1').first().check()
  await button(page, '新建客户档案').click()
  await page.getByLabel('客户名称').first().fill('乙客户')
  await button(page, '创建并选用').click()
  await button(page, '创建并选用').waitFor({ state: 'hidden', timeout: 15_000 })
  await page.getByText('已移除不属于新客户的口径；仍适用的行业口径保留，请重新核对。').first().waitFor({ state: 'visible' })
  checks.clientSwitch = { notice: true, ruleCleared: await page.getByLabel('验收标准与签字人未明确 · v1').count() === 0 }
  await page.getByLabel('审查立场').first().selectOption({ label: '乙方' })
  checks.otherScopeNoRecommendation = await page.locator('[aria-label="本轮可选口径"]').count() === 0
  await fillSetup(page, { client: '乙客户', createClient: false, side: '乙方' })
  const otherDraft = await pendingDraft(page, context, origin, checks.docxRequests)
  await decideAll(page)
  await readDelivery(page, context, origin, checks.docxRequests, otherDraft.sessionId)
  checks.otherChainDelivered = true
  await revealRecords(page)
  await page.getByLabel('搜索审查记录').first().fill('两单甲')
  const row = page.locator(`[data-record-id="${first.sessionId}"]`).first()
  const recordName = await row.locator('.ccp-record-name').first().innerText()
  await row.locator('.ccp-record-row').first().click()
  await page.locator('.ccp-title').filter({ hasText: recordName }).first().waitFor({ state: 'visible', timeout: 20_000 })
  const returnButton = page.getByRole('button', { name: '返回合同', exact: true }).first()
  if (await returnButton.isVisible()) await returnButton.click()
  await page.getByText('已复核的条款', { exact: true }).first().click()
  const finding = page.locator('[data-review-finding="R001"]').first()
  await finding.getByText('案内追问').first().click()
  const followup = finding.locator('details').filter({ hasText: '案内追问' }).first()
  await followup.locator('textarea').nth(0).fill('生产环境联署测试的责任人是否已确认？')
  await followup.locator('input:not([type="checkbox"])').first().fill('合成业务确认纪要')
  await followup.locator('textarea').nth(1).fill('必须由业务负责人和技术负责人共同书面确认。')
  await followup.getByText('已核对答复和来源').first().check()
  await button(page, '保存并确认答复').click()
  await page.waitForFunction(() => [...document.querySelectorAll('summary')].some(node => node.textContent.includes('答复已确认')), null, { timeout: 20_000 })
  checks.followupDisclosureCollapsedAfterSave = !await page.locator('details').filter({ hasText: '已复核的条款' }).first().evaluate(node => node.open)
  const saved = page.locator('[data-review-finding="R001"]').first().locator('details').filter({ hasText: '案内追问' }).first()
  checks.followupInnerOpenAfterSave = await saved.evaluate(node => node.open)
  if (checks.followupDisclosureCollapsedAfterSave || !checks.followupInnerOpenAfterSave) throw new Error('follow-up disclosure did not stay open')
  await page.locator('[data-review-finding="R001"]').first().getByRole('button', { name: '用已确认答复发起复审' }).click()
  const followupDraft = await pendingDraft(page, context, origin, checks.docxRequests)
  checks.followupRoundOpened = true
  await decideAll(page)
  const round = await readDelivery(page, context, origin, checks.docxRequests, followupDraft.sessionId)
  checks.followupRoundDelivered = { reviewedHash: round.reviewedHash, reportHash: round.reportHash }
  const originalReviewed = await captureDownload(context, first.reviewed, origin, 'reviewed', first.sessionId, checks.docxRequests)
  const originalReport = await captureDownload(context, first.report, origin, 'report', first.sessionId, checks.docxRequests)
  checks.parentPreserved = { reviewed: originalReviewed.sha256 === first.reviewedHash, report: originalReport.sha256 === first.reportHash }
  await button(page, '返回原审查').click()
  await page.locator('[data-review-finding="R001"]').first().waitFor({ state: 'visible', timeout: 30_000 })
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-review-finding') === 'R001', null, { timeout: 15_000 })
  checks.followupReturnOriginalFocused = true
  await revealRecords(page)
  await page.getByLabel('搜索审查记录').first().fill('')
  await uploadSameName(context, origin, input['same-a'])
  await uploadSameName(context, origin, input['same-b'])
  await page.locator('.ccp-record-name').filter({ hasText: '同名样稿' }).first().waitFor({ state: 'visible', timeout: 20_000 })
  const identities = await page.locator('.ccp-record-identity').allInnerTexts()
  checks.sameNameRecords = { count: await page.locator('.ccp-record-name').filter({ hasText: '同名样稿' }).count(), uniqueShortIds: new Set(identities).size === identities.length }
}

export async function main(args) {
  const options = parseArguments(args)
  const root = await realpath(options['--plugin-root'])
  const output = options['--output']
  const parent = await realpath(path.dirname(output))
  if (parent !== '/private/tmp' && !parent.startsWith('/private/tmp/')) throw new Error('output parent must resolve under /private/tmp')
  if (!process.env.CC_F_SKILL_ROOT) throw new Error('CC_F_SKILL_ROOT is required')
  const mode = options['--mode']
  const clientHash = digest(await readFile(path.join(root, 'lib/client.js')))
  const hostHash = digest(await readFile(path.join(root, 'lib/host-api.js')))
  if (clientHash !== options['--client-sha256'] || hostHash !== options['--host-sha256']) throw new Error('candidate hashes differ')
  await mkdir(output, { mode: 0o700 })
  const checks = { docxRequests: [], servedClientSha256: [], expectedClientSha256: clientHash }
  const summary = { task: 'CC-DSH-013-F', mode, status: 'failed', checks, failedChecks: [], pageErrors: [],
    clientSha256: clientHash, hostSha256: hostHash, analysis: 'deterministic 012-F agent with real isolated Host and Skill CLI',
    transport: 'same-origin cookie; browser plus isolated HTTP wrapper around real Host RPC/SSE/download/import',
    notVerified: ['real model quality and rule influence', 'per-finding rule citation',
      'native Desktop chrome and system file picker', 'real Host restart'] }
  let server
  let browser
  let page
  const observedPageErrors = []
  const pendingResponses = []
  try {
    const input = await fixtures(root, output)
    checks.sources = input.checks
    const host = await startServer(root, output, mode)
    server = host.server
    if (host.payload.clientHash !== clientHash) throw new Error('isolated host client mismatch')
    const playwright = await loadPlaywright(root, options['--playwright'])
    browser = await playwright.chromium.launch({
      headless: true,
      executablePath: options['--browser'] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    })
    summary.browserVersion = browser.version()
    const context = await browser.newContext({ viewport: { width: 1500, height: 900 } })
    await context.addInitScript(() => {
      window.__cc013Errors = []
      window.addEventListener('unhandledrejection', event => window.__cc013Errors.push(String(event.reason)))
    })
    page = await context.newPage()
    page.on('pageerror', error => observedPageErrors.push(String(error)))
    page.on('response', response => {
      if (new URL(response.url()).pathname === '/client.js') {
        pendingResponses.push(response.body().then(bytes => checks.servedClientSha256.push(digest(bytes))))
      }
    })
    const first = await runFirst(page, context, host.payload.url, input.paths, checks, output, mode)
    if (mode === 'reconnect') await runReconnect(page, context, host.payload.url, first, checks)
    else await runRest(page, context, host.payload.url, input.paths, checks, first, output, root)
    const diagnosticResponse = await context.request.get(new URL('/__driver/diagnostics', host.payload.url).toString())
    if (!diagnosticResponse.ok()) throw new Error('isolated host diagnostics unavailable')
    const diagnostics = await diagnosticResponse.json()
    checks.hostDiagnostics = { errorCount: Array.isArray(diagnostics.errors) ? diagnostics.errors.length : -1 }
    if (checks.hostDiagnostics.errorCount !== 0) throw new Error('isolated host reported errors')
    await Promise.all(pendingResponses)
    assert.deepEqual(checks.servedClientSha256, [clientHash])
    if (digest(await readFile(path.join(root, 'lib/client.js'))) !== clientHash
      || digest(await readFile(path.join(root, 'lib/host-api.js'))) !== hostHash) throw new Error('candidate changed during run')
    summary.status = 'passed'
  } catch (error) {
    summary.failedChecks.push('flow')
    summary.error = String(error)
  } finally {
    const errors = await finalizePageErrors(page, observedPageErrors, checks)
    summary.pageErrors = errors
    if (errors.length) {
      summary.status = 'failed'
      summary.failedChecks.push('pageErrors')
    }
    if (browser) {
      try {
        await browser.close()
        checks.browserClosed = true
      } catch {
        checks.browserClosed = false
        summary.status = 'failed'
        summary.failedChecks.push('browserCleanup')
      }
    }
    checks.hostStopped = await stopServer(server)
    if (!checks.hostStopped) {
      summary.status = 'failed'
      summary.failedChecks.push('hostCleanup')
    }
    if (summary.status === 'passed') {
      try {
        const gatePath = path.join(root, 'scripts/verify-review-013-gate.mjs')
        const gate = await import(pathToFileURL(gatePath).href)
        if (typeof gate.evaluateReceipt !== 'function') throw new Error('evidence gate export unavailable')
        applyEvidenceGate(summary, gate.evaluateReceipt, { mode, clientSha256: clientHash, hostSha256: hostHash, artifactsRoot: output })
      } catch (error) {
        summary.status = 'failed'
        summary.failedChecks.push('evidenceGate')
        summary.error = String(error)
      }
    }
    await writeFile(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 })
  }
  return summary
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(summary => {
    console.log(JSON.stringify({ status: summary.status, failedChecks: summary.failedChecks }))
    process.exitCode = summary.status === 'passed' ? 0 : summary.status === 'not_verified' ? 2 : 1
  }).catch(error => {
    console.error(JSON.stringify({ status: 'failed', error: String(error) }))
    process.exitCode = 1
  })
}
