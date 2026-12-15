/**
 * plugin session：审查流程的持久化状态机。
 *
 * session 文件落盘为 <sessionsDir>/<id>.json，每次 tool 调用尾部原子写；
 * 产物（review-plan.json / 输出 DOCX / 报告 DOCX）落 <sessionsDir>/<id>/ 目录。
 * 状态机与转换规则见设计稿 §5.2。
 */

import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { normalizeContractKey } from './paths.ts'
import type { ContractSession, SessionState } from './session-types.ts'

export class SessionRecordError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

export type {
  ApplyOutputs,
  ApplyStats,
  AutomationState,
  AutomationStatus,
  ContractSession,
  DecisionAnswers,
  DecisionOption,
  HistoryEntry,
  IntakeData,
  FindingDecision,
  FindingDisposition,
  PlanReview,
  PlanReviewHistoryEntry,
  ReviewerIdentity,
  SessionState,
} from './session-types.ts'

/** session 状态跃迁 + 落盘。所有 tool handler 通过它改状态。 */
export class SessionStore {
  readonly instanceId = randomUUID()
  private readonly sessions = new Map<string, ContractSession>()
  private readonly listeners = new Set<(session: ContractSession) => void>()
  private readonly listListeners = new Set<() => void>()
  private listRevision = 0
  private currentId: string | undefined

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }

  /** 订阅状态变更（transition/save/create）。返回 disposer。 */
  subscribe(listener: (session: ContractSession) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Queue mutations include removals, which have no live session to emit. */
  subscribeList(listener: () => void): () => void {
    this.listListeners.add(listener)
    return () => this.listListeners.delete(listener)
  }

  get revision(): number { return this.listRevision }

  private emitList(): void {
    this.listRevision += 1
    for (const listener of this.listListeners) {
      try { listener() } catch { /* One disconnected consumer cannot block others. */ }
    }
  }

  private emit(session: ContractSession): void {
    this.emitList()
    for (const listener of this.listeners) {
      try { listener(session) } catch (error) { /* listener 异常不冒泡；不阻塞他人 */ }
    }
  }

  /** 新建 session（state=created）并设为当前。 */
  create(contractPath: string, contractName: string, preflight?: ContractSession['preflight']): ContractSession {
    const now = new Date().toISOString()
    const id = this.composeId(contractName, now)
    const session: ContractSession = {
      version: 1,
      id,
      contractPath,
      contractKey: normalizeContractKey(contractName),
      contractName,
      ...(preflight === undefined ? {} : { preflight }),
      state: 'created',
      outputs: {},
      progressCounter: 0,
      lastInjectedCounter: 0,
      history: [],
      createdAt: now,
      updatedAt: now,
    }
    this.persist(session)
    this.sessions.set(id, session)
    this.currentId = id
    this.emit(session)
    return session
  }

  /** A retry can open the same supplemental round without changing its progress. */
  createReviewRound(session: ContractSession): ContractSession {
    const existing = this.get(session.id)
    if (existing) return existing
    try {
      this.persist(session, true)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const created = this.get(session.id)
        if (created) return created
      }
      throw error
    }
    this.sessions.set(session.id, session)
    this.emit(session)
    return session
  }

  importDirectory(): string {
    return path.join(this.dir, `source-${randomUUID()}`)
  }

  forAgent(dshSessionId: string): ContractSession | undefined {
    const session = this.current()
    if (session?.dshSessionId === dshSessionId) return session
    for (const candidate of this.sessions.values()) {
      if (candidate.dshSessionId === dshSessionId && this.get(candidate.id) === candidate) return candidate
    }
  }

  get(id: string): ContractSession | undefined {
    if (existsSync(this.deletedFile(id))) return undefined
    return this.sessions.get(id) ?? this.loadFromDisk(id)
  }

  readSnapshot(id: string): ContractSession | undefined {
    if (existsSync(this.deletedFile(id))) return undefined
    const session = this.readPersisted(id, false)
    return existsSync(this.deletedFile(id)) ? undefined : session
  }

  /** 当前活跃 session（pre-step 进度注入读取）。 */
  current(): ContractSession | undefined {
    return this.currentId === undefined ? undefined : this.get(this.currentId)
  }

  setCurrent(id: string): void {
    this.currentId = id
  }

  /** 状态跃迁 + 历史记录 + 原子落盘；progressCounter 递增。 */
  transition(id: string, tool: string, to: SessionState, mutate?: (session: ContractSession) => void): ContractSession {
    const session = this.get(id)
    if (session === undefined) throw new Error(`contract-copilot: session 不存在: ${id}`)
    const at = nextUpdateTime(session.updatedAt)
    const updated: ContractSession = {
      ...session, state: to, progressCounter: session.progressCounter + 1, updatedAt: at,
      history: [...session.history, { at, tool, from: session.state, to }],
    }
    mutate?.(updated)
    this.persist(updated)
    for (const key of Object.keys(session) as Array<keyof ContractSession>) {
      if (!(key in updated)) delete (session as Partial<ContractSession>)[key]
    }
    Object.assign(session, updated)
    this.emit(session)
    return session
  }

  /** 只改数据不动状态（如 lastInjectedCounter 回写）。 */
  save(session: ContractSession): void {
    this.assertLive(session.id)
    const at = nextUpdateTime(this.sessions.get(session.id)?.updatedAt)
    this.persist({ ...session, updatedAt: at })
    session.updatedAt = at
    this.sessions.set(session.id, session)
    this.emit(session)
  }

  /** 产物目录：<sessionsDir>/<id>/（plan、输出 DOCX、报告 DOCX 都在这里）。 */
  artifactsDir(id: string): string {
    this.assertLive(id)
    const dir = path.join(this.dir, id)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return dir
  }

  sessionFile(id: string): string {
    this.assertId(id)
    return path.join(this.dir, `${id}.json`)
  }

  private assertId(id: string): void {
    if (!/^[^\u0000-\u001F\u007F/\\]{1,200}$/u.test(id) || id === '.' || id === '..') {
      throw new SessionRecordError('contract-copilot/bad-request', '审查记录标识无效。')
    }
  }

  private deletedFile(id: string): string {
    this.assertId(id)
    return path.join(this.dir, '.deleted', `${id}.json`)
  }

  private assertLive(id: string): void {
    if (existsSync(this.deletedFile(id))) {
      throw new SessionRecordError('contract-copilot/record-deleted', '审查记录已删除，请先恢复记录。')
    }
  }

  /** Reversible metadata move; source DOCX and all artifacts stay untouched. */
  remove(id: string, expectedUpdatedAt: string): void {
    const session = this.get(id)
    if (session === undefined) throw new SessionRecordError('contract-copilot/not-found', '审查记录不存在。')
    if (session.updatedAt !== expectedUpdatedAt) {
      throw new SessionRecordError('contract-copilot/record-changed', '记录已更新，请刷新后再删除。')
    }
    if (session.state === 'applying' || session.automation?.status === 'running-analysis' || session.automation?.status === 'running-delivery') {
      throw new SessionRecordError('contract-copilot/agent-busy', '记录正在执行，请等待结束或停止 Agent 后再删除。')
    }
    const deleted = this.deletedFile(id)
    mkdirSync(path.dirname(deleted), { recursive: true })
    renameSync(this.sessionFile(id), deleted)
    this.sessions.delete(id)
    if (this.currentId === id) this.currentId = undefined
    this.emitList()
  }

  restore(id: string): ContractSession {
    const deleted = this.deletedFile(id)
    if (!existsSync(deleted)) throw new SessionRecordError('contract-copilot/not-found', '已删除记录不存在。')
    if (existsSync(this.sessionFile(id))) throw new SessionRecordError('contract-copilot/record-changed', '同标识记录已存在，无法覆盖恢复。')
    const session = JSON.parse(readFileSync(deleted, 'utf8')) as ContractSession
    if (session.id !== id || session.version !== 1) throw new SessionRecordError('contract-copilot/bad-request', '已删除记录内容无效。')
    renameSync(deleted, this.sessionFile(id))
    this.sessions.set(id, session)
    this.emit(session)
    return session
  }

  listDeleted(limit = 200): ReturnType<SessionStore['listRecent']> {
    const dir = path.join(this.dir, '.deleted')
    return existsSync(dir) ? this.listFrom(dir, limit) : []
  }

  /** 最近 N 个 session 摘要（inspect 无参时用）。 */
  listRecent(limit = 10): Array<Pick<ContractSession, 'id' | 'contractName' | 'state' | 'updatedAt'>> {
    return this.listFrom(this.dir, limit)
  }

  private listFrom(dir: string, limit: number): ReturnType<SessionStore['listRecent']> {
    const entries: Array<Pick<ContractSession, 'id' | 'contractName' | 'state' | 'updatedAt'>> = []
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      try {
        const raw = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as ContractSession
        if (raw?.id && raw?.contractName && raw?.state) {
          entries.push({ id: raw.id, contractName: raw.contractName, state: raw.state, updatedAt: raw.updatedAt })
        }
      } catch {
        // 损坏文件在 inspect 单查时处理（§6.4）；列表扫描跳过即可
      }
    }
    return entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit)
  }

  /** 按合同 key 找最近 session（resume 按合同名索引的回退路径）。 */
  latestByContractKey(contractKey: string): ContractSession | undefined {
    const trimmed = contractKey.trim()
    if (trimmed === '') return undefined
    const hit = this.listRecent(200).find((entry) => entry.id.startsWith(`${trimmed}-`))
    return hit === undefined ? undefined : this.get(hit.id)
  }

  private composeId(contractName: string, now: string): string {
    const stamp = now.replace(/[-:TZ.]/g, '').slice(0, 14)
    const key = normalizeContractKey(contractName).slice(0, 40) || 'contract'
    const id = `${key}-${stamp}`
    let candidate = id
    let suffix = 2
    while (this.sessions.has(candidate) || existsSync(this.sessionFile(candidate)) || existsSync(this.deletedFile(candidate))) {
      candidate = `${id}-${String(suffix++)}`
    }
    return candidate
  }

  private readPersisted(id: string, quarantineCorrupt: boolean): ContractSession | undefined {
    const file = this.sessionFile(id)
    if (!existsSync(file)) return undefined
    let session: ContractSession
    try {
      session = JSON.parse(readFileSync(file, 'utf8')) as ContractSession
    } catch (error) {
      if (!quarantineCorrupt) {
        throw new Error(`contract-copilot: session 文件损坏（${id}），请检查原记录。`, { cause: error })
      }
      const corrupt = `${file}.corrupt-${Date.now()}`
      renameSync(file, corrupt)
      throw new Error(
        `contract-copilot: session 文件损坏（${id}），已移至 ${path.basename(corrupt)} 留证；请重新 intake`,
        { cause: error },
      )
    }
    if (!session || typeof session !== 'object' || session.version !== 1) {
      throw new Error(`contract-copilot: session 版本不支持（${id}, version=${String(session?.version)}）`)
    }
    if (session.id !== id) {
      throw new Error(`contract-copilot: session 身份不匹配（${id}）`)
    }
    return session
  }

  private loadFromDisk(id: string): ContractSession | undefined {
    const session = this.readPersisted(id, true)
    if (!session) return undefined
    if (session.preflight) {
      const interruptedDraft = session.draft?.status === 'rendering'
      const interruptedDelivery = session.state === 'applying' || session.state === 'applied'
      const interruptedAgent = session.automation?.status === 'running-analysis' || session.automation?.status === 'running-delivery'
      if (interruptedDraft && session.draft) {
        session.draft = { ...session.draft, status: 'failed', message: '待审批稿生成已中断，可重试。' }
      }
      if (interruptedDelivery) {
        session.state = 'plan_ready'
        session.outputs = {}
      }
      if (interruptedAgent && session.automation) {
        session.automation = session.state === 'delivered' ? { ...session.automation, status: 'delivered' }
          : { ...session.automation, status: 'failed', error: '上次审查因宿主退出而中断，可从此处重试。' }
      }
      if (interruptedDraft || interruptedDelivery || interruptedAgent) {
        session.updatedAt = nextUpdateTime(session.updatedAt)
        this.persist(session)
      }
    }
    this.sessions.set(id, session)
    return session
  }

  /** 原子写：临时文件 + rename，避免半写状态被下一次加载读到。 */
  private persist(session: ContractSession, createOnly = false): void {
    this.assertLive(session.id)
    const file = this.sessionFile(session.id)
    const tmp = `${file}.${randomUUID()}.tmp`
    try {
      writeFileSync(tmp, `${JSON.stringify(session, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      if (createOnly) linkSync(tmp, file)
      else renameSync(tmp, file)
    } finally {
      try { unlinkSync(tmp) } catch { /* Preserve the write error or published record. */ }
    }
  }
}

function nextUpdateTime(previous?: string): string {
  const previousMs = Date.parse(previous ?? '')
  return new Date(Math.max(Date.now(), Number.isFinite(previousMs) ? previousMs + 1 : 0)).toISOString()
}
