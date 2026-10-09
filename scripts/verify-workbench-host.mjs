/** Isolated real Cordis/Connection/WebServer consumer; no production profile or model. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const hostModules = process.argv[2]
assert(hostModules && path.isAbsolute(hostModules), 'usage: node scripts/verify-workbench-host.mjs <host node_modules> [--expect-registration-error]')
const negative = process.argv.includes('--expect-registration-error')
const packageRoot = fileURLToPath(new URL('../', import.meta.url))
const hostFiles = ['@deepseek-ai/cordis', '@deepseek-ai/dsh-client-connection', '@deepseek-ai/dsh-host-webserver']
const sources = await Promise.all(hostFiles.map(async name => {
  const root = path.join(hostModules, name)
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  const bytes = await readFile(path.join(root, 'lib/index.js'))
  assert.equal(pkg.version, name.endsWith('/cordis') ? '4.0.4' : '0.1.7-rc.2')
  return { name, version: pkg.version, sha256: createHash('sha256').update(bytes).digest('hex') }
}))
const { Context, Service } = await import(pathToFileURL(path.join(hostModules, hostFiles[0], 'lib/index.js')))
const connectionPlugin = await import(pathToFileURL(path.join(hostModules, hostFiles[1], 'lib/index.js')))
const { WebServer } = await import(pathToFileURL(path.join(hostModules, hostFiles[2], 'lib/index.js')))
const { registerHostApi } = await import('../lib/host-api.js')
const { SessionStore } = await import('../lib/session.js')
const { WORKBENCH_RPC_CHANNEL, WORKBENCH_RPC_PREFIX, WORKBENCH_EVENTS_PATH, WORKBENCH_DOWNLOAD_PATH } = await import('../lib/workbench-protocol.js')
const rpcEndpoint = `${WORKBENCH_RPC_PREFIX ?? ''}state`

const checks = []
const check = (name, value) => { assert.equal(value, true, name); checks.push(name) }
const until = async (test, name) => {
  const deadline = Date.now() + 5000
  while (!test()) {
    assert(Date.now() < deadline, `timeout: ${name}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }
const root = await mkdtemp(path.join(tmpdir(), 'cc-host-registration-'))
const ctx = new Context()
const config = { skillRoot: path.join(root, 'unused-skill'), sessionsDir: path.join(root, 'sessions'), pythonExecutable: 'python3', injectProgress: false, workbench: { enabled: true } }
const store = new SessionStore(config.sessionsDir)

// The credential-provider seam is synthetic and memory-only. Official Connection
// still generates/validates its real signed cookie and applies its Host/Origin fence.
class SyntheticCredentials extends Service {
  records = new Map()
  constructor(owner) { super(owner, 'credentials') }
  async modifyRecord(key, update) {
    const change = await update(this.records.get(key))
    if (change !== undefined) this.records.set(key, change)
    return this.records.get(key)
  }
}

try {
  const workbench = ctx.plugin({ name: 'contract-workbench-probe', apply(owner) { registerHostApi(owner, config, store, { isBusy: () => false }) } })
  await settle()
  check('waits_without_connection', ctx.get('connection') === undefined)
  await ctx.plugin(SyntheticCredentials)
  const connectionFiber = ctx.plugin(connectionPlugin, {})
  await until(() => ctx.get('connection') !== undefined, 'Connection activation')
  await settle()
  if (negative) {
    const failure = ctx.logger.buffer.flatMap(message => message.args).find(arg => arg instanceof Error && arg.message === 'cannot get property "webServer" without inject')
    check('baseline_reproduces_production_error', failure !== undefined)
  } else {
    const connection = ctx.get('connection')
    const shared = connection.createSharedFetchHandler('/api')
    const preWeb = await shared.fetch(new Request(`http://127.0.0.1${WORKBENCH_DOWNLOAD_PATH}`))
    check('connection_only_has_no_workbench_routes', preWeb.status === 404)
    check('connection_only_has_no_activation_errors', ctx.logger.buffer.length === 0)
    let webFiber = ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await until(() => ctx.get('webServer')?.port > 0, 'loopback server')
    const web = ctx.get('webServer')
    await settle()
    const base = `http://127.0.0.1:${web.port}`
    const rootDisposer = web.register({ kind: 'exact', path: '/', handler(req, res) {
      if (!connection.authorizeIndex(req, res)) return
      res.writeHead(200); res.end('synthetic host')
    } })
    const login = await fetch(connection.authenticatedUrl(`${base}/`), { redirect: 'manual', signal: AbortSignal.timeout(5000) })
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0]
    check('official_cookie_exchange', login.status === 303 && typeof cookie === 'string')
    const rpc = (headers = { cookie }, endpoint = rpcEndpoint, payload = {}) => fetch(`${base}${WORKBENCH_RPC_CHANNEL}/${endpoint}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ type: 'client-request', rpcId: 'synthetic-state', method: endpoint, payload }),
      signal: AbortSignal.timeout(5000),
    })
    check('rpc_rejects_unauthenticated', (await rpc({})).status === 401)
    check('rpc_rejects_cross_origin', (await rpc({ cookie, origin: 'https://foreign.invalid' })).status === 403)
    const response = await rpc()
    const state = await response.json()
    check('rpc_state_over_real_http', response.status === 200 && state.result.ok && state.result.value.sessions.length === 0 && state.rpcId === 'synthetic-state')

    const contract = path.join(root, 'synthetic.docx')
    const bytes = Buffer.from('synthetic-download-fixture')
    await writeFile(contract, bytes)
    const session = store.create(contract, 'Synthetic contract')
    const downloadPath = `${WORKBENCH_DOWNLOAD_PATH}?sessionId=${encodeURIComponent(session.id)}&kind=source`
    const download = await fetch(`${base}${downloadPath}`, { headers: { cookie }, signal: AbortSignal.timeout(5000) })
    check('download_returns_exact_synthetic_bytes', download.status === 200 && Buffer.from(await download.arrayBuffer()).equals(bytes))
    check('download_rejects_unauthenticated', (await fetch(`${base}${downloadPath}`, { signal: AbortSignal.timeout(5000) })).status === 401)
    const removeEndpoint = `${WORKBENCH_RPC_PREFIX}remove`
    const removePayload = { sessionId: session.id, expectedUpdatedAt: session.updatedAt }
    check('remove_rejects_unauthenticated', (await rpc({}, removeEndpoint, removePayload)).status === 401)
    check('remove_rejects_cross_origin', (await rpc({ cookie, origin: 'https://foreign.invalid' }, removeEndpoint, removePayload)).status === 403)
    const removed = await (await rpc({ cookie }, removeEndpoint, removePayload)).json()
    check('remove_over_authenticated_http', removed.result.ok && removed.result.value.deletedSessionIds.includes(session.id) && store.get(session.id) === undefined)
    check('removed_record_download_unavailable', (await fetch(`${base}${downloadPath}`, { headers: { cookie }, signal: AbortSignal.timeout(5000) })).status === 404)
    const restored = await (await rpc({ cookie }, `${WORKBENCH_RPC_PREFIX}restore`, { sessionId: session.id })).json()
    check('restore_over_authenticated_http', restored.result.ok && !restored.result.value.deletedSessionIds.includes(session.id) && store.get(session.id)?.updatedAt === session.updatedAt)
    check('remove_restore_preserves_original', Buffer.from(await readFile(contract)).equals(bytes))
    const abort = new AbortController()
    const events = await fetch(`${base}${WORKBENCH_EVENTS_PATH}`, { headers: { cookie }, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]) })
    check('sse_over_real_http', events.status === 200 && events.headers.get('content-type')?.startsWith('text/event-stream'))
    const reader = events.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    const readEvent = async () => {
      while (!pending.includes('\n\n')) {
        const chunk = await reader.read()
        assert(!chunk.done, 'SSE closed before complete event')
        pending += decoder.decode(chunk.value, { stream: true })
        assert(pending.length <= 65536, 'synthetic SSE event exceeded bounded buffer')
      }
      const end = pending.indexOf('\n\n') + 2
      const event = pending.slice(0, end)
      pending = pending.slice(end)
      return event
    }
    const snapshot = await readEvent()
    check('sse_initial_snapshot', snapshot.includes('event: snapshot\n') && snapshot.includes(session.id))
    store.transition(session.id, 'contract_copilot_intake', 'intake_done')
    const listChanged = await readEvent()
    check('sse_list_revision_epoch', listChanged.includes('event: snapshot\n') && listChanged.includes(store.instanceId) && listChanged.includes('intake_done'))
    const changed = await readEvent()
    check('sse_session_update', changed.includes('event: session\n') && changed.includes(session.id) && changed.includes('intake_done'))
    abort.abort()
    await reader.cancel().catch(() => {})
    rootDisposer()
    await webFiber.dispose()
    await settle()
    check('webserver_withdrawal_cleans_fetch_routes', (await shared.fetch(new Request(`http://127.0.0.1${downloadPath}`))).status === 404)
    webFiber = ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await until(() => ctx.get('webServer')?.port > 0, 'server reprovide')
    await settle()
    const reprovidedDownload = await shared.fetch(new Request(`http://127.0.0.1${downloadPath}`))
    check('dependency_reprovide_registers_without_duplicates', reprovidedDownload.status === 200)
    await reprovidedDownload.body?.cancel()
    await workbench.dispose()
    await settle()
    const afterUnload = await shared.fetch(new Request(`http://127.0.0.1${WORKBENCH_RPC_CHANNEL}/${rpcEndpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'after-unload', method: rpcEndpoint, payload: {} }) }))
    check('workbench_unload_cleans_rpc', afterUnload.status === 404)
    check('workbench_unload_cleans_fetch', (await shared.fetch(new Request(`http://127.0.0.1${downloadPath}`))).status === 404)
    check('no_activation_or_cleanup_errors', ctx.logger.buffer.length === 0)
    await connectionFiber.dispose()
    await webFiber.dispose()
  }
  const bytes = await readFile(path.join(packageRoot, 'lib/host-api.js'))
  console.log(JSON.stringify({ mode: negative ? 'negative-control' : 'fixed', sources, hostApiSha256: createHash('sha256').update(bytes).digest('hex'), checks, auth: negative ? 'N/A' : 'official signed cookie; synthetic memory-only credential provider', gui: 'NOT_VERIFIED', model: 'N/A' }, null, 2))
} finally {
  await ctx.fiber.dispose()
  await rm(root, { recursive: true, force: true })
}
