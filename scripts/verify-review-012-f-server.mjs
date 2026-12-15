/** Isolated real-Host data plane for CC-DSH-012-F; deterministic analysis replaces the model. */
import { spawnSync } from 'node:child_process'
import { cpSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const pluginRoot = path.dirname(require.resolve('../package.json'))
const sourceSkillRoot = process.env.CC_F_SKILL_ROOT
if (!sourceSkillRoot) throw new Error('CC_F_SKILL_ROOT is required')
const sourceFixture = process.env.CC_F_SOURCE_FIXTURE
  ?? path.join(pluginRoot, 'tests/fixtures/contract-review-012/source.docx')
const clientPath = path.join(pluginRoot, 'lib/client.js')

for (const candidate of [sourceSkillRoot, sourceFixture, clientPath]) {
  if (!existsSync(candidate)) throw new Error(`required input missing: ${candidate}`)
}
const cli = path.join(sourceSkillRoot, 'scripts/review/apply_review_plan.py')
if (!existsSync(cli)) throw new Error('real Skill CLI missing')
const python = spawnSync('python3', ['-c', 'import docx, defusedxml'], { encoding: 'utf8' })
if (python.status !== 0) throw new Error('python docx/defusedxml unavailable')

const runtime = path.resolve(process.env.CC_F_RUNTIME ?? '/private/tmp/contract-review-012-f-runtime')
if (!runtime.startsWith('/private/tmp/') || runtime === '/private/tmp') throw new Error('runtime must be a private /tmp subdirectory')
mkdirSync(path.dirname(runtime), { recursive: true })
if (existsSync(runtime)) throw new Error(`runtime must be a new directory: ${runtime}`)
mkdirSync(runtime, { mode: 0o700 })
const skillRoot = path.join(runtime, 'skill')
mkdirSync(path.join(skillRoot, 'config'), { recursive: true })
cpSync(path.join(sourceSkillRoot, 'scripts'), path.join(skillRoot, 'scripts'), {
  recursive: true,
  filter: candidate => !candidate.includes('__pycache__') && !candidate.includes('/tests/'),
})
for (const [name, value] of Object.entries({
  CONTRACT_COPILOT_CONFIG_DIR: path.join(skillRoot, 'config'),
  CONTRACT_COPILOT_REVIEWER_PROFILE: path.join(skillRoot, 'config/reviewer_profile.example.json'),
  CONTRACT_COPILOT_REVIEW_MEMORY: path.join(skillRoot, 'config/review_memory.example.json'),
})) process.env[name] = value
process.env.TMPDIR = path.join(runtime, 'tmp')
mkdirSync(process.env.TMPDIR, { recursive: true })

const { SessionStore } = await import(pathToFileURL(path.join(pluginRoot, 'lib/session.js')))
const {
  workbenchRpcResponse, workbenchEventsResponse, workbenchDownloadResponse,
  workbenchImportResponse, workbenchPagesResponse, workbenchContextImageResponse,
} = await import(pathToFileURL(path.join(pluginRoot, 'lib/host-api.js')))
const { ContractAgentCoordinator } = await import(pathToFileURL(path.join(pluginRoot, 'lib/agent-coordinator.js')))
const { registerAnalyzeTool } = await import(pathToFileURL(path.join(pluginRoot, 'lib/tools/analyze.js')))
const { registerApplyTool } = await import(pathToFileURL(path.join(pluginRoot, 'lib/tools/apply.js')))
const { registerFinalizeTool } = await import(pathToFileURL(path.join(pluginRoot, 'lib/tools/finalize.js')))

const sessionsDir = path.join(runtime, 'sessions')
const store = new SessionStore(sessionsDir)
const config = {
  skillRoot, pythonExecutable: 'python3', sessionsDir, injectProgress: false,
  workbench: { enabled: true, analysisContractTextMaxChars: 40_000 },
}

const handles = new Map()
const idleGates = new Map()
const followups = []
const fakeContext = {
  agents: {
    get: () => undefined,
    resume: async () => { throw new Error('resume is outside deterministic first-run scope') },
    create: async ({ sessionId }) => {
      const resetIdleGate = () => {
        let resolveGate
        const promise = new Promise(resolve => { resolveGate = resolve })
        idleGates.set(String(sessionId), { resolve: resolveGate, promise })
      }
      const agent = {
        id: sessionId,
        followup: message => { resetIdleGate(); followups.push({ sessionId: String(sessionId), message }) },
        cancel: () => idleGates.get(String(sessionId))?.resolve(),
        whenIdle: () => idleGates.get(String(sessionId))?.promise ?? Promise.resolve(),
      }
      const handle = { agent, dispose: async () => idleGates.delete(String(sessionId)) }
      handles.set(String(sessionId), handle)
      return handle
    },
  },
  agentDefaultModel: { currentSelection: () => ({ provider: 'deterministic', model: '012f' }) },
}
const capture = registrar => {
  let tool
  registrar({ tools: { register: value => { tool = value } } })
  if (!tool) throw new Error('tool registration failed')
  return tool
}
const analyzeTool = capture(context => registerAnalyzeTool(context, config, store))
const applyTool = capture(context => registerApplyTool(context, config, store))
const finalizeTool = capture(context => registerFinalizeTool(context, store))
const coordinator = new ContractAgentCoordinator(fakeContext, store, {
  pythonExecutable: 'python3', readGuidance: () => '确定性验收指导：按合同事实生成可复核修订。',
  renderDraft: async (session, sourcePlanHash, signal) => {
    const { prepareDraft } = await import(pathToFileURL(path.join(pluginRoot, 'lib/review-draft.js')))
    await prepareDraft(config, store, session, sourcePlanHash, signal)
  },
})

const contractTexts = {
  first: '软件采购与实施合同。软件交付后五个工作日内未提出异议的，视为验收合格。合同签署后三十日内支付全款。双方对履约过程中获取的全部信息永久保密。',
}
const planFor = name => ({
  summary: {
    contractType: '软件采购', partyA: '海泽数字（示例）', partyB: '软件供应商（示例）',
    businessOverview: '采购软件及实施支持', contractAmount: '未载明', paymentTerms: '签署后三十日内付款',
    rightsObligations: '交付、验收、付款和保密', overallRisk: '中', coreConclusion: '修改验收、付款与保密后可签',
    keyRecommendations: ['明确验收', '挂钩付款', '约定保密期限'],
  },
  findings: [
    {
      id: 'R001', risk: '验收标准与签字人未明确', title: '验收标准与签字人未明确',
      description: '默认验收缺少生产环境确认。', clause: '第 4 条 · 验收', severity: 'P0', risk_level: 'P0',
      target_text: '软件交付后五个工作日内未提出异议的，视为验收合格。',
      replacement_text: '涉及生产环境上线的项目，供应商应提交测试报告，由采购及信息安全负责人书面确认后完成验收。',
      suggestion: '生产环境上线前完成联署测试，再由双方书面验收。', action: 'replace', force_edit: true,
      comment: name.includes('乙') ? '第二单复核确认：生产上线须完成联署测试。' : '生产上线须完成联署测试。',
      legal_basis: '业务确认邮件与合同验收条款', evidence: { documentLevel: false, materialIds: [], rules: [] },
    },
    {
      id: 'R002', risk: '付款触发早于验收', title: '付款触发早于验收', description: '付款与验收结果无关联。',
      clause: '第 5 条 · 付款', severity: 'P0', risk_level: 'P0',
      target_text: '合同签署后三十日内支付全款。', replacement_text: '尾款在书面验收通过、收到合规发票后支付。',
      suggestion: '尾款以书面验收和合规发票为前提。', action: 'replace', force_edit: true,
      comment: '付款必须与验收和发票挂钩。', legal_basis: '合同付款条款与商业合理审查口径',
      evidence: { documentLevel: false, materialIds: [], rules: [] },
    },
    {
      id: 'R003', risk: '保密期限未约定', title: '保密期限未约定', description: '永久保密缺少范围区分。',
      clause: '第 8 条 · 保密', severity: 'P1', risk_level: 'P1',
      target_text: '双方对履约过程中获取的全部信息永久保密。', replacement_text: '区分商业秘密和其他保密信息，分别约定保密期限。',
      suggestion: '按商业秘密和其他信息分别设定期限。', action: 'replace', force_edit: true,
      comment: '保密期限应区分商业秘密和普通信息。', legal_basis: '合同保密条款',
      evidence: { documentLevel: false, materialIds: [], rules: [] },
    },
    {
      id: 'R004', risk: '全文事项：交付材料清单待确认', title: '全文事项：交付材料清单待确认',
      description: '交付材料清单需业务确认，不对应单一正文落点。', clause: '全文事项', severity: 'P2', risk_level: 'P2',
      suggestion: '在意见书中确认附件清单。', action: 'report-only', comment: '附件清单需业务确认。',
      legal_basis: '合同附件结构', evidence: { documentLevel: true, materialIds: [], rules: [] },
    },
  ],
})

const analysisDone = new Set()
const deliveryDone = new Set()
const retryDelivery = process.env.CC_F_RETRY_DELIVERY === '1'
let simulatedDeliveryFailure = false
const agentEvents = []
let autoQueue = Promise.resolve()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const traceAgent = detail => {
  agentEvents.push({ at: new Date().toISOString(), ...detail })
  if (agentEvents.length > 200) agentEvents.shift()
}
async function settleAnalysis(session) {
  const id = session.id
  if (!session.preflight || session.automation?.status !== 'running-analysis' || analysisDone.has(id)) return
  analysisDone.add(id)
  traceAgent({ phase: 'analysis', event: 'settle-start', id, dshSessionId: session.dshSessionId })
  await sleep(10)
  const gate = idleGates.get(String(session.dshSessionId))
  if (!gate) throw new Error(`analysis gate missing: ${id}`)
  const execution = { agent: handles.get(String(session.dshSessionId))?.agent, signal: new AbortController().signal }
  const plan = planFor(session.contractName)
  if (session.contractName.includes('两单乙')) {
    const frozen = session.reviewContext
    if (frozen?.rules?.length !== 1 || frozen?.materials?.length !== 3) throw new Error('second review did not freeze one rule and three materials')
    plan.findings[0].evidence = {
      materialIds: frozen.materials.map(material => material.id),
      rules: frozen.rules.map(({ id: ruleId, revision }) => ({ id: ruleId, revision })),
    }
    const prompt = followups.findLast(entry => entry.sessionId === String(session.dshSessionId))?.message
    const promptText = JSON.stringify(prompt)
    if (!promptText.includes('their-proposal') || !promptText.includes('unverified')
      || !frozen.materials.every(material => promptText.includes(material.text))
      || !promptText.includes(frozen.rules[0].id)) throw new Error('second analysis prompt did not carry frozen facts')
    traceAgent({ phase: 'analysis', event: 'frozen-evidence', id,
      ruleId: frozen.rules[0].id, ruleRevision: frozen.rules[0].revision,
      materialIds: frozen.materials.map(material => material.id),
      promptCarriesMaterialsAndRule: true,
      promptPreservesUnconfirmedStatuses: true,
      promptIncludesNonAgreementInstruction: promptText.includes('不能把要求、提议、截图转写或待核实信息写成已达成的合同约定') })
  }
  const accepted = await analyzeTool.execute({ sessionId: id, ...plan }, execution)
  if (accepted.status !== 'accepted') throw new Error(`deterministic analysis rejected: ${JSON.stringify(accepted)}`)
  await sleep(10)
  gate.resolve()
  traceAgent({ phase: 'analysis', event: 'accepted', id, applied: accepted })
  await coordinator.whenSettled(id)
  traceAgent({ phase: 'analysis', event: 'coordinator-settled', id })
}
async function settleDelivery(session) {
  const id = session.id
  traceAgent({ phase: 'delivery', event: 'callback', id, state: session.state, automationStatus: session.automation?.status })
  if (session.automation?.status !== 'running-delivery' || deliveryDone.has(id)) {
    traceAgent({ phase: 'delivery', event: 'skip', id, reason: session.automation?.status !== 'running-delivery' ? 'status' : 'already-done' })
    return
  }
  traceAgent({ phase: 'delivery', event: 'settle-start', id, dshSessionId: session.dshSessionId })
  await sleep(10)
  const gate = idleGates.get(String(session.dshSessionId))
  if (!gate) throw new Error(`delivery gate missing: ${id}`)
  if (retryDelivery && !simulatedDeliveryFailure) {
    simulatedDeliveryFailure = true
    traceAgent({ phase: 'delivery', event: 'simulated-idle-before-apply', id })
    gate.resolve()
    await coordinator.whenSettled(id)
    traceAgent({ phase: 'delivery', event: 'simulated-failure-settled', id })
    return
  }
  deliveryDone.add(id)
  const execution = { agent: handles.get(String(session.dshSessionId))?.agent, signal: new AbortController().signal }
  traceAgent({ phase: 'delivery', event: 'apply-start', id, agentPresent: Boolean(execution.agent) })
  const applied = await applyTool.execute({ sessionId: id }, execution)
  traceAgent({ phase: 'delivery', event: 'apply-done', id, applied })
  if (!['success', 'partial'].includes(applied.kind)) throw new Error(`delivery apply failed: ${JSON.stringify(applied)}`)
  await finalizeTool.execute({ sessionId: id }, execution)
  traceAgent({ phase: 'delivery', event: 'finalize-done', id })
  await sleep(10)
  gate.resolve()
  traceAgent({ phase: 'delivery', event: 'idle-resolved', id })
  await coordinator.whenSettled(id)
  traceAgent({ phase: 'delivery', event: 'coordinator-settled', id })
}
store.subscribe(session => {
  traceAgent({
    phase: 'subscription', event: 'save', id: session.id, state: session.state,
    automationStatus: session.automation?.status
  })
  autoQueue = autoQueue.then(async () => {
    try {
      await settleAnalysis(store.get(session.id))
      await settleDelivery(store.get(session.id))
    } catch (error) {
      diagnostics.errors.push(`deterministic-agent:${session.id}:${error?.message ?? String(error)}`)
    }
  }).catch(() => {})
})

const cookieToken = randomBytes(32).toString('hex')
const cookieName = 'ccf_session'
const cookie = `${cookieName}=${cookieToken}; Path=/; SameSite=Strict; HttpOnly`
const diagnostics = { requests: 0, unauthorized: 0, errors: [], agentEvents }
const clientHash = createHash('sha256').update(readFileSync(clientPath)).digest('hex')
const reactPath = path.join(pluginRoot, 'node_modules/react/umd/react.production.min.js')
const reactDomPath = path.join(pluginRoot, 'node_modules/react-dom/umd/react-dom.production.min.js')
const page = `<!doctype html><meta charset="utf-8"><title>CC-DSH-012-F 隔离合同审查</title>
<style>html,body{margin:0;font:14px system-ui;background:var(--dsw-alias-bg-base,#f7f7f7);color:#222}
#shell{display:grid;grid-template-columns:210px 1230px;height:820px}nav{padding:12px;background:#eceef0}
#main{min-width:0;min-height:0;overflow:hidden}button{font:inherit}</style>
<div id="shell"><nav aria-label="全局面板"><button aria-label="合同审查">合同审查</button></nav><main id="main"></main></div>
<script src="/react.js"></script><script src="/react-dom.js"></script>
<script>
window.__ccfPageErrors=[]
window.addEventListener('unhandledrejection',event=>window.__ccfPageErrors.push(String(event.reason)))
const registrations=[];let loaded
const reactJSX={Fragment:React.Fragment,jsx:(type,props,key)=>React.createElement(type,key===undefined?props:{...props,key}),jsxs:(type,props,key)=>React.createElement(type,key===undefined?props:{...props,key})}
window.__ModuleLoader__={load:({factory})=>{loaded=factory(name=>{if(name==='react')return React;if(name==='react/jsx-runtime')return reactJSX;throw Error('unavailable '+name)})}}
const connection={rpc:{call:async(channel,endpoint,payload,signal)=>{
  const request=await fetch(channel+'/'+endpoint,{method:'POST',credentials:'same-origin',signal,headers:{'content-type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:'ccf-'+crypto.randomUUID(),method:endpoint,payload})})
  const reply=await request.json();return reply.result
}}}
const mount=ReactDOM.createRoot(document.querySelector('#main'))
function selectPanel(key){
  const entry=registrations.find(item=>item.options.name==='main'&&item.options.key===key)
  let props=null
  try{props=entry?.options.inject()??null}catch(error){props={injectError:String(error)}}
  window.__ccfMountProps={
    keys:Object.keys(props??{}),
    clientType:typeof props?.client,
    eventsType:typeof props?.client?.eventsUrl,
    proto:props?.client?Object.getOwnPropertyNames(Object.getPrototypeOf(props.client)):[]
  }
  mount.render(entry?React.createElement(entry.component,props):null)
}
window.__ccfRegistrations=registrations
document.querySelectorAll('nav button').forEach(button=>button.onclick=()=>selectPanel(button.dataset.key))
</script><script src="/client.js"></script><script>
loaded.apply({effect:setup=>setup(),get:name=>name==='connection'?connection:undefined,layout:{selectPanel},slots:{inject:(_name,callback)=>callback(),register:(options,component)=>{registrations.push({options,component});return()=>{}}}})
const panel=registrations.find(item=>item.options.name==='sidebar.panellist')
if(!panel)throw Error('wrong client registration')
window.__ccfServer=${JSON.stringify(diagnostics)}
const launcher=document.createElement('button');launcher.setAttribute('aria-label',panel.options.label);launcher.dataset.key=panel.options.id;launcher.textContent=panel.options.label;launcher.onclick=()=>selectPanel(panel.options.id);document.querySelector('nav').append(launcher);selectPanel(null)
</script>`

function authOk(request) {
  return request.headers.cookie?.split(/;\s*/u).some(value => value === `${cookieName}=${cookieToken}`) ?? false
}
async function toRequest(request, pathname) {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.from(await new Promise((resolve, reject) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  }))
  return new Request(url, { method: request.method, headers: request.headers, body, duplex: 'half' })
}
async function send(nodeResponse, response) {
  const headers = {}
  response.headers.forEach((value, key) => { headers[key] = value })
  nodeResponse.writeHead(response.status, headers)
  if (!response.body) { nodeResponse.end(); return }
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    nodeResponse.write(Buffer.from(value))
  }
  nodeResponse.end()
}
const server = createServer(async (request, response) => {
  diagnostics.requests += 1
  const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
  try {
    if (pathname.startsWith('/api/')) {
      if (!authOk(request)) { diagnostics.unauthorized += 1; response.writeHead(401).end(); return }
      const hostRequest = await toRequest(request, pathname)
      if (pathname === '/api/contract-copilot.events') return await send(response, workbenchEventsResponse(hostRequest, store))
      if (pathname === '/api/contract-copilot.import-docx') return await send(response, await workbenchImportResponse(hostRequest, config, store))
      if (pathname === '/api/contract-copilot.read-context-image') return await send(response, await workbenchContextImageResponse(hostRequest))
      if (pathname === '/api/contract-copilot.download') return await send(response, workbenchDownloadResponse(hostRequest, store))
      if (pathname === '/api/contract-copilot.pages') return await send(response, await workbenchPagesResponse(hostRequest, store))
      if (pathname.startsWith('/api/contract-copilot.')) {
        const endpoint = pathname.slice('/api/contract-copilot.'.length)
        return await send(response, await workbenchRpcResponse(hostRequest, endpoint, config, store, coordinator))
      }
    }
    if (pathname === '/__driver/diagnostics') {
      if (!authOk(request)) { diagnostics.unauthorized += 1; response.writeHead(401).end(); return }
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify(diagnostics))
      return
    }
    if (pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': cookie }).end(page)
      return
    }
    const assets = {
      '/client.js': [clientPath, 'text/javascript; charset=utf-8'],
      '/react.js': [reactPath, 'text/javascript; charset=utf-8'],
      '/react-dom.js': [reactDomPath, 'text/javascript; charset=utf-8'],
    }
    const asset = assets[pathname]
    if (asset && existsSync(asset[0])) {
      response.writeHead(200, { 'content-type': asset[1] })
      createReadStream(asset[0]).pipe(response)
      return
    }
    response.writeHead(404).end()
  } catch (error) {
    diagnostics.errors.push(error?.message ?? String(error))
    if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ok: false, error: { code: 'driver/internal', message: 'driver request failed' } }))
  }
})

const port = await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => resolve(server.address().port))
})
const shutdown = async () => {
  await coordinator.dispose().catch(() => {})
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
process.once('SIGTERM', () => { void shutdown() })
process.once('SIGINT', () => { void shutdown() })
process.stdout.write(`${JSON.stringify({
  ready: true, url: `http://127.0.0.1:${port}/`, clientHash,
  skillConfig: 'empty copies of source example files; source skill remains read-only',
})}\n`)
setInterval(() => {
  if (!diagnostics.errors.length) return
  process.stderr.write(`${JSON.stringify(diagnostics)}\n`)
}, 1000).unref()
