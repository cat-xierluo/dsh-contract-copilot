# CC-DSH-013-F · 逐项依据与冻结口径证据

2026-12-13。本文件记录 F 卡「下游先做的场景」的隔离证据入口。分支基线为 `c56cfc10`；Host 级脚本绑定其已构建工件，页面补证绑定集成人随后重建的未提交候选客户端。实际摘要以各节为准，不宣称日常 Desktop 已装载。

复跑入口：

```sh
export CC_F_SKILL_ROOT="$HOME/Library/Application Support/maoscripts/skills/legal-skills/skills/contract-copilot"
export CC_F_RULES_OUTPUT="$(mktemp -d /private/tmp/cc013-f-rules.XXXXXXXX)"
node scripts/verify-review-013-f-rules.mjs
node --test scripts/verify-review-013-f-rules.test.mjs
```

首轮回执为 `NOT_VERIFIED`，不是通过：`status=not_verified`、`failedChecks=[]`、`notVerified=["page.clickedEvidence"]`。原因是本轮只调用真实 Host RPC、真实 `ContractAgentCoordinator` 派发与真实 `contract_copilot_analyze` 工具，尚未启动浏览器。回执中已固定以下事实：

- 第一单在真实 `run-analysis` 中冻结了合同类型、委托方、立场、材料以及客户口径的 `id + revision`。分析提示只出现一对审查上下文数据边界和一对合同正文边界；业务邮件、对方聊天、截图转写及其状态标记均进入数据区，截图需人工核对的指令同时存在。
- 真实 analyze 工具以冻结口径的 `id + revision` 和 `M1–M3` 材料提交第二单 R001；Host detail 返回的 `findingEvidence.R001` 精确保留三条材料与同一条口径版本。
- 过期口径版本和错客户的同口径选择在提交层被拒，均未建立计划或派发 Agent。
- 双件输出摘要和源文件字节进入回执；批准前后的双件用隔离合成 DOCX 表示。回执只断言这两个合成 DOCX 字节、Host `detail.session.outputs` 摘要以及 `pageEvidence` 的合成 marker 为 false；这些 marker 不在已批准决定 `note` 中，不能据此宣称工作台 `detail` 隐藏内部备注。013-A 的边界保持不变：工作台 `detail` 保留决定备注，桥面与对外文书排除内部备注。

**2026-12-13 页面补证**。候选客户端 `09ca010306fcdcdc85731f8a709c5a4e3428065c4b72885fc729c4e4a61d1ad9`、Host `fbb6363a44844a43b67ceda3837f1c7efa4de8d62804a8c023393ba77ee3e3fe`、Node `24.14.0`。独立 Terminal 中 `normal`、`retry`、`reconnect` 三种 F 流程均 `passed` 且 evidence gate `PASS`。第二单 R001 实际展开「依据」，同一区域可见 M1 邮件「已确认」、M2 聊天「对方提议」、M3 截图文字「待核实」，以及冻结规则标题和 `v1` 首选要求；截图见 [second-finding-evidence](013-f-page/second-finding-evidence.png)。回执为 [normal](013-f-page/normal-summary.json)、[retry](013-f-page/retry-summary.json) 与 [reconnect](013-f-page/reconnect-summary.json)。页面流程通过既有 gate 绑定 Host `detail` 的引用身份，未把静态投影当作页面证据。

上一段 Host 级反例仍保持独立结论：过期 revision 与错客户选择被真实 analyze/Host 设置入口拒绝，未创建计划。它和本轮页面通过分别落证，不互相替代。因此 F 的「下游先做场景」当前为 `TARGETED_VERIFIED_WITH_LIMITS`：通过逐项引用、三类材料状态和页面展示；真实模型对建议影响的单变量对照仍未验证。

门禁脚本 `scripts/verify-review-013-f-rules.test.mjs` 对口径引用、材料引用、过期与错客户拒绝、截图确认、内部备注和工件身份逐项做了独立变异，全部返回 `FAIL`。因此缺失点击证据不会被静默升级为 PASS。

## 2026-12-13 最终候选复跑

客户端 `d5f6d2970c95f87371a759e42e9b69bc5734f5b372e2374d8f236403a92c362a`、Host `fbb6363a44844a43b67ceda3837f1c7efa4de8d62804a8c023393ba77ee3e3fe`，Node `24.14.0`，独立 Terminal。`normal`、`retry`、`reconnect` 的 `summary.json` 均为 `passed`，evidence gate 均为 `PASS`，失败项为空。三份回执见 [normal](013-f-final/normal-summary.json)、[retry](013-f-final/retry-summary.json)、[reconnect](013-f-final/reconnect-summary.json)。第二单 R001 的实际页面依据见 [截图](013-f-final/second-finding-evidence.png)。

本节只替换上一段的候选绑定，不改变已描述的范围。`normal` 和 `retry` 的 4 个 `notVerified` 是驱动沿用的旧边界清单，其中逐项引用和真实 Host 重启已分别由本节页面证据与 [013-D1 原生回执](013-d1-native/summary.json)覆盖；原生文件选择器和真实模型影响仍按各自证据登记。
