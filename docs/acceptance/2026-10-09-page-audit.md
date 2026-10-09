# 合同工作台页面形态复核（2026-10-09）

来源：[CC-DSH-005](../../status/TASKS.md)。用户要求 Contract Copilot·审查工作台与常驻任务一样作为可打开的页面，不单独弹窗。

结论：**合并源码符合；用户随后授权部署，当前 Desktop 已加载 0.4.2 主区域页面**。原生页面与导航符合；历史测试 DOCX 缺失导致详情错误，原生窄窗口及完整业务链仍有限制。下文保留部署前审计事实；本轮没有读取真实合同正文或调用模型。

## 绑定与对比

- PR #210 的正式合并点为 `cc67f64764ce1fd8a82b84bf2e8b47f6f02e2146`；最新 main 审计快照为 `4de36ad157e7d009c872abbcabb7e21ec07ad7f2`，合同目录与合并点无差异。既有 [global-panel.json](2026-10-08-workbench-host/global-panel.json) 的 9 项源/构建工件哈希逐项匹配；不把过去浏览器证据称为本次 Desktop 通过。
- [合同入口](../../src/client/index.tsx) 与 [常驻任务入口](../../../dsh-orchestrator/client/index.js) 都注册 `main` 页面及 `sidebar.panellist` 按钮；合同 id/key 为 contract-copilot，order 40，编排常驻任务 order 30。官方内置 schedule 的 order 10 是另一个消费者，不混用其身份。
- [WorkbenchPage](../../src/client/Workbench.tsx) 显式传 presentation=page；页面使用 region，100% 主区宽高，border/radius/shadow 为 0，无 fixed 遮罩或 aria-modal，Tab 不困在页面内。关闭通过 layout.selectPanel(null) 回当前 Conversation，不取消业务。
- 旧 RailEntryButton/dialog 组件仍在源码保留给既有组件消费者，但当前 apply 仅注册 WorkbenchPage 与 ContractPanelIcon；没有 footer 注册，也没有从正式按钮调用旧弹窗的路径。保留旧组件不等于仍使用弹窗。

## 当前 Desktop 实读

DSH Desktop 2.0.15 / 内嵌 0.1.7-rc.2。CUA 观察到全局面板只有插件、常驻任务；合同是底部弹出式按钮。点击后 Contract Copilot 工作台覆盖原常驻任务页面，并显示 `transport failure for /contract-copilot/state: HTTP 405`。审计后关闭该弹层，恢复原常驻任务页面。

先前加载的独立安装目录 package 仍为 0.3.0，源码与 client 工件仍注册 sidebar.footer.action。这与本次实际入口/旧请求路径一致；GitHub 合并没有替换它。实际截图保留在本任务开发树私有 `.runtime/entry-preview/2026-10-09-desktop-old-dialog.png`，不作为公开分发工件。

## 退出条件

必须通过当前 profile 的正式插件安装/更新入口采用权威 main 的固定构建，核当前 Host 与 Client 已加载 0.4.2，再从全局面板点击合同：与常驻任务同区切换，主区呈现 region，无遮罩，侧栏可操作，重开/关闭/窄容器与请求无 405。更新生产安装须用户明确授权；用户随后明确要求同步加载新版，已在下述回执范围执行；完整合同业务链另沿 CC-DSH-002 验证。


## 2026-10-09 授权部署与当前 Desktop 回执

- 用户明确要求同步加载新版。活动 profile selection=web；使用 Desktop 2.0.15 内嵌 0.1.7-rc.2 的官方 `desktop-cli.js plugin --profile web` 包管理入口，在正常退出后移除旧 `@yangweixin/dsh-contract-copilot` 依赖并添加 `@cat-xierluo/dsh-contract-copilot` 0.4.2 固定 release 链接。第一次 remove 带 pnpm 不支持的选项退出 1，改用配置参数后 remove/add 均退出 0；没有绕过兼容门禁。
- release 位于持久安装目录，与临时工作树分离，来源绑定 PR #210 合并 OID。54 项发行文件逐项哈希匹配冻结候选；Host `9396c4c75bbb1c7884f7377373940f7afa9b40521a042746444d541c87c552f4`、Client `d84eb7dd4b010f5dce303e18c9269b8940fff1f8cc979ff1afdd0effe1d5a134`。运行依赖从实际 Desktop 安装 anchor 解析，Cordis 4.0.4 / DSH 0.1.7-rc.2；最小 Host import 成功。未来 Desktop 升级需重新核对此 anchor。
- 私有备份涵盖 package/lock/workspace/profile override。前后对账：仅合同依赖作用域和 bundle 变更，其他 manifest 字段、依赖和 bundles 相同；cordis.patch.yml 与 pnpm-workspace.yaml 字节相同。skillRoot 和默认 sessionsDir 保留；未编辑合同业务数据，未触及镜像仓。备份和部署哈希回执存开发树 `.runtime/deploy-20261009/`。
- 已核旧 Main PID 5276 / Host PID 5837 退出，再打开 Desktop；新 Main PID 34670 / Host PID 35012。新日期 Host 日志无 `[contract-copilot]` 激活错误；其他社区插件原有激活错误仍在，不纳入本次通过结论。
- CUA 实际 Desktop 验证：全局面板依次为插件、常驻任务、合同审查，旧底部入口消失；合同占主区域，侧栏无遮罩；8 条既有测试任务列表读回，旧 HTTP 405 消失。点击常驻任务再返回合同、关闭回当前 Conversation、重新打开、Escape 关闭/焦点回合同按钮均通过；根区域 Shift+Tab 到账号菜单，未困住焦点。恢复原窗口缩放及常驻任务页面。
- 当前宽度截图存 `.runtime/entry-preview/2026-10-09-desktop-page.png`，明确含历史失效文档的错误条，不能当作详情加载成功。8 条 e2e-contract 的本地临时源 DOCX 存在性均为 false；未删除或重写记录。该产品提示跟踪 CC-DSH-006。
- 原生窄窗口：缩放和边缘调整未成功触发窄标签布局，因此 NOT_VERIFIED；既有真实 Client 合成浏览器 600px 验证仍单独有效。当前未重跑业务分析/模型/批准/交付，不把页面、列表或部署成功扩大为完整业务验收。
