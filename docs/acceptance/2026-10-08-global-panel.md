# 合同审查全局入口候选（2026-10-08）

任务：[CC-DSH-005](../../status/TASKS.md)。候选仍为未部署的 0.4.2，与 [RPC 修复](2026-10-08-workbench-host.md) 同一 PR 收口。原 RPC 工件哈希属于该记录中的独立节点；本轮 Client 的变化单独绑定下方证据，不沿用旧 Client hash。

## 入口与行为

真实 Desktop 只读 AX 确认：“全局面板”已有插件、常驻任务；合同审查仍位于底部 footer。官方固定源码 `477b4f420553e8a52c2fbccc464d7561b239c443` 的 SidebarPanelIconOwnerProps 与 layout.selectPanel 合同已核对。

当前实现注册一个 `sidebar.panellist`（id=contract-copilot，order=40）和同 key 的 `main`，排在常驻任务之后。宿主提供按钮、可访问名称、折叠图标与选中态；插件只提供图标和现有工作台。取消 footer 注册，main 页面不遮挡侧栏、不设 aria-modal、不锁 Tab；关闭回当前 Conversation 并聚焦入口，未选择其它 Session、取消或重派审查。页面用 ResizeObserver 测量主区，宽度 ≤1100px 切换任务/文档/操作标签；旧组件 dialog 模式仍保留。

## 本轮验证

| 层次 | 实测证据 |
|---|---|
| 冻结依赖安装 | `CI=true pnpm install --frozen-lockfile --ignore-scripts --offline --config.package-lock=true` 退出 0；新增 devDep ui-layout 0.1.7-rc.2 与 react-dom 18.3.1（合成消费者），原 cosmokit 映射逐 snapshot 保留 |
| scoped 回归 | host-api / workbench-client / plan-review 三 spec，70/70，退出 0 |
| build | Host/Client typecheck 与 client 构建退出 0；bundle 534.05 kB |
| lint | 固定匹配 harness，0 FAIL / 3 WARN / 0 NOT_VERIFIED；旧 warnings 处置仍见 RPC 记录，机械结果不代表 Desktop 装载 |
| 隔离真实 Host | 安装版 Cordis/Connection/WebServer，17/17，退出 0；Host 工件 hash 与 RPC 节点相同 |
| 浏览器工件消费者 | 实际构建 client + React/ReactDOM 18.3.1，合成导航/空数据；CUA 操作结果如下 |

合成浏览器检查已执行：

- 默认三个同区入口：插件 / 常驻任务 / 合同审查，注册检查没有 footer。
- 点击合同进入 `region=Contract Copilot 审查工作台`，dialog 数量为 0，aria-current=合同审查。
- 1200px 主区：三栏、tablist 数量 0，clientWidth=scrollWidth=1200。
- 600px 主区：三个标签、文档标签实际切换，clientWidth=scrollWidth=600。
- 区域 Shift+Tab 可回合同导航按钮，页面未困住键盘。
- 切常驻任务占位、重开合同、点击关闭和 Escape，均正常；关闭回合成聊天，焦点回合同按钮。
- 匹配 DSH 主题 CSS 下，暗色页面前景 rgb(249,250,251)、背景 rgb(44,44,46)，选中标签前景 rgb(249,250,251)、背景 rgba(255,255,255,0.14)，实际截图文字可读；宽/窄截图仅保留于私有开发树 `.runtime/entry-preview/`。
- 全程预览错误计数 0；数据面只提供空队列 state 和 snapshot，不发模型、读取合同或允许业务写入。

复跑消费者：先构建插件，在插件根执行 `node scripts/serve-workbench-preview.mjs <匹配 ui-theme 的 design-platform.css 绝对路径>`，按 stdout 的 localhost URL 打开。该脚本明确是**合成导航外壳**，不是官方 Desktop 或真实 Slots 实现；用于检查实际插件注册选择和页面交互，不能替代 Host apply/client 注入、真实资料/Word、运行中关闭或完整业务恢复验收。

验证期间曾因锁文件整理误改原 cosmokit snapshot 而出现 createVolatile 导出失败；已按原节点逐映射恢复，最终冻结安装和 70 项 scoped 通过，无 cosmokit 升级。真实 Desktop 更新及页面装载、折叠侧栏真实外观、完整审查/交付均 **NOT_VERIFIED**，尚未执行生产安装或重启。

最终源码与构建工件指纹见 [global-panel.json](2026-10-08-workbench-host/global-panel.json)。独立审查按最终候选 OID 在同一 PR 记录，不把合成外壳包装成原生验证。
