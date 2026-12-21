# ARCHITECTURE

本文件描述 **当前已实现** 的架构与边界。路线与未来规划在 `docs/ROADMAP.md`。

## 1. 形态

`@cat-xierluo/dsh-contract-copilot` 是 **function plugin**（`apply(ctx, config)` + 命名导出 `name / inject / Config`）。不是 Service Definition。

**理由**：本插件目前没有跨 plugin 消费需求，7 个 tool 与工作台共享同一个 `SessionStore` 实例；注册项的生命周期由当前 Cordis context 管理。

## 2. 数据流

```
同源文件上传 → 私有 DOCX 副本 + 原文初读
                    ↓ 确认审查设置
专属 DSH Agent → 分析和计划 → Python Skill 候审双稿
                    ↓ 律师逐项决定
独立获批计划 → Python Skill 正式双件 → finalize → delivered

DSH sidebar.panellist + main(contract-copilot) → ContractCopilotClient
                              ├─ Connection RPC → SessionStore / 文档渲染
                              ├─ /api 精确 Fetch → SSE 状态事件
                              └─ /api 精确 Fetch → DOCX 上传与下载
```

详细事件链、状态机、session 文件结构见 `docs/2026-08-18-dsh-plugin-design.md` §5。

### 2.1 工作台交互粒度的来源

DSH 为插件提供四类可观察运行面，Contract Copilot 将其转换为律师能够理解和操作的案件状态：

| DSH 运行面 | 可观察或可控制内容 | 工作台用途 |
|---|---|---|
| Agent | create、resume、followup、cancel、whenIdle | 启动分析或交付、停止任务、失败后恢复，并判断 Agent 是否真正结束当前阶段 |
| Session | 消息、步骤、tool 轨迹和关联的持久 session id | 保存可重放的运行轨迹，并在 DSH 重启后重新关联案件与专属 Agent |
| Tools | intake、analyze、apply、finalize 等命名调用及结果 | 把长流程切成有明确输入、输出、权限和失败语义的业务检查点 |
| 状态事件 | ContractSession 变化、SSE 推送和 automation 状态 | 实时刷新五阶段进度、等待律师、运行、失败、取消和已交付状态 |

这些运行面提供的是已发生或正在发生的可观察事实，不是模型隐藏思维链。工作台不展示内部推理文本，也不把临时 Agent handle 或 UI 消息当作法律业务事实。所有影响交付的状态、律师决定和批准结果必须先写入 `ContractSession`；DSH session 负责运行轨迹，二者通过 `dshSessionId` 关联。

因此，新增工作台交互必须同时满足三个条件：能够映射到明确的业务状态或决定；能够通过事件恢复当前显示；涉及法律结果时有持久化授权门。只有调试价值、无法稳定重建的内部过程不进入产品界面。

工作台流程依靠本插件的领域工具运行。分析派发前，Host 校验源稿指纹，提取主文档的 OOXML 正文，把正文、冻结设置和本机 Skill 方法章节送入分析回合。文件失败、正文为空或新记录正文超过上限时，用户可在工作台看到失败原因。旧入口沿既有正文截断约定运行。交付回合消费已批准的计划，Python 使用独立运行目录中的固定输入。

候审双稿及其文件指纹落在 `session.draft`，以 `draftId`、源稿和计划指纹绑定逐项审批。正式稿运行目录独立于候审稿，待 `finalize` 校验源稿、批准方案和正式双件后工作台才展示正式下载。宿主中断时，待生成和待定稿记录恢复到可重试状态。

正文批注自动关联使用当前同版候审稿。客户端核对段落修订前后的文本、唯一批注正文及引文覆盖范围，候选必须同时符合三项才切换风险。无法确认时保留当前决定。同段批注按 Host 返回的 `anchor.paragraphIndex` 分组展示。工作台记录列表可附带客户名和代表立场，同名文件另显示稳定短标识，完整记录 ID 可在标题查看。

默认且唯一的阅读器按 Host 提供的文档摘要获取同版 DOCX，在客户端内嵌引擎中保留可选取的正文、修订与分页，不调用本机 Office 生成预览。点批注使用同版引擎解析的唯一段落锚点定位。只有精确引文和风险依据同时匹配，才联动右侧决定对象。正文附近的自有编号按钮由工作台单独渲染，按已挂载的可见段落布置，避免改变引擎测得的行高和分页。各宽度共用一个右栏。打开批注时只隐藏复核或交付界面，保留输入状态。正文区没有独立的批注列表，开合批注不会影响纸宽。页图、连续阅读和文字版挂载点已移除，失败在原位重试。

阅读器以已挂载纸张中最大的未缩放宽度和稳定的可用区计算缩放比例。临时隐藏不采纳零宽度。自动模式保留可读字号，显式适宽或手动缩放以用户选择为准。连续改宽按同一起始位置换算。滚轮、按键、触摸、指针操作或版面未变时的独立滚动会取消旧位置的延迟校正。

工作台按容器宽度组织为宽窗三栏、中窗记录抽屉和窄窗双页签。记录列与审查栏通过共享 `Splitter` 调整宽度，中间文档取得剩余空间；宽度以纯数字偏好保存在本机 `localStorage`，不可用时回默认值且不影响当前会话。拖动只改变布局，不触发文档重建或业务写入。

审查设置阶段还可收集本轮材料与审查口径（DECISIONS Q53）。材料经同源流式入口读取：文本在浏览器解码；截图字节送入 `read-context-image` 路由，经标准输入交给随包分发的 Swift 辅助程序，在内存中由本机 Vision 识别后只返回文字，截图不写入磁盘，临时目录只存放编译缓存并在请求结束时清理。超过 5 MiB 的上传在被拒后仍有界排空请求体，以便官方桥接层把说明送达浏览器。客户与行业口径保存在 `<sessionsDir>/.review-context/rules.json`，保存时持独占锁并原子替换。`run-analysis` 携带设置、材料与所选口径版本，Host 校验后把结果冻结到 `session.reviewContext`，分析回合将其放入独立数据区；交付回合与跨插件桥面不携带这些内容。

逐项复核可为指定风险项保存追问与经人工核对的答复（DECISIONS Q55）。Host 按计划指纹、生成轮次、finding ID 与答复版本校验目标，并对原合同源指纹复核后创建新的私有副本。补充轮次通过稳定身份和原子发布实现同答复去重，保留返回原案的链接。确认答复及原风险项摘要进入新轮次的案内分析数据区。新方案沿候审和定稿流程独立审批。

审查经验（DECISIONS Q56）用私有 Host 模块从已批准的人工复核决定推导候选。工作台读取候选，显式确认后通过现有口径库存储与下单快照选择交接。案件内处理决定保留在原案。规则来源附案件及风险项标识，在工作台受控可见，面向分析、渲染和 SuitAgent 的投影沿各自职责取最少数据。

## 3. 模块布局

```
src/
├── index.ts                 # apply 入口：注册 7 个 tool + pre-step 进度注入
├── config.ts                # Config + Workbench 开关/分析正文上限 + resolveConfig 校验
├── session-types.ts         # Host/Client 共用的纯 session 数据类型（零 Node 依赖）
├── session.ts               # SessionStore：9 态状态机 + 原子写 + 损坏恢复 + 事件订阅
├── workbench-protocol.ts    # 鉴权 RPC、事件和下载协议常量及 DTO
├── plan-review.ts           # 计划 hash、逐 finding 决定、获批计划投影与 apply 门禁
├── review-source.ts         # DOCX 流式导入、私有副本与初读
├── review-draft.ts          # 候审/定稿运行目录、两份文件身份与候审状态
├── review-context-types.ts  # 合同大类、材料、口径及容量上限的共享类型
├── review-context.ts        # 口径库读写、范围与版本校验、本轮输入冻结
├── review-followup.ts       # 逐项追问、确认答复与关联补充轮次
├── review-experience.ts     # 审查经验候选和确认发布
├── review-context-image.ts  # 截图上传校验与有界排空、内存中本机识别、并发限制
├── agent-coordinator.ts      # 案件专属 Agent 生命周期、分析上下文注入和命令互斥
├── host-api.ts              # Connection RPC + 认证 SSE/下载精确路由
├── suitagent-bridge.ts      # 跨插件只读与提交桥面（不含审查材料）
├── python-bridge.ts         # 异步 spawn + 退码四分类（success/partial/rejected/error）
├── docx-view.ts             # OOXML → HTML/可见正文 + 内容派生的稳定批注锚点
├── progress.ts              # pre-step 注入文案 + 幂等判据
├── skill-config.ts          # 读 reviewer_profile / review_memory（Python 独占写入）与按大类有界附加的 Skill 指导
├── paths.ts                 # ~ 展开 + 合同 key 归一化（与 Python 一致）
├── json.ts                  # 收窄 + compactUndefinedDeep（lossless JSON 合规）
├── client/
│   ├── index.tsx            # 官方 sidebar.panellist + main 注册
│   ├── api.ts               # 浏览器侧认证传输适配器
│   ├── decision-model.ts    # 五阶段与律师决定请求的纯浏览器投影
│   ├── ReviewContextForm.tsx # 本轮材料、口径管理与冻结后的回看
│   ├── email-extract.ts      # .eml 的可读摘录：头部、正文与附件/编码处理
│   ├── locale.ts            # 类型完整的中英文工作台词典与逐键参数 API
│   ├── WordEnginePane.tsx    # DOCX 分页、缩放、检索和已挂载页定位
│   ├── ReviewComments.tsx    # 同版批注、原位展开与键盘导航
│   ├── ReviewDesk.tsx        # 逐项决定与确认清单
│   ├── ReviewExperiencePanel.tsx # 待提炼经验与对比确认
│   ├── ReviewRuleSource.tsx  # 按口径版本只读回看原决定
│   └── Workbench.tsx        # 队列、Word、逐项决策、Agent 控制、产物与历史
└── tools/
    ├── intake.ts            # §3.2.1 前置澄清（必填 summary 合并来源：args > pendingAnswers > memory > profile）
    ├── analyze.ts           # §3.2.2 分层扫描（plan 必填 summary + findings）
    ├── list-findings.ts     # 检视点（可切 edit_policy）
    ├── apply.ts             # §3.2.3 条款落地（异步 spawn，AbortSignal）
    ├── finalize.ts          # §3.2.4 交付（双 DOCX 校验）
    ├── inspect-session.ts   # 横切：状态查询
    └── resume.ts            # 长程续接 + §9.5 再审回路（newContractPath 替换合同指向）

lib/                         # tsc/tsdown 构建产物（gitignore）
scripts/context-ocr.swift    # 随包分发的本机截图文字识别（macOS Vision）
tests/                       # Vitest 单元与真实 Python spawn 集成测试
```

## 4. 7 个工具的职责边界

| Tool | 状态机入口 | 能力 | 错误处理 |
|---|---|---|---|
| `contract_copilot_intake` | `created → intake_done` | D（决策点） | 阻塞项未齐 → `status: blocked` 返回 missing 清单 |
| `contract_copilot_analyze` | `intake_done → plan_ready` | C（注入上下文） | legal_basis 软校验 + summary 必填 |
| `contract_copilot_list_findings` | 不改态 | B+C | plan 不存在抛错 |
| `contract_copilot_apply` | `plan_ready → applying → {applied, partial, rejected, failed}` | A+B | 四分类退码 + 中断回 plan_ready |
| `contract_copilot_finalize` | `{applied, partial} → delivered` | B+E | 双 DOCX 校验 + 目录存在性 |
| `contract_copilot_inspect_session` | 不改态 | B | — |
| `contract_copilot_resume` | 不改态 | E | — |

## 5. 关键不变量

- **Python 脚本一行不动**（项目硬约束）
- **session 文件原子写**：临时文件 + rename；损坏时改名留证后按 created 重建
- **tool 返回值必须 lossless JSON 合规**：每个 tool 在 return 前包 `compactUndefinedDeep`
- **pre-step 进度注入幂等**：仅在 `progressCounter > lastInjectedCounter` 时注入
- **apply 全量显式传参**：不依赖 Python 非交互默认值（review_intensity 缺失静默"强势"）
- **律师批准不可绕过**：analyze 生成 `awaiting-decisions` 计划；apply 仅接受逐项决定、已批准且文件 hash 未变化的计划
- **决策与执行分离**：律师备注只进入追加式审计历史；四种决定确定性投影到 Python plan，不把内部备注混入对外文书
- **案件状态与 Agent 轨迹分层**：ContractSession 保存业务事实；DSH session 保存消息、步骤和 tool 轨迹，两者只通过 `dshSessionId` 关联
- **一个案件一个在途命令**：Coordinator 在进程内拒绝重复分析或交付；取消和插件卸载均等待 Agent 进入 idle 后再报告完成
- **子进程输出收集有界且保尾**：apply bridge（`runApplyCli`）对子进程 stdout/stderr 各自独立保留最新 8MiB（UTF-8 字节）；超限后继续排空管道，截断只淘汰最旧前缀——判类标记与产物路径/统计 summary 行都在输出尾部，超限也不丢失；收集内存不随子进程输出规模增长（同族 old-space OOM 防线，真实超限行为测试锁定）
- **分析对象必须在派发前可用**：Host 只从业务 session 已保存的本地路径提取合同正文；正文以数据而非指令注入，伪造边界会被隔离，失败或空文本不创建 Agent
- **Word 批注支持两种真实 DOM**：保留带 id 的原生 `.docx-comment-ref` 路径；run-style `.docx_commentreference` 从相邻 `end of comment #id` 注释恢复 id，并增强为可见键盘入口

## 6. 边界与外部依赖

- Python CLI：`apply_review_plan.py`（v1.6.3），硬依赖 `defusedxml`
- session 文件目录：`~/.dsh/contract-copilot/sessions/<id>.json`（插件可配）
- 官方 DeepSeek Harness Desktop 0.2.2-rc.5，Host 使用 tools、llm 和 agent，客户端声明 connection、ui-renderer、ui-layout 和 ui-sidebar。
- Cordis：`@deepseek-ai/cordis`（peer）

## 7. 已知限制（运行时）

- **进度粒度 = tool 调用级**：Python CLI 执行期间零 stdout 输出（apply_review_plan.py:403-428 仅 main 尾部打印统计）
- **apply 长任务**（数分钟）占用案件专属 Agent 的当前 turn；工作台可继续显示状态并发送取消
- **out-of-tree HMR 不覆盖本插件**：重建 node/client 工件后必须重启 DSH Web
- **逐 finding 实时进度不可用**：Python CLI 在结束前不输出阶段事件；当前最细粒度是 tool 状态跃迁

## 8. DSH 工作台（Q35、Q62、Q63）

双面插件：**host half**（Node）+ **client half**（浏览器）。

```
sidebar.panellist + main(contract-copilot)
        │
        ▼
ContractCopilotClient
   ├─ /api/contract-copilot.<endpoint> ── Connection exact Fetch RPC ── SessionStore
   ├─ /api/contract-copilot.events ── authenticated Fetch/SSE
   └─ /api/contract-copilot.download ── authenticated Fetch/stream
```

- 声明：`package.json` `dsh.client` 注入 connection、ui-renderer、ui-layout、ui-sidebar，并导出 `./client`
- 构建：`tsdown.client.config.ts` 复刻 closure-factory 工件契约（见 `docs/DSH-PLUGIN-REFERENCE.md` §4）
- 生命周期：Host 用 `ctx.inject(['connection', 'webServer'], …)` 延迟注册，显式持有每条路由的返回 disposer；缺任一服务时不产生 Web 数据面，依赖撤回或插件卸载时释放路由。
- RPC：使用 Connection 官方 `clientRequestSchema` 校验信封，在协议清单内的精确 POST 路由保持 `rpcId` 与 `server-response` 协议；method 必须匹配路由，不据任意信封选择写入动作。0.1.7-rc.2 的 generic `rpc.handle` 在真实服务上触发 Cordis shadow 的 webServer 注入错误，取舍与版本重核条件见 Q49。
- 安全：RPC、SSE、GET/HEAD 下载在处理前经过 Connection 的 Host/Origin fence 与签名 Cookie 认证
- 记录生命周期：删除仅原子移动 session JSON 到 sessionsDir/.deleted，恢复移动回原位，不清理源 DOCX、产物目录或历史。删除绑定 id 与确认时 updatedAt，Coordinator 准入计数/active 与持久运行状态共同禁止执行期间删除；墓碑阻止迟到 save 复活。
- 列表同步：Host 生命周期 id + 单生命周期 revision 隔离重启水位；SSE snapshot 包含完整墓碑 ID 与全部删除记录展示行。Client 拒绝旧快照，恢复仅对已采用结果激活；选中旧记录可由 detail 补入最近列表。
- 文档按实例、记录、稿件和指纹读取。客户端在同源取得 DOCX 字节后直接使用只读引擎。Host 返回的 HTML 用于旧协议兼容，当前工作台不挂载 HTML 预览。
- 左侧记录和右侧详情共用 `guideStage`。当前条款、滚动位置、缩放和未提交状态按同案同版恢复，收起记录或查知识库时保持阅览器挂载。
- 右栏以可用尺寸选择风险目录或紧凑选择器。交付后在正式双件、已复核记录和经验间切换。设置、来源和历史按需展开。
- 文案：`client/locale.ts` 是工作台产品文案的唯一来源，中文和英文键在类型层保持一致
- 批注坐标来自引擎模型和已挂载段落。关联还需核对 Host 同版引文、批注正文和实际修订。正式稿按已批准决定过滤，排除和仅意见书不定位，不能唯一关联时只阅读。

## 9. 律师计划批准门（DECISIONS.md Q36–Q39）

`analyze` 为缺省 finding 分配稳定的 `R001` 序号并拒绝重复 id，写盘后以原始文件字节计算 `sourcePlanHash`。每次重新分析或修改计划都会开始新的 `awaiting-decisions` 周期，清空当前决定但保留历史审计条目。

工作台批准请求携带当前 hash 和每项决定。Host 要求 finding 与决定一一对应，再按决定生成获批计划：`accept` 保留动作，`comment-only` 去除直接改文载荷并设为 comment，`report-only` 不在正文落痕，`omit` 从执行计划移除。获批计划原子写盘后记录 `approvedPlanHash`。

`contract_copilot_apply` 在启动 Python 前重新计算计划 hash。缺少批准或 hash 不一致时 fail closed，因此 Agent 提示词、工作台按钮和直接 tool 调用共享同一门禁。

## 10. 案件专属 Agent（DECISIONS.md Q36、Q38）

工作台通过认证 RPC 启动分析或交付。`ContractAgentCoordinator` 使用 `agentDefaultModel.currentSelection()` 创建案件专属 Agent，将业务 session id 写入严格阶段提示，并通过 `followup()` 发送命令。分析命令只允许 intake 与 analyze；交付命令只允许 apply，并在成功后 finalize。

`dshSessionId` 持久化后，进程内优先复用已持有或仍存活的 Agent，重启后调用 `ctx.agents.resume()`。创建失败不会写入不存在的 DSH session 关联，后续重试仍走 create；创建和恢复错误写入 `automation.error`。

Coordinator 用 `whenIdle()` 判断真实停止，再把运行状态投影为 `waiting-decisions`、`delivered`、`idle` 或 `failed`。同一案件存在在途命令时返回稳定的 `agent-busy` 错误；插件卸载先停止接收命令，再取消、等待并 dispose 自己持有的全部 AgentHandle。

### 11I 复核与分页

`ReviewDesk` 复用原审批接口。决定按方案隔离，追问在页面内按记录、分析代次、计划摘要和事项暂存。内嵌 Word 引擎用同版段落锚点校验条款。原件、候审稿、正式件按各自的身份取得。
`contract-copilot.pages` 保留旧地址，统一返回 HTTP 410，停用本机 Office 转图。当前工作台使用 `contract-copilot.engine/` 下清单绑定的本地模块和 WASM。页码表示视口中可见面积最大的页面，缩放仅改变文档画布。

### 审查知识回看

知识库与设置中的推荐仅在用户展开时请求 `review-rule-source`。调用方传入口径 ID 和版本。Host 按本机记录复核原案、批准计划、客户档案、代表立场、合同类型、决定时间与已记录的代次，只返回条款、风险、处理方式和来源标题时间。原始备注、案内材料与文档路径不进入此投影。读取失效时保留当前页面并提示重试。确认保存继续沿 Q54、Q56 的人工确认和写入复核。
