/** Host workbench tests: validation, persistence, routes, SSE, and downloads. */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginConfig } from '../src/config.ts'
import type { ContractAgentCoordinator } from '../src/agent-coordinator.ts'
import { AgentCoordinatorError } from '../src/agent-coordinator.ts'
import { beginPlanReview } from '../src/plan-review.ts'
import {
  handleWorkbenchRpc,
  registerHostApi,
  workbenchDownloadResponse,
  workbenchPagesResponse,
  workbenchEventsResponse,
  workbenchImportResponse,
  workbenchRpcResponse,
} from '../src/host-api.ts'
import { SessionStore } from '../src/session.ts'
import { wordEngineAssets, wordEngineRoutePath } from '../src/word-engine-assets.ts'
import type { DocumentView } from '../src/workbench-protocol.ts'
import { WORKBENCH_PAGES_PATH, WORKBENCH_CONTEXT_IMAGE_PATH, WORKBENCH_DOWNLOAD_PATH, WORKBENCH_EVENTS_PATH, WORKBENCH_IMPORT_PATH, WORKBENCH_RPC_CHANNEL, WORKBENCH_RPC_ENDPOINTS, WORKBENCH_RPC_PREFIX } from '../src/workbench-protocol.ts'

let root: string
let store: SessionStore
let config: PluginConfig

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'cc-workbench-'))
  store = new SessionStore(path.join(root, 'sessions'))
  config = {
    skillRoot: path.join(root, 'skill'),
    pythonExecutable: 'python3',
    sessionsDir: path.join(root, 'sessions'),
    injectProgress: true,
    workbench: { enabled: true },
  }
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const COMMENTED_DOCUMENT_XML = '<?xml version="1.0"?>'
  + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
  + '<w:p><w:r><w:t>付款条款：</w:t></w:r>'
  + '<w:commentRangeStart w:id="0"/><w:r><w:t>三十日内</w:t></w:r><w:commentRangeEnd w:id="0"/>'
  + '<w:r><w:commentReference w:id="0"/></w:r></w:p>'
  + '<w:p><w:r><w:t>其他正文</w:t></w:r></w:p>'
  + '</w:body></w:document>'

const COMMENTED_COMMENTS_XML = '<?xml version="1.0"?>'
  + '<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
  + '<w:comment w:id="0" w:author="杨卫薪｜示例律所" w:date="2026-09-04"><w:p><w:t>付款期限过短</w:t></w:p></w:comment>'
  + '<w:comment w:id="9" w:author="杨卫薪｜示例律所" w:date="2026-09-04"><w:p><w:t>孤儿批注</w:t></w:p></w:comment>'
  + '</w:comments>'

/** 用 python3 zipfile 造一个带批注范围与孤儿批注的最小 DOCX。 */
function writeCommentedDocx(filePath: string): void {
  const script = [
    'import sys, zipfile',
    "z = zipfile.ZipFile(sys.argv[1], 'w')",
    "z.writestr('word/document.xml', sys.argv[2])",
    "z.writestr('word/comments.xml', sys.argv[3])",
    'z.close()',
  ].join('\n')
  const result = spawnSync('python3', ['-c', script, filePath, COMMENTED_DOCUMENT_XML, COMMENTED_COMMENTS_XML], { encoding: 'utf-8' })
  if (result.status !== 0) throw new Error(`fixture 生成失败: ${result.stderr}`)
}

describe('handleWorkbenchRpc', () => {
  it('新建审查只接受存在的 DOCX，并返回前置信息表单', async () => {
    const contract = path.join(root, '采购合同.docx')
    writeFileSync(contract, 'fixture')

    const result = await handleWorkbenchRpc(config, store, 'start', { contractPath: contract })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toMatchObject({ contractName: '采购合同' })
    expect((result.value as { missing: unknown[] }).missing.length).toBeGreaterThan(0)
    expect(store.listRecent()).toHaveLength(1)
  })

  it('拒绝非 DOCX 与畸形 session id', async () => {
    const text = path.join(root, 'contract.txt')
    writeFileSync(text, 'fixture')

    await expect(handleWorkbenchRpc(config, store, 'start', { contractPath: text }))
      .resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/bad-request' } })
    await expect(handleWorkbenchRpc(config, store, 'detail', { sessionId: '../escape' }))
      .resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/bad-request' } })
  })

  it('确认答案写回对应 session', async () => {
    const session = store.create(path.join(root, 'contract.docx'), 'contract')

    await expect(handleWorkbenchRpc(config, store, 'answers', {
      sessionId: session.id,
      fields: { partyRole: '甲方' },
    })).resolves.toEqual({ ok: true, value: { ok: true } })
    expect(store.get(session.id)?.pendingAnswers).toEqual({ partyRole: '甲方' })
  })

  it('记录列表携带客户与代表立场，供同名合同辨认', async () => {
    const session = store.create(path.join(root, '采购合同.docx'), '采购合同')
    session.intake = {
      clientName: '海泽数字（示例）', partyRole: '甲方', reviewPurpose: '签约前把关',
      reviewIntensity: '常规', editPolicy: 'revise-first',
      reviewer: { author: '合成审查人', organization: '合成机构' },
    }
    store.save(session)
    await expect(handleWorkbenchRpc(config, store, 'state', {})).resolves.toMatchObject({
      ok: true, value: { sessions: [{ id: session.id, clientName: '海泽数字（示例）', partyRole: '甲方' }] },
    })
  })

  it('逐项批准计划并返回稳定的领域错误码', async () => {
    const session = store.create(path.join(root, 'contract.docx'), 'contract')
    const planPath = path.join(root, 'review-plan.json')
    writeFileSync(planPath, `${JSON.stringify({ findings: [{ id: 'R001', risk: '付款风险', action: 'auto' }] })}\n`)
    session.planPath = planPath
    session.planReview = beginPlanReview(planPath, undefined)
    store.save(session)

    await expect(handleWorkbenchRpc(config, store, 'approve', {
      sessionId: session.id,
      sourcePlanHash: session.planReview.sourcePlanHash,
      decisions: [],
    })).resolves.toMatchObject({
      ok: false,
      error: { code: 'contract-copilot/incomplete-decisions' },
    })

    const approved = await handleWorkbenchRpc(config, store, 'approve', {
      sessionId: session.id,
      sourcePlanHash: session.planReview.sourcePlanHash,
      decisions: [{ findingId: 'R001', disposition: 'accept' }],
    })
    expect(approved).toMatchObject({ ok: true, value: { ok: true, approvedFindings: 1, omittedFindings: 0 } })
    expect(store.get(session.id)?.planReview?.status).toBe('approved')
  })

  it('通过工作台命令启动专属 Agent 并保留控制器错误码', async () => {
    const session = store.create(path.join(root, 'contract.docx'), 'contract')
    store.transition(session.id, 'contract_copilot_intake', 'intake_done')
    const runAnalysis = vi.fn(async () => ({ accepted: true as const, dshSessionId: 'agent-1', phase: 'analysis' as const }))
    const coordinator = { runAnalysis } as unknown as ContractAgentCoordinator

    await expect(handleWorkbenchRpc(config, store, 'run-analysis', { sessionId: session.id }, coordinator))
      .resolves.toMatchObject({ ok: true, value: { accepted: true, phase: 'analysis' } })
    expect(runAnalysis).toHaveBeenCalledWith(session.id)

    const busy = {
      runAnalysis: vi.fn(async () => {
        throw new AgentCoordinatorError('contract-copilot/agent-busy', 'busy')
      }),
    } as unknown as ContractAgentCoordinator
    await expect(handleWorkbenchRpc(config, store, 'run-analysis', { sessionId: session.id }, busy))
      .resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/agent-busy' } })
  })

  it('document RPC 返回稳定锚点批注、正文标记与可解释降级', async () => {
    const contract = path.join(root, '审阅合同.docx')
    writeCommentedDocx(contract)
    const session = store.create(contract, '审阅合同')

    const result = await handleWorkbenchRpc(config, store, 'document', { sessionId: session.id })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const view = result.value as unknown as DocumentView
    expect(view.label).toBe('原合同')
    expect(view.comments).toHaveLength(2)

    const anchored = view.comments[0]
    expect(anchored).toMatchObject({ id: '0', author: '杨卫薪｜示例律所', text: '付款期限过短' })
    expect(anchored.anchorId).toMatch(/^ccm-[0-9a-f]{16}$/)
    expect(anchored.anchor).toEqual({ status: 'exact', paragraphIndex: 0, quote: '三十日内' })
    expect(view.html).toContain(`<span class="cc-comment-anchor" data-cc-anchor="${anchored.anchorId}">三十日内</span>`)
    expect(view.html).toContain(`data-cc-anchor="${anchored.anchorId}"`)

    const orphan = view.comments[1]
    expect(orphan.anchor).toEqual({ status: 'fallback', reason: 'orphan-comment' })
    expect(orphan.anchorId).not.toBe(anchored.anchorId)
    expect(view.html).not.toContain(`data-cc-anchor="${orphan.anchorId}"`)

    // 协议数据必须无损过 JSON（浏览器 RPC 传输路径）
    expect(JSON.parse(JSON.stringify(view.comments))).toEqual(view.comments)
  })
})

describe('Connection registration', () => {
  it('通过官方鉴权 /api 精确路由注册 RPC、事件与下载，并持有 disposer', () => {
    const register = vi.fn(() => async () => {})
    const effect = vi.fn((setup: () => unknown) => setup())
    const inject = vi.fn((_services: readonly string[], callback: (child: unknown) => void) => {
      callback({ effect, connection: { fetch: { register } } })
    })
    const ctx = { inject } as unknown as Context

    registerHostApi(ctx, config, store, {} as ContractAgentCoordinator)

    expect(inject).toHaveBeenCalledWith(['connection', 'webServer'], expect.any(Function))
    expect(register).toHaveBeenCalledTimes(WORKBENCH_RPC_ENDPOINTS.length + 5 + wordEngineAssets().length)
    expect(effect).toHaveBeenCalledTimes(WORKBENCH_RPC_ENDPOINTS.length + 5 + wordEngineAssets().length)
    expect(register.mock.calls.map(([route]) => route.path)).toEqual([
      ...WORKBENCH_RPC_ENDPOINTS.map(endpoint => `${WORKBENCH_RPC_CHANNEL}/${WORKBENCH_RPC_PREFIX}${endpoint}`),
      WORKBENCH_EVENTS_PATH,
      WORKBENCH_DOWNLOAD_PATH,
      WORKBENCH_PAGES_PATH,
      WORKBENCH_IMPORT_PATH,
      ...wordEngineAssets().map(wordEngineRoutePath),
      WORKBENCH_CONTEXT_IMAGE_PATH,
    ])
    for (const path of wordEngineAssets().map(wordEngineRoutePath)) {
      expect(register).toHaveBeenCalledWith(expect.objectContaining({ path, requestBody: 'buffered', methods: ['GET', 'HEAD'] }))
    }
    for (const path of [WORKBENCH_IMPORT_PATH, WORKBENCH_CONTEXT_IMAGE_PATH]) {
      expect(register).toHaveBeenCalledWith(expect.objectContaining({ path, requestBody: 'streaming', methods: ['POST'] }))
    }
  })

  it('workbench.enabled=false 时不等待 Connection', () => {
    const inject = vi.fn()
    registerHostApi({ inject } as unknown as Context, { ...config, workbench: { enabled: false } }, store)
    expect(inject).not.toHaveBeenCalled()
  })
})

describe('native page requests', () => {
  it('requires an explicit POST, an existing object and the correct record version', async () => {
    const url = new URL('http://dsh.test' + WORKBENCH_PAGES_PATH)
    url.searchParams.set('engine', 'word')
    const session = store.create('/unused/file.docx', '合成页面核对', { sourceHash: 'test', settings: {}, excerpt: '' })
    url.searchParams.set('sessionId', session.id)
    url.searchParams.set('kind', 'source')
    url.searchParams.set('version', 'stale')
    expect((await workbenchPagesResponse(new Request(url), store)).status).toBe(400)
    expect((await workbenchPagesResponse(new Request(url, { method: 'POST' }), store)).status).toBe(400)
    const req = () => new Request(url, { method: 'POST', headers: { 'x-contract-preview': '1' } })
    expect((await workbenchPagesResponse(req(), store)).status).toBe(409)
    url.searchParams.set('version', session.updatedAt)
    url.searchParams.set('kind', 'draft-reviewed')
    url.searchParams.set('draftId', 'wrong')
    expect((await workbenchPagesResponse(req(), store)).status).toBe(409)
  })
})

describe('RPC exact Fetch envelope', () => {
  const request = (body: unknown) => new Request(`http://dsh.test/api/contract-copilot.state`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })

  it('沿用官方 request schema 与 rpcId 往返', async () => {
    const response = await workbenchRpcResponse(request({ type: 'client-request', rpcId: 'state-1', method: 'contract-copilot.state', payload: {} }), 'state', config, store)
    expect(await response.json()).toMatchObject({ type: 'server-response', rpcId: 'state-1', result: { ok: true, value: { sessions: [] } } })
  })

  it('拒绝畸形信封与错误 content-type', async () => {
    const malformed = await workbenchRpcResponse(request({ method: 'state' }), 'state', config, store)
    expect(malformed.status).toBe(200)
    expect(await malformed.json()).toMatchObject({ type: 'server-response', rpcId: 'invalid-request', result: { ok: false, error: { code: 'gateway/bad-request' } } })
    const invalid = new Request('http://dsh.test/api/contract-copilot.state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })
    expect((await workbenchRpcResponse(invalid, 'state', config, store)).status).toBe(400)
    expect((await workbenchRpcResponse(new Request('http://dsh.test/api/contract-copilot.state'), 'state', config, store)).status).toBe(415)
  })

  it('不能借 state 路由分派伪造的写入方法', async () => {
    const contract = path.join(root, 'synthetic.docx')
    writeFileSync(contract, 'fixture')
    const response = await workbenchRpcResponse(request({ type: 'client-request', rpcId: 'forged-write', method: 'contract-copilot.start', payload: { contractPath: contract } }), 'state', config, store)
    expect(await response.json()).toMatchObject({ rpcId: 'forged-write', result: { ok: false, error: { code: 'gateway/bad-request' } } })
    expect(store.listRecent()).toEqual([])
  })
})

describe('authenticated Fetch handlers', () => {
  it('SSE 连接首先发送完整 session 快照并可取消', async () => {
    store.create(path.join(root, 'contract.docx'), 'contract')
    const response = workbenchEventsResponse(new Request(`http://dsh.test${WORKBENCH_EVENTS_PATH}`), store)
    const reader = response.body?.getReader()

    const first = await reader?.read()
    expect(new TextDecoder().decode(first?.value)).toContain('event: snapshot')
    expect(new TextDecoder().decode(first?.value)).toContain('contract')
    await reader?.cancel()
  })

  it('GET 流式返回源 DOCX，HEAD 只返回头部', async () => {
    const contract = path.join(root, '合同 文件.docx')
    writeFileSync(contract, 'docx-bytes')
    const session = store.create(contract, '合同 文件')
    const url = new URL(`http://dsh.test${WORKBENCH_DOWNLOAD_PATH}`)
    url.searchParams.set('sessionId', session.id)
    url.searchParams.set('kind', 'source')

    const get = workbenchDownloadResponse(new Request(url), store)
    const head = workbenchDownloadResponse(new Request(url, { method: 'HEAD' }), store)

    expect(get.status).toBe(200)
    await expect(get.text()).resolves.toBe('docx-bytes')
    expect(get.headers.get('content-disposition')).toContain(encodeURIComponent('合同 文件.docx'))
    expect(head.status).toBe(200)
    expect(head.body).toBeNull()
  })

  it('下载带同版摘要时放行，错版摘要返回 409', async () => {
    const contract = path.join(root, 'digest.docx')
    writeFileSync(contract, 'docx-bytes-v1')
    const session = store.create(contract, 'digest')
    const digest = createHash('sha256').update('docx-bytes-v1').digest('hex')
    const url = (expected: string) => {
      const target = new URL(`http://dsh.test${WORKBENCH_DOWNLOAD_PATH}`)
      target.search = new URLSearchParams({ sessionId: session.id, kind: 'source', documentSha256: expected }).toString()
      return target
    }
    const same = workbenchDownloadResponse(new Request(url(digest)), store)
    expect(same.status).toBe(200)
    await expect(same.text()).resolves.toBe('docx-bytes-v1')
    expect(workbenchDownloadResponse(new Request(url('0'.repeat(64))), store).status).toBe(409)
    expect(workbenchDownloadResponse(new Request(url('0'.repeat(64)), { method: 'HEAD' }), store).status).toBe(409)
    // 磁盘换版后旧摘要不再放行，未带摘要的旧客户端仍按原行为下载。
    writeFileSync(contract, 'docx-bytes-v2')
    expect(workbenchDownloadResponse(new Request(url(digest)), store).status).toBe(409)
    const legacy = new URL(url(digest))
    legacy.searchParams.delete('documentSha256')
    expect(workbenchDownloadResponse(new Request(legacy), store).status).toBe(200)
  })
})

describe('record management and document availability', () => {
  const idleCoordinator = { isBusy: () => false } as unknown as ContractAgentCoordinator
  it('rejects a write addressed to another Host before changing the record', async () => {
    const a = store.create(path.join(root, 'a.docx'), 'a')
    await expect(handleWorkbenchRpc(config, store, 'remove',
      { sessionId: a.id, expectedUpdatedAt: a.updatedAt, expectedHostId: 'another-host' }, idleCoordinator))
      .resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/host-mismatch' } })
    expect(store.get(a.id)).toBeDefined()
    store.remove(a.id, a.updatedAt)
    await expect(handleWorkbenchRpc(config, store, 'restore',
      { sessionId: a.id, expectedHostId: 'another-host' }))
      .resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/host-mismatch' } })
    expect(store.get(a.id)).toBeUndefined()
    await expect(handleWorkbenchRpc(config, store, 'restore',
      { sessionId: a.id, expectedHostId: store.instanceId })).resolves.toMatchObject({ ok: true })
    expect(store.get(a.id)).toBeDefined()
  })
  it('rejects a DOCX import addressed to another Host before staging bytes', async () => {
    const response = await workbenchImportResponse(new Request('http://dsh.test/import', {
      method: 'POST', headers: { 'x-cc-expected-host': 'another-host' }, body: 'synthetic',
    }), config, store)
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ ok: false, error: { code: 'HOST_MISMATCH' } })
  })
  it('does not serve another Host’s record or original DOCX even when its ID exists here', async () => {
    const contract = path.join(root, 'other.docx')
    writeFileSync(contract, 'synthetic other Host bytes')
    const a = store.create(contract, 'same-id')
    const expectedHostId = new SessionStore(path.join(root, 'other-host')).instanceId
    for (const endpoint of ['detail', 'document']) {
      await expect(handleWorkbenchRpc(config, store, endpoint, { sessionId: a.id, expectedHostId }))
        .resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/host-mismatch' } })
    }
    const url = new URL(`http://dsh.test${WORKBENCH_DOWNLOAD_PATH}`)
    url.search = new URLSearchParams({ sessionId: a.id, kind: 'source', expectedHostId }).toString()
    expect(workbenchDownloadResponse(new Request(url), store).status).toBe(409)
    url.searchParams.set('expectedHostId', store.instanceId)
    await expect(workbenchDownloadResponse(new Request(url), store).text()).resolves.toBe('synthetic other Host bytes')
  })
  it('removes/restores the named record and broadcasts deletion snapshots', async () => {
    const a = store.create(path.join(root, 'a.docx'), 'a')
    const b = store.create(path.join(root, 'b.docx'), 'b')
    const response = workbenchEventsResponse(new Request(`http://dsh.test${WORKBENCH_EVENTS_PATH}`), store)
    const reader = response.body!.getReader()
    await reader.read()
    const removed = await handleWorkbenchRpc(config, store, 'remove', { sessionId: a.id, expectedUpdatedAt: a.updatedAt }, idleCoordinator)
    expect(removed).toMatchObject({ ok: true, value: { sessions: [{ id: b.id }], deletedSessions: [{ id: a.id }] } })
    const event = new TextDecoder().decode((await reader.read()).value)
    expect(event).toContain('event: snapshot')
    expect(event).toContain('deletedSessions')
    expect(store.get(b.id)).toBeDefined()
    await expect(handleWorkbenchRpc(config, store, 'detail', { sessionId: a.id })).resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/not-found' } })
    await expect(handleWorkbenchRpc(config, store, 'restore', { sessionId: a.id })).resolves.toMatchObject({ ok: true, value: { deletedSessions: [] } })
    await reader.cancel()
  })
  it('keeps every deleted record recoverable beyond 200 rows, across Host restart', async () => {
    const old = store.create(path.join(root, 'old.docx'), 'old')
    old.updatedAt = '2000-01-01T00:00:00.000Z'
    writeFileSync(store.sessionFile(old.id), JSON.stringify(old))
    for (let i = 0; i < 201; i++) {
      const row = store.create(path.join(root, `new-${i}.docx`), `new-${i}`)
      store.remove(row.id, row.updatedAt)
    }
    const removed = await handleWorkbenchRpc(config, store, 'remove', { sessionId: old.id, expectedUpdatedAt: old.updatedAt }, idleCoordinator)
    expect(removed.ok).toBe(true)
    if (!removed.ok) return
    const state = removed.value as { deletedSessions: { id: string }[]; deletedSessionIds: string[]; hostId: string }
    expect(state.deletedSessions).toHaveLength(202)
    expect(state.deletedSessions.some(row => row.id === old.id)).toBe(true)
    expect(state.deletedSessionIds).toContain(old.id)
    const restarted = new SessionStore(config.sessionsDir)
    expect(restarted.instanceId).not.toBe(state.hostId)
    expect(restarted.get(old.id)).toBeUndefined()
    await expect(handleWorkbenchRpc(config, restarted, 'restore', { sessionId: old.id })).resolves.toMatchObject({ ok: true })
    expect(restarted.get(old.id)?.updatedAt).toBe(old.updatedAt)
  })
  it('blocks admission-time deletion and stale/invalid record input', async () => {
    const a = store.create(path.join(root, 'a.docx'), 'a')
    const busy = { isBusy: () => true } as unknown as ContractAgentCoordinator
    await expect(handleWorkbenchRpc(config, store, 'remove', { sessionId: a.id, expectedUpdatedAt: a.updatedAt }, busy)).resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/agent-busy' } })
    await expect(handleWorkbenchRpc(config, store, 'remove', { sessionId: a.id, expectedUpdatedAt: 'stale' }, idleCoordinator)).resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/record-changed' } })
    await expect(handleWorkbenchRpc(config, store, 'remove', { sessionId: '../outside', expectedUpdatedAt: a.updatedAt }, idleCoordinator)).resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/bad-request' } })
    expect(store.get(a.id)).toBeDefined()
  })
  it('missing/corrupt DOCX keeps details available without Python traceback', async () => {
    const missing = store.create(path.join(root, 'missing.docx'), 'missing')
    await expect(handleWorkbenchRpc(config, store, 'detail', { sessionId: missing.id })).resolves.toMatchObject({ ok: true, value: { session: { id: missing.id } } })
    await expect(handleWorkbenchRpc(config, store, 'document', { sessionId: missing.id })).resolves.toMatchObject({ ok: false, error: { code: 'contract-copilot/document-missing' } })
    writeFileSync(missing.contractPath, 'not-a-zip')
    const corrupt = await handleWorkbenchRpc(config, store, 'document', { sessionId: missing.id })
    expect(corrupt).toMatchObject({ ok: false, error: { code: 'contract-copilot/document-unreadable' } })
    expect(JSON.stringify(corrupt)).not.toMatch(/Traceback|\/var\/folders|zipfile\.ZipFile/)
    writeCommentedDocx(missing.contractPath)
    await expect(handleWorkbenchRpc(config, store, 'document', { sessionId: missing.id })).resolves.toMatchObject({ ok: true, value: { label: '原合同' } })
  })
})
