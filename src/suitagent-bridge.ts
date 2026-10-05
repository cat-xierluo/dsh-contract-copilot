/**
 * SuitAgent 跨插件消费服务面（任务卡 CC-DSH-003，最小闭环 G1+G5）。
 *
 * 背景：本插件此前全 src 零 `provide`，跨插件没有宿主内直接通道（接口核验 §2.1 / §5.2）。
 * 本文件把工作台 RPC 的**只读 + 提交流程**端点包装成一个具名服务，让 SuitAgent 用
 * `ctx.get('contractCopilotBridge')` 确定性调用，不再必须经 LLM 工具面（G1 的确定性提交入口）。
 *
 * 三条硬边界（不随服务面扩张）：
 * 1. **批准门不进桥面**：`approve` 只属工作台 RPC（decidedBy=workbench-user）。依赖注入的端点
 *    类型是 `Extract<WorkbenchRpcEndpoint, ...>` 子集，编译期就无从请求 approve，
 *    `run-analysis`/`run-delivery`/`cancel`/`document`/`recheck` 同理不在其中。
 * 2. **不直读私有存储**：全部数据都经 `handleWorkbenchRpc` 取得——不 import SessionStore、
 *    不 stat 产物、不读 `<sessionsDir>/<id>.json`（共享存储域不是公开面）。
 * 3. **不发明新业务**：桥面只是既有端点的类型化投影与 `start`+`answers` 的顺序组合，
 *    没有新状态机、没有新校验、没有 Python 调用。
 *
 * 载荷与错误码沿工作台先例：一律 `{ok:true,value}` / `{ok:false,error}` 信封，`error.code`
 * 仍是 `contract-copilot/*`，消费方无需为桥面另立一套错误词表。
 * 方法清单、入出参与边界见 docs/suitagent-bridge.md。
 */

import path from 'node:path'
import type { ConnectionRpcFailure, ConnectionRpcResult } from '@deepseek-ai/dsh-client-connection'
import type { ApplyOutputs, DecisionAnswers, PlanReview, SessionState } from './session-types.ts'
import type {
  SessionDetail,
  StartReviewResult,
  WorkbenchRpcEndpoint,
  WorkbenchState,
} from './workbench-protocol.ts'

/** 消费方取用名：`ctx.get('contractCopilotBridge')`。 */
export const SUITAGENT_BRIDGE_SERVICE = 'contractCopilotBridge'

/**
 * 桥面唯一允许的端点子集（工作台 10 端点中的 4 个）。
 *
 * 缺席端点与理由（编译期生效，不靠调用方自觉）：
 * - `approve` / `run-delivery`：批准门与交付落地仅工作台（CC-DSH-003 非目标红线）。
 * - `run-analysis` / `cancel`：驱动专用 Agent 生命周期，完成通知走工作台事件流；
 *   桥面只交付确定性提交与只读面，分析侧仍走 `contract_copilot_analyze` 工具面。
 * - `document`：DOCX→HTML 渲染是工作台数据面（内嵌浏览器消费）。
 * - `recheck`：把已交付审查改指向新版合同，属工作台交付回路。
 */
export type SuitagentBridgeEndpoint = Extract<WorkbenchRpcEndpoint, 'state' | 'detail' | 'start' | 'answers'>

/** 纯依赖注入：桥面只要求一个「按端点派发工作台 RPC」的函数（测试可替身，无需宿主）。 */
export interface SuitagentBridgeDeps {
  readonly handleRpc: (endpoint: SuitagentBridgeEndpoint, payload: unknown) => Promise<ConnectionRpcResult<unknown>>
}

/** 合成材料提交入参。 */
export interface SubmitIntakeInput {
  /** 合同 DOCX 绝对路径（仅支持 DOCX；`start` 端点负责存在性与后缀校验）。 */
  readonly contractPath: string
  /**
   * 可选前置信息答案，落 `session.pendingAnswers`。
   * 注意：pendingAnswers 由后续 `contract_copilot_intake`（Agent 工具面）消费，
   * 本桥面不把 session 推进到 `intake_done`——见 docs/suitagent-bridge.md「不做的事」。
   */
  readonly answers?: DecisionAnswers
}

/** 合成材料提交结果（`start` 结果 + 是否已暂存答案）。 */
export interface SubmitIntakeResult extends StartReviewResult {
  readonly answersStaged: boolean
}

/** `getPlan` 只读投影。`planPath` 不在投影内（detail 视图不含该字段，桥面不直读存储）。 */
export interface PlanSnapshot {
  readonly sessionId: string
  readonly state: SessionState
  readonly findingsCount: number
  readonly sourcePlanHash?: string
  readonly approvedPlanHash?: string
  readonly reviewStatus?: PlanReview['status']
}

/** `getFindings` 只读投影。 */
export interface FindingsView {
  readonly sessionId: string
  readonly state: SessionState
  readonly findings: Array<Record<string, unknown>>
}

/** `getOutputs` 只读投影（产物路径与 apply 统计，不含字节）。 */
export interface OutputsView {
  readonly sessionId: string
  readonly state: SessionState
  readonly outputs: ApplyOutputs
}

/** 与工作台下载 `kind` 对齐的三个取值。 */
export type DownloadKind = 'source' | 'reviewed' | 'report'

/**
 * `downloadInfo` 只读投影：只有**元信息**，没有字节。
 *
 * 字节级完整性（sha256/size）由消费方自算（013a §5.4 口径），字节传输仍属工作台鉴权
 * fetch 路由，不是插件间通道；`available=false` 表示该 kind 尚未产出。
 */
export interface DownloadInfo {
  readonly sessionId: string
  readonly kind: DownloadKind
  readonly available: boolean
  readonly path?: string
  readonly fileName?: string
}

/** 面向其他插件的具名服务面（CC-DSH-003 G1+G5）。 */
export interface SuitagentBridge {
  listSessions(): Promise<ConnectionRpcResult<WorkbenchState>>
  getSession(sessionId: string): Promise<ConnectionRpcResult<SessionDetail>>
  submitIntake(input: SubmitIntakeInput): Promise<ConnectionRpcResult<SubmitIntakeResult>>
  getPlan(sessionId: string): Promise<ConnectionRpcResult<PlanSnapshot>>
  getFindings(sessionId: string): Promise<ConnectionRpcResult<FindingsView>>
  getOutputs(sessionId: string): Promise<ConnectionRpcResult<OutputsView>>
  downloadInfo(sessionId: string, kind: DownloadKind): Promise<ConnectionRpcResult<DownloadInfo>>
}

/** 构造桥面。`deps.handleRpc` 的端点参数类型即为红线闸门，调用方无法传入 approve。 */
export function createSuitagentBridge(deps: SuitagentBridgeDeps): SuitagentBridge {
  const rpc = async <T>(endpoint: SuitagentBridgeEndpoint, payload: unknown): Promise<ConnectionRpcResult<T>> => {
    const result = await deps.handleRpc(endpoint, payload)
    if (!result.ok) return result
    return ok<T>(result.value as T)
  }

  return {
    async listSessions(): Promise<ConnectionRpcResult<WorkbenchState>> {
      return rpc<WorkbenchState>('state', {})
    },

    async getSession(sessionId: string): Promise<ConnectionRpcResult<SessionDetail>> {
      return rpc<SessionDetail>('detail', { sessionId })
    },

    async submitIntake(input: SubmitIntakeInput): Promise<ConnectionRpcResult<SubmitIntakeResult>> {
      const started = await rpc<StartReviewResult>('start', { contractPath: input.contractPath })
      if (!started.ok) return started
      const answers = input.answers
      if (answers === undefined || Object.keys(answers).length === 0) {
        return ok<SubmitIntakeResult>({ ...started.value, answersStaged: false })
      }
      // 第二步只在有答案时发生；此时 session 已创建，失败以错误信封透传（不回滚 created 态）。
      const staged = await rpc<{ ok: true }>('answers', {
        sessionId: started.value.sessionId,
        fields: answers,
      })
      if (!staged.ok) return staged
      return ok<SubmitIntakeResult>({ ...started.value, answersStaged: true })
    },

    async getPlan(sessionId: string): Promise<ConnectionRpcResult<PlanSnapshot>> {
      const detail = await rpc<SessionDetail>('detail', { sessionId })
      if (!detail.ok) return detail
      const review = detail.value.session.planReview
      return ok<PlanSnapshot>({
        sessionId: detail.value.session.id,
        state: detail.value.session.state,
        findingsCount: detail.value.findings.length,
        ...(review === undefined
          ? {}
          : {
            sourcePlanHash: review.sourcePlanHash,
            reviewStatus: review.status,
            ...(review.approvedPlanHash === undefined ? {} : { approvedPlanHash: review.approvedPlanHash }),
          }),
      })
    },

    async getFindings(sessionId: string): Promise<ConnectionRpcResult<FindingsView>> {
      const detail = await rpc<SessionDetail>('detail', { sessionId })
      if (!detail.ok) return detail
      return ok<FindingsView>({
        sessionId: detail.value.session.id,
        state: detail.value.session.state,
        findings: detail.value.findings,
      })
    },

    async getOutputs(sessionId: string): Promise<ConnectionRpcResult<OutputsView>> {
      const detail = await rpc<SessionDetail>('detail', { sessionId })
      if (!detail.ok) return detail
      return ok<OutputsView>({
        sessionId: detail.value.session.id,
        state: detail.value.session.state,
        outputs: detail.value.session.outputs,
      })
    },

    async downloadInfo(sessionId: string, kind: DownloadKind): Promise<ConnectionRpcResult<DownloadInfo>> {
      if (kind !== 'source' && kind !== 'reviewed' && kind !== 'report') {
        return badRequest('kind 必须是 source、reviewed 或 report。')
      }
      const detail = await rpc<SessionDetail>('detail', { sessionId })
      if (!detail.ok) return detail
      const session = detail.value.session
      const file = kind === 'source'
        ? session.contractPath
        : kind === 'reviewed'
          ? session.outputs.reviewedDocx
          : session.outputs.reportDocx
      return ok<DownloadInfo>({
        sessionId: session.id,
        kind,
        available: file !== undefined,
        ...(file === undefined ? {} : { path: file, fileName: path.basename(file) }),
      })
    },
  }
}

function ok<T>(value: T): ConnectionRpcResult<T> {
  return { ok: true, value }
}

function badRequest(message: string): ConnectionRpcResult<never> {
  return { ok: false, error: failure('contract-copilot/bad-request', message) }
}

function failure(code: string, message: string): ConnectionRpcFailure {
  return { code, message, details: {} }
}
