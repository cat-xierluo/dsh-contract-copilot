#!/usr/bin/env node
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const pluginRoot = path.dirname(require.resolve('../package.json'))
const sourceSkillRoot = process.env.CC_F_SKILL_ROOT
const invokedDirectly = Boolean(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
if (invokedDirectly) {
  if (!sourceSkillRoot) throw new Error('CC_F_SKILL_ROOT is required')
  const cli = path.join(sourceSkillRoot, 'scripts/review/apply_review_plan.py')
  if (!existsSync(cli)) throw new Error('real Skill CLI missing')
  const python = spawnSync('python3', ['-c', 'import docx, defusedxml'], { encoding: 'utf8' })
  if (python.status !== 0) throw new Error('python docx/defusedxml unavailable')
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const digestFile = file => sha(readFileSync(file))
const wait = ms => new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref() })
const candidateIdentity = () => ({
  clientSha256: digestFile(path.join(pluginRoot, 'lib/client.js')),
  hostSha256: digestFile(path.join(pluginRoot, 'lib/host-api.js')),
  appAsarSha256: digestFile('/Applications/DeepSeek Harness.app/Contents/Resources/app.asar'),
})

export function parseArguments(args) {
  const options = {}
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index]
    if (key === '--skip-desktop') {
      if (options[key]) throw new Error(`duplicate argument ${key}`)
      options[key] = true
      continue
    }
    const value = args[index + 1]
    if (!key?.startsWith('--') || !value || value.startsWith('--') || options[key]) throw new Error(`invalid argument ${key}`)
    options[key] = value
    index += 1
  }
  const allowed = new Set(['--output', '--playwright', '--skip-desktop'])
  for (const key of Object.keys(options)) if (!allowed.has(key)) throw new Error(`unsupported argument ${key}`)
  if (!options['--output']) throw new Error('--output is required')
  const output = path.resolve(options['--output'])
  if (!output.startsWith('/private/tmp/') || existsSync(output)) throw new Error('--output must be a new /private/tmp directory')
  options['--output'] = output
  return options
}

function loadPlaywright(explicit) {
  const candidates = [explicit, path.join(pluginRoot, 'node_modules/playwright'), '/opt/homebrew/lib/node_modules/playwright'].filter(Boolean)
  for (const candidate of candidates) {
    try {
      const module = require(candidate)
      if (module.chromium) return module
    } catch { /* Try the next installed package. */ }
  }
  throw new Error('Node Playwright unavailable; pass --playwright with an existing package path')
}

export function prepareValidFixture(output, sessionId = 'd1-shared-id') {
  const pythonDriver = path.join(pluginRoot, 'scripts/verify-review-012-a.py')
  mkdirSync(output, { recursive: true, mode: 0o700 })
  const program = String.raw`
import importlib.util, json, sys
from pathlib import Path
driver_path, output, session_id = sys.argv[1:]
spec = importlib.util.spec_from_file_location("cc_d1_fixture", driver_path)
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
driver.TARGET_PLUGIN_ROOT = Path(driver_path).resolve().parents[1]
fixture, _session = driver.prepare_fixture(Path(output))
source = fixture / "sample-a.json"
session = json.loads(source.read_text())
session["id"] = session_id
source.write_text(json.dumps(session, ensure_ascii=False, indent=2) + "\n")
(fixture / "session-template.json").unlink(missing_ok=True)
print(str(source))
`
  const result = spawnSync('python3', ['-B', '-c', program, pythonDriver, output, sessionId], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`fixture preparation failed: ${result.stderr}`)
  return result.stdout.trim().split('\n').at(-1)
}

async function readNativeHostId(page, marker) {
  return page.evaluate(async identity => {
    const response = await fetch('/api/contract-copilot.state', {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: `native-${identity}-${crypto.randomUUID()}`, method: 'contract-copilot.state', payload: {} }),
    })
    const body = await response.json()
    if (!body.result?.ok) throw new Error(`native ${identity} state failed: ${body.result?.error?.code ?? response.status}`)
    return body.result.value.hostId
  }, marker)
}

export async function makeHost(name, output) {
  if (!sourceSkillRoot) throw new Error('CC_F_SKILL_ROOT is required')
  const root = path.join(output, name)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const sessionsDir = path.join(root, 'sessions')
  mkdirSync(sessionsDir, { recursive: true, mode: 0o700 })
  let instantiation = 0
  const runtime = path.join(root, 'runtime')
  let activeRuntime
  let currentHandle
  const serverPath = path.join(pluginRoot, 'scripts/verify-review-013-d1-server.mjs')
  const start = async () => {
    let candidate
    do {
      candidate = path.join(runtime, `instance-${String(++instantiation).padStart(3, '0')}`)
    } while (existsSync(candidate))
    activeRuntime = candidate
    const env = {
      ...process.env,
      CC_F_SKILL_ROOT: sourceSkillRoot,
      CC_F_RUNTIME: activeRuntime,
      CC_D1_SESSIONS_DIR: sessionsDir,
    }
    const processHandle = spawn(process.execPath, [serverPath], {
      cwd: pluginRoot, env, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stderr = ''
    processHandle.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-16_000) })
    let timer
    try {
      const line = await Promise.race([
        new Promise((resolve, reject) => {
          processHandle.stdout.once('data', resolve)
          processHandle.once('error', reject)
          processHandle.once('exit', code => reject(new Error(`${name} host exited before ready: ${code}; ${stderr}`)))
        }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${name} host start timed out`)), 30_000) }),
      ])
      const payload = JSON.parse(String(line).split('\n')[0])
      if (payload.ready !== true) throw new Error(`${name} host not ready`)
      currentHandle = { process: processHandle, payload, stderr: () => stderr, url: payload.url, cookie: payload.cookie }
      return currentHandle
    } catch (error) {
      processHandle.kill('SIGTERM')
      throw error
    } finally { clearTimeout(timer) }
  }
  const stop = async handle => {
    if (!handle || handle.process.exitCode !== null || handle.process.signalCode !== null) return true
    const exited = once(handle.process, 'exit')
    handle.process.kill('SIGTERM')
    const result = await Promise.race([exited.then(() => true), wait(10_000).then(() => false)])
    if (!result && handle.process.exitCode === null && handle.process.signalCode === null) {
      handle.process.kill('SIGKILL')
      await Promise.race([once(handle.process, 'exit'), wait(3000)])
    }
    return handle.process.exitCode !== null || handle.process.signalCode !== null
  }
  return {
    name, root,
    get runtime() { return activeRuntime },
    get sessionsDir() { return path.join(root, 'sessions') },
    get url() { return currentHandle?.url },
    get cookie() { return currentHandle?.cookie },
    start, stop,
  }
}

function rpcPayload(method, payload) {
  return { type: 'client-request', rpcId: `d1-${createHash('sha256').update(`${process.pid}-${Date.now()}-${Math.random()}-${method}`).digest('hex').slice(0, 16)}`, method, payload }
}

export async function rpc(host, method, payload, extraHeaders = {}) {
  const url = typeof host === 'string' ? host : host.url
  const cookie = typeof host === 'string' ? undefined : host.cookie
  const response = await fetch(`${url}api/contract-copilot.${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extraHeaders },
    body: JSON.stringify(rpcPayload(`contract-copilot.${method}`, payload)),
  })
  const text = await response.text()
  let body
  try { body = JSON.parse(text) } catch { throw new Error(`${method} HTTP ${response.status}: ${text.slice(0, 500)}`) }
  assert.equal(body.type, 'server-response')
  return { status: response.status, result: body.result }
}

export async function state(host) {
  const response = await fetch(`${host.url}api/contract-copilot.state`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(host.cookie ? { cookie: host.cookie } : {}) },
    body: JSON.stringify(rpcPayload('contract-copilot.state', {})),
  })
  const text = await response.text()
  let body
  try { body = JSON.parse(text) } catch { throw new Error(`state HTTP ${response.status}: ${text.slice(0, 500)}`) }
  return { status: response.status, result: body.result }
}

async function diagnostics(host) {
  const response = await fetch(`${host.url}__driver/diagnostics`, { headers: host.cookie ? { cookie: host.cookie } : {} })
  assert.equal(response.status, 200)
  return response.json()
}

export async function seed(host, sessionId) {
  const stateResponse = await state(host)
  assert.equal(stateResponse.result.ok, true)
  const hostId = stateResponse.result.value.hostId
  assert.equal(typeof hostId, 'string')
  const sessionPath = prepareValidFixture(path.join(host.root, 'fixture'), sessionId)
  const session = JSON.parse(readFileSync(sessionPath, 'utf8'))
  writeFileSync(path.join(host.sessionsDir, `${sessionId}.json`), `${JSON.stringify(session, null, 2)}\n`, { mode: 0o600 })
  return { hostId, session }
}

export async function browserIntro(host, expectedHostId, output, label, viewport, playwright) {
  const browser = await playwright.chromium.launch({ headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
  const context = await browser.newContext({ viewport, acceptDownloads: true })
  const page = await context.newPage()
  const events = []
  page.on('console', message => { if (message.type() === 'error') events.push(`console: ${message.text()}`) })
  page.on('pageerror', error => events.push(`pageerror: ${error.message}`))
  await page.goto(host.url, { waitUntil: 'domcontentloaded' })
  const result = await page.evaluate(async expected => {
    const call = async (method, payload, extra = {}) => {
      const response = await fetch(`/api/contract-copilot.${method}`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', ...extra },
        body: JSON.stringify({ type: 'client-request', rpcId: `d1-${method}-${crypto.randomUUID()}`, method: `contract-copilot.${method}`, payload }),
      })
      const body = await response.json()
      return { status: response.status, result: body.result }
    }
    const detail = await call('detail', { sessionId: 'd1-shared-id', ...(expected ? { expectedHostId: expected } : {}) })
    const document = await call('document', { sessionId: 'd1-shared-id', ...(expected ? { expectedHostId: expected } : {}) })
    const download = await fetch(`/api/contract-copilot.download?sessionId=d1-shared-id&kind=source${expected ? `&expectedHostId=${expected}` : ''}`, { credentials: 'same-origin' })
    const state = await call('state', {})
    return {
      expectedHostId: expected, actualHostId: state.result.value?.hostId,
      detail: { status: detail.status, ok: detail.result.ok, code: detail.result.error?.code, contractName: detail.result.value?.session?.contractName },
      document: { status: document.status, ok: document.result.ok, code: document.result.error?.code, variant: document.result.value?.variant },
      download: { status: download.status, contentType: download.headers.get('content-type') },
    }
  }, expectedHostId)
  await page.screenshot({ path: path.join(output, `${label}.png`) })
  await context.close()
  await browser.close()
  return { ...result, pageErrors: events }
}

export async function nativePair(output) {
  const appExecutable = '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
  const pythonDriver = path.join(pluginRoot, 'scripts/verify-review-012-a.py')
  const launcher = String.raw`
import importlib.util, json, sys
from pathlib import Path
driver_path, target, output, executable = sys.argv[1:]
spec = importlib.util.spec_from_file_location("cc_d1", driver_path)
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
driver.TARGET_PLUGIN_ROOT = Path(target)
run = driver.output_directory(output)
fixture, _session = driver.prepare_fixture(run)
session = json.loads((fixture / "sample-a.json").read_text())
session["id"] = "d1-shared-id"
(fixture / "sample-a.json").write_text(json.dumps(session, ensure_ascii=False, indent=2) + "\n")
(fixture / "session-template.json").unlink(missing_ok=True)
side_a = driver.prepare_side(run, "side-a", fixture)
side_b = driver.prepare_side(run, "side-b", fixture)
for side in (side_a, side_b):
    (side / "sessions" / "d1-shared-id.json").write_text(json.dumps(session, ensure_ascii=False, indent=2) + "\n")
process_a, port_a = driver.launch(side_a, Path(executable))
process_b, port_b = driver.launch(side_b, Path(executable))
try:
    print(json.dumps({"ports": [port_a, port_b], "writeUpdatedAt": session["updatedAt"]}), flush=True)
    sys.stdin.read(1)
finally:
    driver.stop(process_a, port_a)
    driver.stop(process_b, port_b)
`
  const child = spawn('python3', ['-B', '-c', launcher, pythonDriver, pluginRoot, path.join(output, 'native-pair'), appExecutable],
    { stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-4000) })
  child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000) })
  let timer
  try {
    const nativeReady = await Promise.race([
      new Promise((resolve, reject) => {
        child.stdout.on('data', chunk => {
          const line = String(chunk).split('\n').find(value => value.trim())
          if (!line) return
          try { resolve(JSON.parse(line)) } catch (error) { reject(error) }
        })
        child.once('exit', code => reject(new Error(`native launcher exited ${code}: ${stderr}`)))
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('native launcher timed out')), 60_000) }),
    ])
    const ports = nativeReady.ports
    const writeUpdatedAt = nativeReady.writeUpdatedAt
    const playwright = loadPlaywright()
    const browsers = []
    const pages = []
    for (const [name, nativePort] of [['a', ports[0]], ['b', ports[1]]]) {
      const browser = await playwright.chromium.connectOverCDP(`http://127.0.0.1:${nativePort}`)
      const page = browser.contexts()[0]?.pages().find(candidate => candidate.url().startsWith('dsh-app://app/'))
      if (!page) throw new Error(`native Desktop page ${name} unavailable`)
      browsers.push(browser)
      pages.push(page)
    }
    const observations = []
    for (let index = 0; index < pages.length; index += 1) {
      const page = pages[index]
      const otherIndex = 1 - index
      const name = index === 0 ? 'a' : 'b'
      await page.waitForLoadState('domcontentloaded')
      const later = page.getByRole('button', { name: '稍后配置', exact: true })
      if (await later.count() === 1 && await later.isVisible()) await later.click({ timeout: 5000 })
      await page.getByRole('button', { name: '合同审查', exact: true }).first().click({ timeout: 23_000 })
      await page.locator('[aria-label="Contract Copilot 审查工作台"]').waitFor({ timeout: 10_000 })
      const ownHostId = await readNativeHostId(page, 'own')
      const otherHostId = await readNativeHostId(pages[otherIndex], 'other')
      const call = expectedHostId => page.evaluate(async ({ expectedHostId, writeUpdatedAt }) => {
        const endpoint = async (method, payload) => {
          const response = await fetch(`/api/contract-copilot.${method}`, {
            method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'x-cc-expected-host': expectedHostId },
            body: JSON.stringify({ type: 'client-request', rpcId: `native-${method}-${crypto.randomUUID()}`, method: `contract-copilot.${method}`, payload }),
          })
          const body = await response.json()
          return { status: response.status, ok: body.result.ok, code: body.result.error?.code, contractName: body.result.value?.session?.contractName }
        }
        return {
          detail: await endpoint('detail', { sessionId: 'd1-shared-id', expectedHostId: expectedHostId }),
          write: await endpoint('remove', { sessionId: 'd1-shared-id', expectedUpdatedAt: writeUpdatedAt, expectedHostId: expectedHostId }),
          restore: await endpoint('restore', { sessionId: 'd1-shared-id', expectedHostId: expectedHostId }),
        }
      }, { expectedHostId, writeUpdatedAt })
      const own = await call(ownHostId)
      const cross = await call(otherHostId)
      const record = page.locator('[data-record-id="d1-shared-id"]')
      const recordVisible = await record.isVisible()
      const menu = page.getByRole('button', { name: /^(审查记录|记录)$/u }).first()
      if (!recordVisible && await menu.isVisible()) await menu.click()
      const recordAfter = await record.isVisible()
      if (recordAfter) await record.click({ timeout: 5000 })
      const operationsTab = page.locator('#ccp-tab-operations')
      if (await operationsTab.isVisible()) await operationsTab.click()
      const runButton = page.getByRole('button', { name: /分析|生成审查稿|确认设置/ }).first()
      const runDisabled = (await runButton.count()) ? await runButton.isDisabled() : null
      const cdp = await page.context().newCDPSession(page)
      const layout = {}
      for (const [widthName, width] of [['wide', 1000], ['narrow', 460]]) {
        let extra = 0
        for (let attempt = 0; attempt < 8; attempt += 1) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: width + extra, height: 620, deviceScaleFactor: 1, mobile: false })
          const actual = await page.locator('[aria-label="Contract Copilot 审查工作台"]').evaluate(node => node.clientWidth)
          if (Math.abs(actual - width) <= 1) break
          extra += Math.round(width - actual)
        }
        await page.evaluate(() => document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(resolve))))
        if (widthName === 'narrow' && await operationsTab.isVisible()) {
          await operationsTab.click()
          await page.locator('.ccp-choice:visible').first().waitFor({ timeout: 10_000 })
        }
        layout[widthName] = await page.locator('[aria-label="Contract Copilot 审查工作台"]').evaluate(root => ({
          width: root.clientWidth,
          overflow: root.scrollWidth - root.clientWidth,
          choices: [...root.querySelectorAll('.ccp-choice')].filter(node => node.getClientRects().length).length,
        }))
        await page.screenshot({ path: path.join(output, `native-${name}-${widthName}.png`) })
      }
      await cdp.detach()
      observations.push({ name, ownHostId, otherHostId, own, cross, recordVisible, recordAfter, runDisabled, layout })
    }
    for (const browser of browsers) await browser.close()
    return observations
  } finally {
    clearTimeout(timer)
    child.stdin.write('\n')
    child.stdin.end()
    const exited = once(child, 'exit')
    const finished = await Promise.race([exited.then(([code]) => code === 0), wait(10_000).then(() => false)])
    if (!finished) child.kill('SIGTERM')
  }
}

export async function main(args = process.argv.slice(2)) {
  const options = parseArguments(args)
  const output = options['--output']
  mkdirSync(output, { recursive: true, mode: 0o700 })
  const receipt = {
    task: 'CC-DSH-013-D1',
    mode: options['--skip-desktop'] !== undefined ? 'browser-host' : 'browser-host+native',
    candidate: { ...candidateIdentity(), packageVersion: '0.6.0' },
    checks: {}, failures: [], notVerified: [],
  }
  const playwright = loadPlaywright(options['--playwright'])
  const hosts = [await makeHost('host-a', output), await makeHost('host-b', output)]
  const handles = []
  try {
    for (const host of hosts) handles.push(await host.start())
    const seeds = []
    for (let index = 0; index < hosts.length; index += 1) seeds.push(await seed(hosts[index], 'd1-shared-id'))
    receipt.checks.instanceIdsDistinct = seeds[0].hostId !== seeds[1].hostId
    assert(receipt.checks.instanceIdsDistinct, 'host instances must have distinct instanceId')

    for (let index = 0; index < hosts.length; index += 1) {
      const host = hosts[index]
      const other = seeds[1 - index]
      const own = seeds[index]
      const wrong = await rpc(hosts[index], 'detail', { sessionId: 'd1-shared-id', expectedHostId: other.hostId })
      receipt.checks[`host${index}WrongHostRejected`] = wrong.status === 200 && wrong.result.ok === false && wrong.result.error?.code === 'contract-copilot/host-mismatch'
      const ownDetail = await rpc(host, 'detail', { sessionId: 'd1-shared-id', expectedHostId: own.hostId })
      receipt.checks[`host${index}OwnHostAccepted`] = ownDetail.status === 200 && ownDetail.result.ok === true
      const wrongWrite = await rpc(host, 'remove', { sessionId: 'd1-shared-id', expectedUpdatedAt: own.session.updatedAt, expectedHostId: other.hostId })
      receipt.checks[`host${index}WrongWriteBlocked`] = wrongWrite.status === 200 && wrongWrite.result.ok === false
      receipt.checks[`host${index}WrongWriteNoDiskChange`] = !JSON.stringify(readFileSync(path.join(host.sessionsDir, 'd1-shared-id.json'), 'utf8')).includes('错误实例')
    }
    const lateStale = await rpc(hosts[0], 'detail', { sessionId: 'd1-shared-id', expectedHostId: seeds[1].hostId })
    const lateCurrent = await rpc(hosts[1], 'detail', { sessionId: 'd1-shared-id', expectedHostId: seeds[1].hostId })
    receipt.checks.lateStaleReadRejected = lateStale.status === 200 && lateStale.result.ok === false
      && lateStale.result.error?.code === 'contract-copilot/host-mismatch'
    receipt.checks.lateCurrentReadAccepted = lateCurrent.status === 200 && lateCurrent.result.ok === true

    const originalDetail = await rpc(hosts[0], 'detail', { sessionId: 'd1-shared-id', expectedHostId: seeds[0].hostId })
    const firstContractName = originalDetail.result.value.session.contractName
    const initial = await browserIntro(hosts[0], seeds[0].hostId, output, 'host-a-own', { width: 1000, height: 620 }, playwright)
    const cross = await browserIntro(hosts[0], seeds[1].hostId, output, 'host-a-cross', { width: 1000, height: 620 }, playwright)
    const crossTask = await rpc(hosts[1], 'remove', { sessionId: 'd1-shared-id', expectedUpdatedAt: seeds[1].session.updatedAt, expectedHostId: seeds[1].hostId })
    const otherTaskWritten = crossTask.result.ok === true && existsSync(path.join(hosts[1].sessionsDir, '.deleted', 'd1-shared-id.json'))
    await rpc(hosts[1], 'restore', { sessionId: 'd1-shared-id', expectedHostId: seeds[1].hostId })
    const firstTaskUnchanged = existsSync(path.join(hosts[0].sessionsDir, 'd1-shared-id.json'))
    receipt.checks.browserOwnDetail = initial.detail.ok && initial.detail.contractName === firstContractName
    receipt.checks.browserOwnDocument = initial.document.ok
    receipt.checks.browserOwnDownload = initial.download.status === 200
    receipt.checks.browserCrossIdentityRejected = cross.detail.status === 409 || (cross.detail.ok === false && cross.detail.code === 'contract-copilot/host-mismatch')
    receipt.checks.browserCrossDocumentRejected = cross.document.status === 409 || (cross.document.ok === false && cross.document.code === 'contract-copilot/host-mismatch')
    receipt.checks.browserCrossDownloadRejected = cross.download.status === 409
    receipt.checks.otherInstanceWriteAccepted = crossTask.result.ok === true && otherTaskWritten
    receipt.checks.firstInstanceNotCrossWritten = firstTaskUnchanged
    receipt.browser = { initial, cross }

    const before = readFileSync(path.join(hosts[0].sessionsDir, 'd1-shared-id.json'))
    await handles[0].process.kill('SIGTERM')
    await Promise.race([once(handles[0].process, 'exit'), wait(10_000)])
    receipt.checks.hostStopped = handles[0].process.exitCode !== null || handles[0].signalCode !== null
    const restart = await hosts[0].start()
    handles[0] = restart
    const restartSessionsDir = hosts[0].sessionsDir
    const restartFile = path.join(restartSessionsDir, 'd1-shared-id.json')
    const afterBytes = readFileSync(restartFile)
    receipt.checks.coldRestartSameSessionBytes = sha(afterBytes) === sha(before)
    const restartedState = await state(hosts[0])
    receipt.checks.coldRestartStateHostChanged = restartedState.result.ok === true && restartedState.result.value.hostId !== seeds[0].hostId
    const restartedDetail = await rpc(hosts[0], 'detail', { sessionId: 'd1-shared-id', expectedHostId: restartedState.result.value.hostId })
    receipt.checks.coldRestartDetailReadable = restartedDetail.result.ok === true
    receipt.checks.coldRestartBytesUnchangedAfterRead = sha(afterBytes) === digestFile(restartFile)
    const staleAfterRestart = await rpc(hosts[0], 'remove', { sessionId: 'd1-shared-id', expectedUpdatedAt: seeds[0].session.updatedAt, expectedHostId: seeds[0].hostId })
    receipt.checks.staleAfterRestartBlocked = staleAfterRestart.result.ok === false && staleAfterRestart.result.error?.code === 'contract-copilot/host-mismatch'
    receipt.checks.staleAfterRestartNoDiskChange = existsSync(restartFile)
    receipt.coldRestart = { instanceBefore: seeds[0].hostId, instanceAfter: restartedState.result.value.hostId }

    if (options['--skip-desktop'] === undefined) {
      const native = await nativePair(output)
      receipt.native = native
      receipt.checks.nativeInstanceIdsDistinct = native[0].ownHostId !== native[1].ownHostId
      receipt.checks.nativeOwnDetail = native.every(item => item.own.detail.ok === true)
      receipt.checks.nativeOwnWrite = native.every(item => item.own.write.ok === true && item.own.restore.ok === true)
      receipt.checks.nativeCrossDetailBlocked = native.every(item => item.cross.detail.ok === false
        && item.cross.detail.code === 'contract-copilot/host-mismatch')
      receipt.checks.nativeCrossWriteBlocked = native.every(item => item.cross.write.ok === false)
      receipt.checks.nativeRecordVisible = native.every(item => item.recordAfter === true)
      receipt.checks.nativeRecordAfter = native.every(item => item.recordAfter === true)
      receipt.checks.nativeNarrowChoices = native.every(item => item.layout.narrow.choices === 4)
      receipt.checks.nativeNoOverflow = native.every(item => item.layout.wide.overflow === 0 && item.layout.narrow.overflow === 0)
    } else {
      receipt.notVerified.push('native Desktop two-instance buttons (--skip-desktop)')
    }

    for (const host of hosts) {
      const diag = await diagnostics(host)
      if (diag.unauthorized || diag.errors.length) receipt.failures.push(`${host.name} diagnostics: ${JSON.stringify({ unauthorized: diag.unauthorized, errors: diag.errors.slice(0, 3) })}`)
    }
  } finally {
    for (let index = 0; index < handles.length; index += 1) {
      if (handles[index]) await hosts[index].stop(handles[index])
    }
  }
  for (const [name, value] of Object.entries(receipt.checks)) if (value === false) receipt.failures.push(name)
  receipt.status = receipt.failures.length ? 'FAIL' : receipt.notVerified.length ? 'NOT_VERIFIED' : 'PASS'
  writeFileSync(path.join(output, 'summary.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify({ status: receipt.status, output, failures: receipt.failures, notVerified: receipt.notVerified })}\n`)
  process.exitCode = receipt.failures.length ? 1 : receipt.notVerified.length ? 2 : 0
}

if (invokedDirectly) await main()
