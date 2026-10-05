# SuitAgent 跨插件消费服务面（contractCopilotBridge）

- 任务卡：[CC-DSH-003（G1+G5）](../status/TASKS.md#cc-dsh-003--suitagent-跨插件消费接口缺口g1-g7-转登)。本文件是该卡的服务面契约（入参/出参/错误码/边界），与 [CHANGELOG](../CHANGELOG.md) 的交付记录配套。
- 来源缺口：SuitAgent 013a 接口核验 §2.1（全 src 零 `provide`）、§5.2（G1 无确定性提交入口、需提供方 `ctx.provide` 一个具名服务）。
- 实现：[src/suitagent-bridge.ts](../src/suitagent-bridge.ts)（纯依赖注入包装 [src/host-api.ts](../src/host-api.ts) 的 `handleWorkbenchRpc`），接线在 [src/index.ts](../src/index.ts) 的 `apply` 内。
- 水位：**静态实现 + 单测（本仓）**。真实桌面装载、真实跨插件 `ctx.get` 往返、合成材料交接回案仍 `NOT_VERIFIED`（装载水位见 CC-DSH-002）。

## 0. 取用方式

```ts
import type { SuitagentBridge } from '@cat-xierluo/dsh-contract-copilot'

const bridge = ctx.get('contractCopilotBridge') as SuitagentBridge | undefined
if (bridge === undefined) {
  // 本插件未装载：降级走 Agent 工具面（contract_copilot_intake / contract_copilot_analyze）
}
const sessions = await bridge.listSessions()
if (sessions.ok) { /* sessions.value.sessions */ } else { /* sessions.error.code */ }
```

- 服务名常量 `SUITAGENT_BRIDGE_SERVICE = 'contractCopilotBridge'`，由 `apply` 内 `ctx.provide(...)` 注册，随插件 fiber 卸载而注销。
- 类型出口：`export type { SuitagentBridge }`（src/index.ts）。消费方**只** import 该类型，不 import 任何内部模块（`SessionStore` 等不构成公开面）。
- 所有方法返回同一个信封：`{ ok: true, value }` / `{ ok: false, error: { code, message, details } }`（沿工作台 RPC 先例的 `ConnectionRpcResult`）。

## 1. 方法清单与端点映射

| 桥面方法 | 入参 | 出参 `value` | 底层端点 |
|---|---|---|---|
| `listSessions()` | — | `WorkbenchState`（`{ sessions: SessionBrief[] }`，最近 30 条） | `state` |
| `getSession(sessionId)` | `sessionId: string` | `SessionDetail`（`{ session, findings }` 全量只读视图） | `detail` |
| `submitIntake({ contractPath, answers? })` | 见 §2 | `SubmitIntakeResult`（`sessionId`/`contractName`/`missing`/`nextStep` + `answersStaged`） | `start`，有答案时再 `answers` |
| `getPlan(sessionId)` | `sessionId: string` | `PlanSnapshot`（`sessionId`/`state`/`findingsCount` + `sourcePlanHash`?/`approvedPlanHash`?/`reviewStatus`?） | `detail`（只读投影） |
| `getFindings(sessionId)` | `sessionId: string` | `FindingsView`（`sessionId`/`state`/`findings[]`） | `detail`（只读投影） |
| `getOutputs(sessionId)` | `sessionId: string` | `OutputsView`（`sessionId`/`state`/`outputs`） | `detail`（只读投影） |
| `downloadInfo(sessionId, kind)` | `kind: 'source'\|'reviewed'\|'report'` | `DownloadInfo`（`available` + `path?` + `fileName?`，**无字节**） | `detail`（只读投影） |

端点集合是编译期约束：依赖注入的 `handleRpc` 形参类型为 `SuitagentBridgeEndpoint = Extract<WorkbenchRpcEndpoint, 'state'|'detail'|'start'|'answers'>`，桥面代码无法请求其它端点（见 §4）。

## 2. `submitIntake` 语义（G1 确定性提交入口）

1. `start`：校验 `contractPath`（仅 DOCX、必须存在）→ 新建 `state=created` 的 session → 返回 `sessionId`、`missing`（阻塞项清单）、`nextStep`。
2. `answers`（仅当 `answers` 非空对象）：把答案写入 `session.pendingAnswers`，返回 `answersStaged: true`。

- **不推进状态**：pendingAnswers 由后续 `contract_copilot_intake`（工具面）消费，session 仍为 `created`，桥面不把状态改到 `intake_done`。
- **无答案即一步**：`answers` 省略或 `{}` 时只发 `start`，`answersStaged=false`。
- **非原子**：`start` 成功、`answers` 失败时错误信封透传，已创建的 session 不回滚（`created` 态可重放提交）。
- 与工作台回路等价：工作台也是 `start` → 表单 `answers` → `run-analysis`（专用 Agent 调 intake 消费答案）。桥面只是把前两步做成程序化调用。

## 3. 错误码（沿用 `contract-copilot/*`，不另立词表）

| code | 触发 | 桥面是否新增 |
|---|---|---|
| `contract-copilot/bad-request` | 非 DOCX/文件不存在/`sessionId` 格式非法/`answers` 字段非法；`downloadInfo` 的 `kind` 非法（本地拒绝，不发 RPC） | 仅 `kind` 校验在桥面本地，码与文案同工作台 |
| `contract-copilot/not-found` | session 不存在 | 否（透传） |
| `contract-copilot/intake-incomplete` | 前置阻塞项未齐（经 `run-analysis` 校验） | 桥面不触发（不暴露该端点） |
| `contract-copilot/automation-unavailable` / Agent 协调器错误码 | 专用 Agent 控制器相关 | 桥面不触发 |
| `contract-copilot/internal` | 未分类异常 | 否（透传） |

## 4. 边界（明确不做的事）

- **批准门不进桥面**（CC-DSH-003 非目标红线）：`approve` 端点不在 `SuitagentBridgeEndpoint` 内，`FindingDecision.decidedBy` 仍只有 `workbench-user`。`run-delivery` 同理不进——交付落地仍由律师在原工作台 approve 后触发。
- **不暴露 Agent 驱动端点**：`run-analysis`/`cancel` 不进桥面；分析侧仍走 `contract_copilot_analyze` 工具面，完成通知走工作台事件流（G2/G3 仍是登记缺口）。
- **`document` 不进桥面**：DOCX→HTML 渲染属工作台数据面（内嵌浏览器消费）。
- **`recheck` 不进桥面**：改指向新版合同属工作台交付回路。
- **不直读私有存储**：全部数据经 `handleWorkbenchRpc`；不 import `SessionStore`、不 stat 产物、不读 `<sessionsDir>/<id>.json`（共享存储域不是公开面）。
- **`planPath` 不在投影内**：`detail` 视图不含该字段，桥面不补读。消费方若需计划文件路径，用 `sourcePlanHash` 绑定（G6 语义边界：plan 双 sha256 门不绑合同字节）。
- **不传输字节**：`downloadInfo` 只给元信息；字节级完整性（sha256/size）由消费方自算，字节传输仍属工作台鉴权 fetch 路由。
- **无事件面**：桥面是请求-响应，无订阅（G3 未闭合）。
- **无 bizlink owner**：不登记具名接收（G4 未闭合）。
- **无新业务**：没有新状态机、没有新校验、没有 Python 调用；`start`+`answers` 的组合顺序与工作台一致。

## 5. 与 SuitAgent 013b 的交接用法（对应 013a §5）

- 接收：`submitIntake` 拿 `sessionId`（确定性、无 LLM），再用工具面 `contract_copilot_intake`（带 `sessionId` 消费 pendingAnswers）→ `contract_copilot_analyze` 产 plan。
- 回执登记：`getPlan` 取 `sourcePlanHash` + `findingsCount`（SuitAgent 侧仍自算合同字节 `sha256` 入 `inputHash`，补偿 G6）。
- 终产物：律师在原工作台 approve 后，用 `getOutputs` 读 `reviewedDocx`/`reportDocx`/`stats` 路径与 `getPlan.approvedPlanHash`；`downloadInfo` 取文件名/可用性。**桥面不能、也不应被用来完成批准。**
- 幂等/隔离：桥面无自身会话态，session id 由本插件 composeId 生成；消费方需按 `sessionId` 登记来源引用。
