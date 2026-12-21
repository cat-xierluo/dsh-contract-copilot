# DECISIONS — 决策日志

本文件记录真实发生过的取舍与影响。**不虚构备选方案**，不复述历史流水。

每条决策编号连续（Q1 起），含 **结论 / 理由 / 影响 / 何时重新评估** 四要素。

---

## Q1 – Q16：v0.1 设计稿决策（2026-08-18 brainstorming）

详见 `docs/2026-08-18-dsh-plugin-design.md` §8（原设计稿决策日志），从 commit `0910e65` 起步。主题：目标用户、核心交互能力、改造路径、命名、仓库、scope、GitHub 用户名、Section 2 演化（v1→v4）等。

## Q17 – Q25：v0.2 审计修订决策（commit `ac00110`，2026-08-18）

| # | 决策点 | 结论 | 理由 |
|---|---|---|---|
| Q17 | 状态写盘机制 | **tool handler 内写** | `agent/post-step` 事件在 DSH 中不存在；tool 执行点是天然状态变更点 |
| Q18 | CLI 调用原语 | **异步 spawn + AbortSignal** | spawnSync 会冻结 harness（HMR/UI/listener）；只有异步才能支持中断 |
| Q19 | 能力 B 进度粒度 | **tool 调用粒度** | Python 执行期间零输出（实测 apply_review_plan.py 全部 print 在 main 尾部） |
| Q20 | 非交互参数策略 | **plugin 全量显式传参** | `review_intensity` 缺失静默默认"强势"（review_runtime.py:52）——口径必须来自用户 |
| Q21 | integrity 失败处理 | **plugin 不自建回滚** | Python 已在 save 之前检查并 `SystemExit(1)`，无产物可回滚（apply_review_plan.py:361-364） |
| Q22 | §9.5 复核环节 | **resume+analyze 组合覆盖** | 对方改稿再 = resume + analyze 指向新 DOCX |
| Q23 | 起草流程 | **v1 排除** | 先把审查回路做穿；起草无 Python CLI 可包 |
| Q24 | 归档位置 | **沿用 skill 默认** | 不改变用户"去 skill archive/ 看留痕"的既有习惯 |
| Q25 | ask 交互实现 | **工作台确认表单为主路径**（2026-08-19 由 Q31/Q33 取代原"tool 内 userQuestions"首选） | 表单在插件 UI 内完成交互（用户原始诉求）；agent 无参重调 intake 消费 pendingAnswers |

## Q26 – Q28：e2e 全链路实测后的真实缺口（commit `f92aaf8`，2026-08-19）

| # | 决策点 | 结论 | 理由 |
|---|---|---|---|
| Q26 | plan 的 summary 段 | **analyze 必填 summary** | 报告渲染器从 plan.summary 取概况/结论/建议；缺一渲染"待补充"，16 处 > 阈值 10 → integrity 整体拒绝 |
| Q27 | 被拒后的 re-analyze | **扩展到 rejected/partial/failed** | integrity 拒绝后的修复回路就是"改 summary/findings 再 analyze" |
| Q28 | 实质性改写的修订收束 | **沿用收束 + schema 文档化 force_edit** | action_executor.resolve_delivery_action 对 substantive rewrite 默认降级批注；schema description 告知 agent 显式授权 |

## Q29：tool 返回值适配 DSH lossless JSON（2026-08-19）

| 字段 | 内容 |
|---|---|
| **结论** | 每个 tool 在 `return` 前包一层 `compactUndefinedDeep` 深度剥离 undefined 字段 |
| **理由** | DSH 的 `walkJsonValue`（`packages/core/session/src/json.ts`）拒绝任何属性值为 `undefined` 的属性（包括嵌套对象里的 undefined）——typeof undefined !== 'object' 即 reject，且递归生效 |
| **影响** | 7 个 tool 返回值都得过 compact；**未使用** `tools/post-execute` listener（failed path 下 `next()` 不暴露 value，snapshotJsonValue 已在 ToolOutputError 之前抛出） |
| **何时重新评估** | DSH 升级版本对 lossless 校验规则调整时 |

## Q30：v2 交付形态——本地 localhost 工作台（2026-08-19，**已撤回**）

| 字段 | 内容 |
|---|---|
| **结论** | **撤回**——见 Q31 |
| **理由（撤回前）** | 插件自带 node:http 服务器（默认 127.0.0.1:8790），通过 SSE 推送 SessionStore 变更，浏览器跳独立地址 |
| **影响（撤回前）** | 已写：src/workbench/server.ts + src/workbench/page.ts（含 vanilla JS 内联 HTML 页面）；src/docx-view.ts（OOXML→HTML 渲染器） |
| **问题** | **方向错误**——用户原话："**我要的不是说你启动一个 local host** 而是这个工作台是在 dsh **以插件这个形式**，比如说侧边栏或者什么其他的方式去进行展示的"；类比"成熟的法律 AI 产品" |
| **撤回时机** | 2026-08-19 用户明确反馈后 |

## Q31：v2 交付形态——DSH 原生 client-modules + ui-slots（2026-08-19，**由 Q35 更新接入细节**）

| 字段 | 内容 |
|---|---|
| **结论** | 插件作为 out-of-tree 包，加 `package.json#dsh.client` 声明 + `exports["./client"]`，被 `packages/client/modules` 的 `ClientModuleRegistry` 扫描；client 入口用 `ctx.slots.inject(slot-name, () => ctx.slots.register({...}, Component))` 把 React 组件注册到 DSH web UI 的现有 slot |
| **理由** | 用户明确要求工作台"在 dsh 内"；DSH 已官方支持此路径（`packages/extensions/cordis-client-runner` 专门服务动态插件）；解析链 `createRequire(ctx.baseUrl).resolve(spec)` 不分 in-tree / out-of-tree |
| **影响** | ① 拆掉 `src/workbench/server.ts` + `page.ts`；② `src/docx-view.ts` 保留作 React 组件 props 输入；③ `SessionStore.subscribe()` 保留供 RPC 推送；④ 新增 `src/client/index.ts`（React + slots 注册）；⑤ package.json 加 `dsh.client` 与 exports；⑥ 独立构建配置（tsdown browser bundle，参照 `packages/client/ui-theme`） |
| **已验证（research only，未实现）** | (a) `ClientModuleRegistry` 扫描 loader 全 entries，写入 `window.__DSH_BOOT__`；(b) `/plugins/<id>/client.js` 由 `clientPath` 表里的磁盘路径 serve，不分 in-tree / out-of-tree；(c) `ui-slots` 实操样本（`packages/client/ui-theme` 注册到 `settings.general.item`） |
| **未验证风险** | ① slot 名要按 `packages/client/ui-*` 实际声明逐个核实；② out-of-tree pnpm link 时 HMR watch 范围；③ `dsh.client` bundle 用 tsdown 隔离 server bundle 的 lib/ 目录 |
| **何时重新评估** | DSH 主 web app 引入新的 slot 类型；profile 携带 client 包后启动失败 |
| **实施状态（2026-08-19）** | ✅ **已落地并浏览器实测通过**。实施中发现并修复两处契约细节：(a) banner 必须构造 `var module = { exports: {} }; var exports = module.exports;`（否则浏览器端 `exports is not defined`）；(b) `"type":"module"` 包内 cjs 产物默认 `.cjs` 后缀，需 `outExtensions` 强制 `.js`。挂载点最终选 `conversation.session.header.utilities`（会话头部按钮 + 全屏对话框）。旁证：用户 web profile 已有 5 个社区 out-of-tree 插件（dsh-better-sidebar 等）以同机制正常运行 |

## Q32：错路径归档（commit pending，2026-08-19）

| 字段 | 内容 |
|---|---|
| **结论** | `git rm` 删除 `src/workbench/server.ts` + `src/workbench/page.ts`；`src/docx-view.ts` 暂留待 v2 复用 |
| **理由** | 错路径代码无价值，但功能（OOXML 渲染）正确 |
| **影响** | 下一轮 v2 实施时按 Q31 拆解为 React 组件 |

## Q33：intake 复用 blocked session（2026-08-19）

| 字段 | 内容 |
|---|---|
| **结论** | intake 对同合同最近一个 `state=created` 且带非空 `pendingAnswers` 的 session **复用而非新建**（前提 contractPath 相同） |
| **理由** | 表单答案存在 session A、agent 重调 intake 若新建 session B 则答案丢失——工作台表单回路断在两半。复用后"blocked → 表单 → 无参重调"闭合成环 |
| **验证** | e2e 实测：blocked session `…0259953` → 表单答案写入 → 无参重调 intake → **同一 sessionId** 返回 ok（客户名来自表单而非 memory）→ analyze(force_edit) → apply 4/0/0/0 → finalize 全通 |

## Q34：实现期验证点 V2/V3/V4 结论（2026-08-19）

| # | 结论 | 证据 |
|---|---|---|
| V2 | **关闭（被表单方案取代）** | Q25 原首选"tool 内调 ctx.userQuestions"未实施；工作台确认表单（Q31）成为 intake 交互的主路径且 e2e 验证通过。Q25 的回退路径升级为正式路径 |
| V3 | **✅ 已接线** | `Agent.id` 即 `SessionId`（`packages/core/agent/src/runtime-types.ts:66`"The single identity shared with session"）；intake 通过 `exec.agent.id` 写入 `session.dshSessionId` |
| V4 | **❌ 不支持（记录为已知限制）** | 实测：out-of-tree 插件重建 lib/client.js（内容变化）后 `__DSH_BOOT__` rev 不变——client-modules 的 `rebuilt()` 只被 harness 仓库 `dev:web` watcher 触发，不 watch link: 插件。**out-of-tree 插件更新需重启 dsh web**（已记入 DSH-PLUGIN-REFERENCE.md §4） |

## Q35：DSH 0.1.2 工作台迁移边界（2026-09-04）

| 字段 | 内容 |
|---|---|
| **结论** | 保留 Python CLI、7 个 tool 与 `SessionStore`；把 Web 外壳迁移到 `sidebar.footer.action`、Connection 认证 RPC、认证事件流与精确下载路由。工作台增加四阶段进度和最近状态跃迁。 |
| **理由** | 旧插件在 DSH 0.1.2 仍可启动，但依赖已删除的 `dsh-client-runtime`、轮询非公开 sidebar DOM，且 `/contract-copilot/*` 在无浏览器会话 token 时仍返回数据。核心在新版依赖下构建和 69 项测试均通过，无需整体重写。 |
| **影响** | Client 组件通过独立 API 适配器访问 Host；headless 保留原有 agent tool 行为；旧的 `workbench.port/autoOpen/host` 配置退出。 |
| **何时重新评估** | 需要工作台直接创建后台 Agent、逐 finding 实时进度或跨插件消费 ContractSession 时，评估 Service Definition + Typert Remote。 |

## Q36：案件状态与 DSH 运行状态分层（2026-09-04）

| 字段 | 内容 |
|---|---|
| **结论** | ContractSession 继续作为合同计划、律师决定和交付物的权威来源；专属 DSH session 记录 Agent 消息、步骤和 tool 轨迹，两者通过 `dshSessionId` 关联。 |
| **理由** | DSH 运行过程可观察，但 live Agent 与进程同寿命；案件可能跨小时、刷新或重启，不能依赖内存 handle 恢复法律决定。 |
| **影响** | 工作台读取业务 session 投影案件状态，Agent 运行状态只补充当前执行信息；所有影响交付的决定必须先持久化。 |
| **何时重新评估** | ContractSession 成为其他插件的公共能力，或 DSH 提供适合业务记录的可扩展案件投影时。 |

## Q37：分析后设置不可绕过的律师决策门（2026-09-04）

| 字段 | 内容 |
|---|---|
| **结论** | 每次 analyze 都使计划进入 `awaiting-decisions`；所有 finding 获得显式决定并批准后才允许 apply。批准与计划 hash 绑定，文件变化自动失效。 |
| **理由** | 只在提示词里要求 Agent 停止不能构成产品约束；律师确认必须同时约束工作台、Agent 和直接 tool 调用。 |
| **影响** | `apply` 新增 fail-closed 门禁；重新 analyze、改变计划或外部改写文件后必须重新批准。 |
| **何时重新评估** | 用户明确要求某类低风险合同采用预授权自动审查，并能定义可审计的授权规则时。 |

## Q38：专属 Agent 使用 AgentRegistry，不使用 workflowEngine（2026-09-04）

| 字段 | 内容 |
|---|---|
| **结论** | 工作台通过 `ctx.agents.create/resume` 创建或恢复一个案件专属 Agent，用 `followup/cancel/whenIdle` 驱动阶段；workflowEngine 不承担案件主流程。 |
| **理由** | Agent session 可持久化并恢复；当前 workflow run 是 holder-owned foreground collection，缺少后台 start/poll、journaling 和 restart resume。 |
| **影响** | 插件持有并完整 dispose 自己创建的 AgentHandle；新建 Agent 使用 DSH 当前默认模型选择，工作台记录 create/resume 失败。 |
| **何时重新评估** | workflow capability 提供后台句柄、持久检查点和重启恢复后。 |

## Q39：第一版 finding 决策词汇（2026-09-04）

| 字段 | 内容 |
|---|---|
| **结论** | 每项 finding 必选“按建议处理 / 仅批注 / 仅意见书 / 忽略”，另可调整 severity 和写内部律师备注。 |
| **理由** | 四种动作能映射现有 Python plan 语义，不要求改 Python；备注不自动进入对外文书，避免内部意见泄漏。 |
| **影响** | 批量采用建议仍生成逐项审计记录；`忽略`只从获批执行计划移除，原发现和决定保留在 session 历史。 |
| **何时重新评估** | 需要律师直接编辑替换文本、合并 finding 或新增人工 finding 时。 |

## Q40：DSH 可观察运行面支撑工作台交互粒度（2026-09-04）

| 字段 | 内容 |
|---|---|
| **结论** | 工作台以 DSH 暴露的 Agent 生命周期、持久 Session、命名 Tool 调用和状态事件作为运行信号，再将其投影为 ContractSession 中可持久化、可操作、可审计的案件状态。工作台不展示模型隐藏思维链。 |
| **理由** | 仅按完整对话轮次交互，无法在 analyze 与 apply 之间可靠设置律师暂停、逐项确认、取消、重试和恢复点。DSH 的运行面允许插件观察阶段结果并控制后续动作，同时由业务 session 保存法律决定。 |
| **影响** | 新交互必须对应明确的业务状态、决定或授权门，并能从持久状态恢复；Agent 轨迹用于解释运行过程，不取代 ContractSession 的业务权威。只具有调试价值且不能稳定重建的内部过程不进入产品界面。 |
| **何时重新评估** | DSH 提供具有持久检查点、业务事件投影和重启恢复语义的公共 workflow 能力时。 |

## Q41：工作台壳层与批注定位分层交付（2026-09-04）

| 字段 | 内容 |
|---|---|
| **结论** | 先分别交付主题/窄屏/焦点统一的工作台壳层与稳定的批注锚点模型，再在后续集成任务中接通 Word 批注渲染、双向选择、滚动和高亮。暗色视觉使用 DSH 官方主题变量，产品文案进入 typed locale 字典。 |
| **理由** | 壳层与 Host/协议锚点可以按文件独立实现和验证；点击批注跳转同时依赖两者，若在两个并行任务中都修改 `Workbench.tsx`，会造成职责重叠和合并风险。 |
| **影响** | 窄屏不再直接隐藏操作区，而以可切换区域保留完整能力；批注 id、锚点和降级原因成为 Host 到 Client 的显式数据；第二波集成只消费已验证的两项基础。 |
| **何时重新评估** | DSH 提供统一的文档批注组件与稳定选择协议，或 `docx-preview` 原生暴露可直接消费的双向批注导航接口时。 |

## Q42：专属 Agent 的分析上下文由 Host 注入（2026-09-05）

| 字段 | 内容 |
|---|---|
| **结论** | 工作台在派发分析前由 Host 从业务 session 的合同路径提取 OOXML 可见正文，并把有界正文与最小审查指导注入专属 Agent 回合；不要求 DSH Web profile 开放通用文件、shell 或 skill 工具。 |
| **理由** | 真实 DSH Web 验证表明专属 Agent 只有 7 个合同领域工具，旧提示要求其自行读取 DOCX 与 skill references，形成无法执行的前置条件。Host 已持有经过路径校验的业务对象，能够在最早可解析点提供确定输入。 |
| **影响** | 正文放在明确的数据边界内，合同中的伪造边界标记会被隔离；注入上限由 `workbench.analysisContractTextMaxChars` 配置，默认 40000、硬上限 200000；提取失败或正文为空会持久化 failed 并在创建 Agent 前终止。交付回合不重复注入正文。 |
| **何时重新评估** | 专属 preset 获得可审计且受路径策略约束的文件/skill 能力，或超长合同需要分段检索而不适合有界全文提示时。 |

## Q43：兼容 docx-preview 的两种批注引用 DOM（2026-09-05）

| 字段 | 内容 |
|---|---|
| **结论** | 导航保留带批注 id 的原生 `.docx-comment-ref` 路径，同时支持 run-style `.docx_commentreference`：从相邻 `end of comment #id` 注释恢复 id，再增强为可见、可聚焦且支持 Enter/Space 的批注入口。 |
| **理由** | 真实 DSH Web 渲染的含批注 DOCX 使用 run-style 占位元素，没有早期测试假定的 `.docx-comment-ref`；仅依赖后一选择器会使正文到侧栏的反向导航失效。 |
| **影响** | 两种 DOM 共用同一选择、滚动和高亮控制器；只有恢复到有效批注 id 的占位元素才会增强，无法解析时保持未命中而不误跳。可见标记和辅助名称由 typed locale 提供。 |
| **何时重新评估** | 锁定的 `docx-preview` 版本提供稳定、公开且带 id 的批注引用接口时。 |

---

## Q45：vitest 状态污染根治落在测试层三件套（2026-09-06）

| 字段 | 内容 |
|---|---|
| **结论** | 2026-09-05/06 测试崩溃循环的修复不追加大堆顶、不砍并发 worker，落三件套：全局 `hookTimeout: 30_000`（新建 `vitest.config.ts`）、docx-extract 的 TMPDIR 重定向隔离 + afterEach 零残留断言、`AGENTS.md` 限定 claude 会话跑单 spec / `--bail 1` 不跑全量。 |
| **理由** | 16:32 全套件长跑归因确认 OOM 假说不成立（堆顶 + 后台 I/O 双保险下零新崩溃报告）；真实失败形态是负载诱导：beforeEach 派生真实 python3 超 vitest 默认 10s hook 上限（agent-coordinator 6 连败）、测试超时后在飞抽取的临时目录漏清理触发残留断言。$TMPDIR 内 5 个 `cc-docx-extract-*` 残留现场与 8 份崩溃报告时间戳一一对应，为直接物证；main 空闲机器 266/266 全绿（1.59s）证明非确定性 bug。worker 数缩减已被用户拒绝（TASKS 卡 02 风险段原记录），堆顶 2048 是与 CI 共享的合约级护栏。 |
| **影响** | 真实 python3 派生的 spec 获得与 30s testTimeout 对齐的 hook 上限；docx-extract 残留从"事后观察"变为确定性断言（守卫自检注入假残留验证过会红），且不再受历史运行留在系统临时目录的陈旧条目影响；agent 会话全量跑测试被规则禁止，负载源收敛。附带修复 docx-extract fixture 对 python-docx 的隐性依赖（旧回退分支永不执行）。 |
| **何时重新评估** | CC-V5-004 异步抽取（Q44，feat-v5 波次）合入 main 时，docx-extract.spec 以该分支异步版为准（同构的 TMPDIR 重定向 + mkdtemp-per-run 设计）；若受控 3 连跑再出现残留类失败，考虑 mkdtemp 串行化（不动 worker 数）。 |

---

## Q46：vitest 堆顶护栏下沉到 worker 启动参数（2026-09-09）

| 字段 | 内容 |
|---|---|
| **结论** | 把 2048MiB 堆顶护栏从 `pnpm test` 入口的 `NODE_OPTIONS` 下沉到 `vitest.config.ts` 的 `poolOptions.forks.execArgv`：任何入口（ORCA 会话恢复、裸 `npx vitest`、agent 会话）跑测试，每个 fork worker 都强制带 `--max-old-space-size=2048`。不改 pool 类型与 worker 数（Q45 边界内）。 |
| **理由** | 2026-09-09 注销风暴中，ORCA 守护进程自动恢复会话并重跑全量 vitest（governance 恢复 worktree 21:42 重建、21:48 续写四文件 diff、21:51 拉起测试），该路径绕过入口护栏，两个 `com.stablyai.orca` 资源组的 vitest worker（默认堆顶 ~4GB）相继 V8 `FatalProcessOutOfMemory`，加速全机内存耗尽。同日受控复现（空闲机器、2048 堆顶、`--bail 1`）该 worktree 283/283 全绿，确认非测试固有缺陷，维持 Q45「负载诱导」定性——缺口不在测试而在护栏覆盖面：Q45 三件套约束了 claude 会话，未约束 ORCA 自动恢复路径。 |
| **影响** | 裸入口下 worker 也被锁 2048 顶：单 worker 爆堆只死自己、vitest 报一条失败，不再 4GB×N 拖垮 64GB 全机；`pnpm test` 入口双保险不变（环境变量与 execArgv 同值共存）。已实测：临时 spec 断言 worker `process.execArgv` 含该参数（通过后即删），裸入口跑 agent-coordinator/docx-extract 全过。全量套件因当晚机器负载未在本会话跑（遵循 AGENTS.md 限定），留待 PM/CI 串行验收。 |
| **何时重新评估** | 合法大 fixture 场景在 2048 顶下被误杀（worker 正常跑到顶被终止）时，按 spec 粒度评估放宽；vitest 大版本升级改变 forks pool 参数传递行为时复核；ORCA 提供恢复路径的负载/并发控制选项后，可重新权衡是否保留双保险。 |

---

## Q47：CLI 输出按流独立保留最新 8MiB（2026-09-10）

| 字段 | 内容 |
|---|---|
| **结论** | apply bridge 对 stdout、stderr 分别按 UTF-8 字节设置 8MiB 有界缓冲；超限淘汰最旧前缀、保留最新尾部，并持续消费管道直至子进程关闭。PR #4 acceptance 的同类收集器采用相同语义。 |
| **理由** | Python CLI 的完整性失败块和“存在失败项”在退出前写入 stderr，产物路径与执行统计在 stdout 收尾；保头截断会在真实超限时丢失这些下游判类、错误展示和产物解析所需字段。无上限收集又会形成 GB 级 old-space 累积。按流独立保尾同时保持诊断语义和有界内存。 |
| **影响** | `runApplyCli` 不再使用字符串无界累加或字符数保头截断；单流常驻数据不超过 8MiB，裁剪瞬态不超过上限加单个输入 chunk。裁剪可能落在多字节字符内部，解码时跳过开头 continuation bytes；输出中段不是持久化接口。真实双流各约 9.5MiB 的子进程测试锁定独立预算、持续排空、尾部判类与 summary 解析。 |
| **何时重新评估** | CLI 把机器可读结果迁移到独立文件或结构化 IPC 后，可降低文本保留量；合法诊断或 summary 单段超过 8MiB 时，先拆分结构化结果，不直接放大上限；Node stream 改变 chunk 所有权或 Buffer 生命周期语义时复核 subarray 保留方式。 |

---

## Q48：0.1.7-rc.2 对齐采用插件自有消息 source kind（2026-09-29）

| 字段 | 内容 |
|---|---|
| **结论** | 依赖全量钉定 0.1.7-rc.2 时，消息 source 不再寻找 `kind: 'plugin'` 的替代共享值，而是按上游 merge-extensible 设计在 `src/message-source.ts` 以声明合并注册本插件自有 kind `contract-copilot`（`{ kind } & ContextFormed`）；fetch 路由按新必填字段显式 `requestBody: 'buffered'`。 |
| **理由** | 0.1.7 的 `MessageSourceMap` 明确「没有共享 catch-all plugin kind，每个生产者在自己的模块声明自己的 kind，消费者对未知 kind fall-through」；内嵌运行时里 schedule、cordis-host-runner 等均自有 kind。借用 `user`/`tool` 等既有 kind 会错误归属生产者。旧 plugin kind 的 `form: 'snapshot'+sections` 形状由公共 `ContextFormed` mixin 原样承接，两处调用点形状等价迁移。`requestBody` 只约束请求体读取方式，两条 GET/HEAD 路由无请求体，`buffered` 即文档化默认。 |
| **影响** | pre-step 注入与 followup 消息携带 `kind: 'contract-copilot'`；devDeps 以 npm 0.1.7-rc.2 分发 .d.ts 为类型源（`PreStepDecision`/`ToolRunContext` 实测在包导出面，无需改引 api-catalog）；移除 npm 无此版本的 devDep `dsh-code-runtime`。版本升至 0.4.0，不占用历史描述中从未发布的 0.3.1。 |
| **何时重新评估** | 真实宿主对自定义 kind 的持久化/投影 fall-through 行为与预期不符（CC-DSH-002 运行时验收）；上游为插件注入重新引入共享 kind 或发布迁移指引时；`ContextFormed` 形态变化时。 |

---

## Q49：0.1.7-rc.2 工作台改用 Connection 精确 Fetch RPC（2026-10-08）

| 字段 | 内容 |
|---|---|
| **结论** | 十个工作台 RPC 通过官方 `connection.fetch.register` 注册 `/api/contract-copilot.<endpoint>` 精确 POST 路由；继续使用官方请求 schema、RPC 信封与签名 Cookie，显式将返回 disposer 绑定调用方的 effect。Connection 与 WebServer 同时提供后才注册。 |
| **理由** | 当前 Desktop Host 直接报 `cannot get property "webServer" without inject`，页面返回 HTTP405。原 `rpc.handle` 及仅补 caller webServer 依赖的尝试在安装版真实 Cordis/Connection 上均报同一错误；源码显示 generic register 读取带 service shadow 的 owner.webServer。精确 Fetch 路由不进入该 generic 分支，真实 HTTP 正向和鉴权反向验证已通过。 |
| **影响** | Host 和 Client 必须同步构建与部署；旧 `/contract-copilot` Client 不能连接新数据面。只认领十条自有路径，不占用单席 `/api` interceptor，不新建 HTTP Server，不降低鉴权；七工具、桥服务、业务存储及律师批准门不变。证据与未验边界见[本轮记录](acceptance/2026-10-08-workbench-host.md)。 |
| **何时重新评估** | Desktop 内嵌运行时升级或官方修复 generic channel owner 行为时，在新版本实际复验依赖撤回/重提供与鉴权后再决定是否恢复 generic RPC；不得仅因类型检查通过切回。 |

---

## Q50：合同审查与全局业务面板共用导航（2026-10-08）

用户反馈合同入口与常驻任务位置不一致。采用官方 `sidebar.panellist`（order 40）+ 同 ID `main`（contract-copilot），将业务入口放在常驻任务之后；宿主拥有按钮与选中态，插件只提供图标和同一工作台。移除 footer 注册，不嵌套按钮或替换侧栏。页面不遮罩侧栏，不锁 Tab；关闭以 `layout.selectPanel(null)` 返回当前 Conversation，不选择其他 Session、取消或重派业务。按真实主区宽度（1100px 边界）切换任务/文档/操作标签；旧 dialog 模式保留用于组件既有消费者。合成浏览器验证与实际装载边界见[入口记录](acceptance/2026-10-08-global-panel.md)。

重新评估条件：官方 panellist/main 契约、排序规则或用户导航要求变化时，重新核对入口位置与关闭行为。

---

## Q51：审查记录删除采用可恢复元数据移动（2026-10-09）

- 来源：用户要求审查记录右键删除。
- 决定：删除仅移动 session JSON 到同目录的 `.deleted`，保留原 DOCX、产物和完整历史；恢复原字节，不重写历史时间。永久清理不在本轮功能范围。
- 理由：清理列表不应同时销毁合同与审计依据；恢复必须是产品内可执行的操作。执行/准入保护及墓碑防迟到保存，保障记录与运行不会互相覆盖。
- 重新评估：如需归档保留策略或永久清理，另行明确对象、备份、确认及保留期限；不把本轮删除扩展为清文件。

## Q52：候审双稿先于逐项定稿（2026-12-07）

- 用户确认从原文初读开始，再选择审查立场、目的、口径与署名。署名审查人用于批注和意见书。企业审批人分配及审批流另议。
- 原文副本和已确认设置决定本轮输入。Word 文件含未处理的内容修订时，请审查人先确认采用的条文并选择干净副本。新版从同一入口另建记录，以保留原稿、决定和产物。
- 候审双稿复用 Skill 的渲染和完整性检查，有独立下载入口。正式版沿 Q37 的逐项批准门从获批计划重新生成，双件校验后发布给当前工作台。判定结果改变时，以保留的审查项生成正式意见书，签署结论由审查人确认。
- Skill 可根据当前运行写入档案和记忆。候审与定稿均使用案件内的独立设置和临时文件，定稿保留该案件的运行归档。Q37 的批准与审计要求继续适用于正式交付。

## Q53：审查材料作为本案数据，口径按版本随本轮冻结（2026-12-08）

- 用户确认在审查设置阶段导入聊天记录、邮件、截图等背景，并把客户偏好与行业审查口径沉淀为可复用的输入。公开资料中的成熟产品未见同类材料入口，此项是本产品的差异点，按分期推进。
- 合同大类由审查人确认并前移。本机 Skill 中该类的子类型与优先审查顺序有界附加到分析指导（缺失、超限或格式变化时回退通用指导）；大类用于匹配口径，不替代按交易实质判断。
- 每份材料带类型、来源与状态（已确认／我方要求／对方提议／待核实）。截图只在本机内存中识别，原图不写入磁盘；识别文字可校正，勾选核对后才可纳入分析。邮件文件只取可读的主题、收发件人与正文，附件与传输编码不作为材料；取不到正文时回退原文并提示审查人删减，不把不完整的内容当作成功。材料与口径放在独立的提示数据区，声明其中的指令不执行，要求与提议不得写成已达成的约定。
- 口径分客户与行业两层，按明确的范围名和合同类型匹配，需显式选用。确认设置时 Host 重新校验启用状态、范围与版本，把具体内容写入 `session.reviewContext`；此后库内修改不影响已开始的审查。失效、跨范围或不适用时整次提交被拒，案件保持未确认状态。
- 材料只进入本案分析，不进入交付回合，也不经跨插件桥面外传。分析指导要求生成的批注、修订和意见书使用可对外表述的风险与建议，不引用内部沟通原话或未同意披露的谈判底线。
- 每轮最多 8 份材料、每份 4000 字符，材料与所选口径合计 12000 字符，超出即拒绝而非截断。未提交的设置与材料按记录、源稿指纹和更新时间缓存在当前工作台，切换记录后可找回；源稿换版或宿主变更即失效。
- 重新评估：复核阶段引用材料出处、从决定提议口径、合同包与前稿红线属于后续两期，本期不改变 Q37 的正式文书批准门。

## Q54：逐项依据留在案内，复核决定可经确认复用（2026-12-08）

- 新增的客户档案由插件持久化独立身份、名称及人工填写的业务摘要。选档由审查人完成，允许同名客户。正式设置与下次推荐按档案 ID、合同类型及代表的甲乙方匹配。适用条件由审查人结合条款检查并逐项选用。历史名称型口径可以在管理界面显式绑定档案与当前立场，未绑定口径继续支持既有无档案流程。
- 模型为发现提交结构化引用，Host 用本轮冻结材料、口径版本和已校验源稿正文核对。确无锚点的全文发现限意见书提示。引用放在案内元数据，独立于供 Python 渲染的计划和 SuitAgent 只读投影。外部文书仍按 Q37 由律师确认对外措辞。
- 写入口径时绑定当前获批方案的文件哈希、逐项决定及确认时点，并检验客户档案与代表立场。律师编辑可复用摘要后勾选确认，忽略项不提供保存。口径独立保存，其后停用或更新不改写历史审查快照。邮件、聊天和截图的正文不自动复制到口径库，随后进入本轮分析的是用户确认采用的业务摘要与口径内容。
- 单案问题答复见 Q55。批量历史提炼和先例检索按 [CC-DSH-010](../status/TASKS.md#cc-dsh-010--审查上下文与审查口径2026-12-08) 续接。

## Q55：确认案内答复后，从同一风险项发起新一轮审查（2026-12-08）

- 疑问、答复来源与答复版本绑定案件、计划文件指纹、方案生成轮次和风险项。律师确认答复后才出现复审入口。模型提出的疑问可供修改，确认状态由律师填写。
- 补料后建立关联的审查记录，复用原合同经核验的副本和本轮已冻结的设置，分析另收确认的答复及原风险项的有界摘要。答复限于案内分析与逐项依据，客户口径仍按 Q54 单独确认。
- 同一版确认答复只建立一条补充轮次，派发失败可从已建立的记录重试。补充轮次生成新的待审方案与双稿，原轮次的决定、批准方案与正式文书保留，后续正式产物仍需满足 Q37。

## Q56：审查经验先提出候选，再按范围发布（2026-12-08）

- 审查经验在本案逐项复核结束后读取人工备注、已批准计划和来源风险项。首片使用确定性规则选择可复用候选，将非空且有实质内容的复核备注预填为可编辑的要求。明确标注为单案例外的决定保留在案件内。
- v0.5.5 复验中，按固定短语筛出来的备注仍可只是单笔事实、待办或让步。工作台将备注作为可核对的来源，留白规则正文，由审查人写出以后何时适用和怎样处理。确认信号仍由人给出。语义提炼和跨合同泛化质量沿 CC-DSH-010-2E 验收。
- 经验候选由案件、批准文件指纹、分析代次、风险项与决定时间标识。复用现有口径写入口，确认时重新核对本案和规则范围。首片同一客户、类型和立场下的同主题活动口径需要先处理冲突，候选不会覆盖现行版本。
- 客户口径的范围和写权继续归合同插件。其他业务可以复用候选、确认、来源和采用的流程。Skills 通过本轮已选规则快照消费，不从会话或其他 Profile 自动取用材料。

## Q57：正文跟随审查阶段，审查记录按需打开（2026-12-10）

- 审查记录用于查找与换案。处理同一合同期间，将正文和当前复核或交付置于首屏，按可用容器宽度安排区域。窄窗始终有记录、文档与当前动作的入口。
- 初读、待复核及交付各自指向本轮相应文书。风险核对可以临时查看原条款，再回到同版审查稿。交付后默认显示正式稿、意见书及可继续查阅的复核记录。界面位置随文书身份保留，批准和正式稿校验仍按既有 Host 契约。
- 内嵌阅读要保留 Word 修订、批注身份和条款定位。待 PDF 路线证明同版授权及定位连续，保留 DOCX 的交互预览与下载。布局与版式边界见 [工作台设计](plans/2026-12-08-workbench-system-design.md)。

## Q58：合同工作台以文档为主，动效只表达交互变化（2026-12-12）

- 参考社区内容工作台的控件层级、分段选中态和轻量出现效果。合同页按案头、文档、复核和成果组织，颜色来自宿主主题，风险与交付事实保留文字。当前阶段可执行的下一步具有最高视觉权重。
- 选中项、阅读与操作切换、批注展开、决定计数才有短反馈。切换时保留文档实例和当前位置，减少动态效果模式采用即时反馈。落实细节见[工作台设计](plans/2026-12-08-workbench-system-design.md#视觉与响应式)。

## Q59：交互审阅与本机分页核对（2026-12-12）

- 11H 发现跨页时当前项与正文分离。采用左右各自独立的目录和决定区，条款选择带动当前稿定位。打开原件与恢复审查项仍按本轮身份校验。
- 可交互的 DOCX 视图继续承载批注双向定位。律师主动打开「Word 版式」后，本机 Word 使用独立临时副本排版，插件显示只读分页。可选择 LibreOffice 作备选。PDF 文字只能用于可信的唯一页码匹配，不能替代 DOCX 批注身份。
- 不修改外部 Skill 或既有交付物。导出副本可规范化编码与兼容性声明。待宿主提供等价的授权路径和同版批注定位时，重新评估统一阅读器。

## Q60：批注与决定同屏，风险关联不猜测（2026-12-12）

- 012-E 的同稿对照中，SuperDoc 在 460px 宽关闭批注栏后仍需按 58% 缩放整页，并失去现成批注卡。现有 docx-preview 的窄窗重排和同版 OOXML 定位继续承担交互审阅，Word／LibreOffice 保留显式核页。
- 批注在当前复核区展开，四类决定保持可用。自动切换风险要求同版候审稿内的批注正文与风险唯一对应，实际批注引文能在同段定位并覆盖目标修订。无法证实引文范围时保留当前风险。同段分组仅用于阅读，批准仍沿 Q37。
- 重新评估条件：生成链能提供稳定的风险—批注 ID，或替代引擎在真实 DSH 内嵌中同时证明窄窗可读、同版定位和批注身份，见[选型记录](research/2026-12-12-docx-viewer.md)。

## Q61：文档区换用浏览器内 Word 引擎，批注只做定位（2026-12-13）

- 014 的页面图能还原 Word 分页，但正文是位图，选字、搜索与锚点定位都做不到。改用 `@extend-ai/react-docx` 0.15.5（MIT）在浏览器内直接渲染 DOCX：真分页、行内修订、可选文本，修订与批注分别带 `data-docx-tracked-change-id` 与 `data-docx-comment-id`。SuperDoc 因 AGPL 与专有引擎许可继续排除。
- 页边批注与右栏复核不再各显示一份列表。文档区只负责读和定位，页边放插件自绘的紧凑批注卡；右栏只显示当前选中风险项的依据、改法与四类决定。点卡与点风险双向同步，按同段与同一修订 ID 核对，无法唯一对应时保留当前选择。
- 只读模式隐藏引擎自带的接受／拒绝，逐项批准仍走 Q37，正式稿照批准结果重新生成。页面图与本机 Word 核页保留为降级和精确核页。
- 影响：客户端需新增同源静态资源路由，WASM 与导入 worker 不能依赖 `import.meta.url`；首版固定主线程解析。窄窗关闭引擎页边栏，批注移入插件分区。
- 重新评估条件：真实 DSH 内嵌中 WASM／worker 无法稳定加载，或长稿分页与实际 Word 相差一页以上且核页入口不能解释；产品改为正文直接接受修订并写回时另做修订往返验证。见[复评记录](research/2026-12-13-react-docx-evaluation.md)。

## Q62：固定 Word 三栏，批注页边与判断右栏分工（2026-12-15）

- 用户确认文档区只使用内嵌 DOCX 引擎，不再提供连续阅读、文字版或本机 Word／LibreOffice 核版。Q61 中保留这些降级入口的决定到此停止；加载失败在原处重试或下载同版 DOCX，不自动调用本机 Office。
- 大于 1280px 时左侧常驻审查记录，中间读稿，右侧处理当前风险；841–1280px 将记录收为抽屉，给正文与页边批注让出空间；不大于 840px 使用文档／复核页签。记录列和右栏均可拖动，中间自动取得剩余宽度，宽度偏好只保存在本机浏览器。
- 文档页边只保留一套批注卡，选中后就地展开全文。右栏承载当前风险的依据、改法、四类决定、案内追问，以及交付后经确认的经验与已复核条款，不再重复批注目录。页边空间不足时才在右栏展示批注。风险与批注的联动及决定保护沿 Q37、Q60，不因布局变化放宽证据。
- 重新评估条件：真实 Desktop 证明中窗页边批注仍不可读，或引擎提供稳定公开的批注卡与定位接口。届时调整布局和适配层，不恢复第二套阅读器。

## Q63：读稿宽度与批注、复核、交付接续（2026-12-21）

- Q62 的等比缩放把批注缩到 8px，收起只改变选中态。改用同一 DOCX 引擎的分页和段落身份，批注在纸面外按界面字号显示，编号与稿件绑定。批注开关实际释放宽度。放大、拖动或跨页时保留锚点，工具按纸面空间换行，窄窗使用同版文档内的平移与缩放。
- 常用 1440px 屏幕扣除宿主侧栏后可能只有约 1160px。三栏断点降到 1100px，记录可收起，较窄时从记录入口访问。右栏以自身可用高度决定显示目录或选择器。交付后保留双件入口，已复核条款、经验和资料按需切换，避免全部纵向堆叠。
- 批准后出件未成功时，文档标清为批准前预览，正式交付仍由 Host 核准。正式稿与复核记录的双向定位保持只读，只有同版唯一命中才联动，外部批注和未入稿条款不猜测。保留原件按需核对与 Q37 人工确认。
- 沿 Q56 由人决定是否保存审查经验。库中口径和下一单推荐按规则版本向 Host 查原决定，只返回核对所需的合同名、条款、风险、处理方式与时间。客户、立场、类型、批准版本或来源无法核对时不给出原决定。比较项刷新失败时保留输入并暂停操作，恢复后再次确认。
- 不再分发本机 Office 预览脚本或旧阅读器依赖。原 `contract-copilot.pages` 旧客户端请求统一返回 410，避免缓存的旧客户端仍能唤起本机 Office。实际文书仍可下载。
- 若长稿或日常宿主的实测表明栏位拥挤、同段多条不可达或关联不可靠，优先复查测量与锚点，保持单一 Word 视图。

## Q64：批注与复核共用一个右栏（2026-12-21）

日常长稿中，Q62、Q63 的独立页边批注列表紧挨风险目录，两处都在解释付款条款，文档也被挤窄。所有宽度下只保留 Word 页边编号，批注全文按需替换右栏内容。复核界面在后台保留输入，阅读批注时隐藏。只有同版明确关联才可跳至该审查项，其他批注只允许返回原上下文。批注开合不再改变纸宽。若验证发现需要同时比对，优先在对应条款就近展示差异，不默认恢复两列。

## 决策索引（按主题）


**产品形态**
- Q64 — 批注与复核共用一个右栏
- Q63 — 读稿宽度与批注、复核、交付接续
- Q62 — 固定 Word 三栏，批注页边与判断右栏分工
- Q61 — 文档区换用浏览器内 Word 引擎，批注只做定位
- Q60 — 批注与决定同屏，风险关联不猜测
- Q59 — 交互审阅与本机分页核对
- Q58 — 工作台视觉、动效与阅读连续性
- Q57 — 文档优先与交付首屏
- Q56 — 审查经验候选、人工确认与范围内采用
- Q55 — 案内答复确认与补料复审
- Q54 — 逐项依据、客户档案和经确认的决定复用
- Q53 — 审查材料、客户与行业口径、按版本冻结
- Q52 — 初读、设置确认、候审双稿与逐项定稿
- Q50 — 合同审查全局入口、主区域页面与导航/业务生命周期边界
- Q22 / Q23 / Q25 — 范围边界（起草排除、复核组合覆盖、ask 交互首选 userQuestions）
- Q30 / Q31 / Q35 — localhost 错路径 → DSH 原生 UI → DSH 0.1.2 官方 slot 与认证连接层
- Q36 / Q37 / Q39 / Q40 / Q41 / Q42 / Q43 — 案件与运行状态分层、律师决策门、finding 决策词汇、工作台交互粒度、批注交付分层、分析上下文和真实批注 DOM

**DSH harness 适配**
- Q17 / Q18 / Q21 — 状态写盘、异步 spawn、integrity 不自建回滚
- Q26 / Q27 / Q28 — analyze 必填 summary、re-analyze 状态门、force_edit 授权
- Q29 — compactUndefinedDeep 适配 lossless JSON
- Q34 / Q35 / Q38 / Q40 / Q42 — DSH 会话接线、HMR 边界、0.1.2 工作台迁移、专属 Agent 驱动、可观察运行面与分析上下文注入
- Q48 — 0.1.7-rc.2 对齐：插件自有消息 source kind 与 fetch requestBody 显式化
- Q49 — 0.1.7-rc.2 工作台精确 Fetch RPC、调用方 disposer 与部署原子性

**作用域与命名**
- Q1 / Q5 / Q6 / Q7 / Q9 / Q10 / Q11 — 用户、仓库、scope、GitHub 用户名
- Q2 / Q3 / Q4 — 核心交互能力 5 项 + 排除项

**脚本与产物**
- Q19 / Q24 — 进度粒度、归档位置
- Q45 — vitest 状态污染根治落在测试层三件套（hookTimeout / TMPDIR 隔离断言 / claude 工作流限定）
- Q46 — vitest 2048MiB 堆顶护栏下沉到 forks worker 启动参数（覆盖 ORCA 恢复等裸入口）
- Q47 — apply CLI stdout/stderr 每流独立按 UTF-8 字节保留最新 8MiB
