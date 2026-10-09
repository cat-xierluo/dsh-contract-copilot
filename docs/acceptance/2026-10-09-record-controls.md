# 2026-10-09 审查记录与文档适配验收

范围：CC-DSH-007、CC-DSH-006；0.4.3 已部署。仅合同插件，保留现有生产记录，不同步镜像。独立 reviewer 为 contract_review。

## 实现与行为

- 记录绑定右键/更多菜单；具名确认，取消/Escape 返回操作按钮；删除移入可恢复记录区，原文件、产物、JSON 历史不清理。
- 准入、active、持久 running/applying 状态禁止删除；确认时间戳校验；墓碑禁止迟到保存复活。Host 生命周期 id 和 revision 阻止重启/迟到快照覆盖；完整墓碑 ID 不受展示行上限影响，旧记录恢复后保持可见和选中。
- 详情与文档独立加载；源文件缺失或损坏时显示短提示及重新读取入口。Word 离屏提交隔离迟到渲染；ResizeObserver 默认按文档容器适合宽度，实际大小允许横向滚动，简版长表格自适应。

## 验证

| 层级 | 结果与边界 |
|---|---|
| 静态/构建 | Host/Client TypeScript + build 退出 0；匹配 harness 477b4f4 / 0.1.7-rc.2 lint 0 FAIL、3 既有 WARN。lint 首跑发生在 build 清理期间，缺工件失败，完整 build 后复验通过，首失败保留私有记录。 |
| 单元/集成 | 17 文件 299/299；单 worker 串行、testTimeout=45000、每 worker 2048MiB 堆顶，未改变项目 worker 配置。覆盖元数据恢复、源文件/产物保全、墓碑保存保护、准入、事件、缺失/损坏 DOCX、超过200条的归档可见恢复及 Host 重启。 |
| 安装版隔离 Host | 24/24，实际 Cordis4.0.4 + Connection/WebServer0.1.7-rc.2；真实官方签名 Cookie/Host-Origin fence；新增删除未登录与跨 Origin 拒绝、删除/恢复/源字节保全、SSE 生命周期水位。凭据仅合成内存 seam，无生产 profile/模型。 |
| 真实 Client 浏览器 | 合成导航外壳和 HTTP 传输，消费本轮真实 Host/Client；合成 OOXML DOCX 含 89 段与长表格。右键绑定非选中对象、取消、删除所选/非所选、恢复、Escape 焦点、Host 重启后同步、超过最近30条的旧记录恢复选中通过。缺失/损坏提示与状态共存；Word/简版切换、长文档滚动通过。 |
| 自适应测量 | 1200px 主区 Word holder598、scroll598，纸张缩放0.753149；600px 主区 holder572、scroll572，纸张571.805、缩放0.720403。实际大小 zoom1 时 holder572/scroll794；简版 client570/scroll570。错误计数0。 |
| 实际 Desktop | 固定构建已通过官方 CLI 更新当前 web profile 并正常重启。原生右键菜单/Escape、缺失 DOCX 短提示/状态共存、既有 e2e 合成修订 DOCX 的 Word/简版与大小切换通过；不执行现有记录删除。原生窄窗口、真实模型全链与跨 Agent 生命周期仍 NOT_VERIFIED；浏览器合成验证不冒充这些层级。 |

独审初轮3项P2（Host重启水位、迟到恢复、删除旧记录的投影上限）及补充旧记录恢复选择已修复。首次独审 ACCEPT_WITH_LIMITS 绑定 `62c1d405cb8caf16b9fe58148390f24a7fb59acb`（当时Host SHA为 `88eb2a59dfae10db08257b0305a231be2c9c0c9114ec519c84b1972d1babe86c`）。归档补修独审再次 ACCEPT_WITH_LIMITS，绑定最终产品候选 `3610bfbeb01c336146fb45163875b03d2d85dc79`；下表为补修后工件SHA，Host改变，其他3项不变。

私有证据位于开发树 `.runtime/record-preview` 与 `.runtime/record-controls-*`：截图、合成文件、完整测试/Host/构建日志；不提交任何合同/截图/本机绝对路径。

## 工件 SHA-256

- `client.js`：`9cfb3ff8103d3a1453a70c7e798686cc15319da491a070fe538e62a6d9dc2164`
- `host-api.js`：`27445c8f5d89e9391a61e233f1265780654e0be5750d98454e5dd9ee1945a621`
- `session.js`：`57dcf26d29bb9522b66780a4b75616732a5e04f47559902ae369fced7523b84b`
- `agent-coordinator.js`：`e072f2d8bbe13a89086246094feebf15c9cd1c849da5c04bc162733203e10efa`

## 当前 Desktop 部署回执

- 正常退出当前 Main/Host 后，使用安装版官方 CLI `plugin --profile web add link:<固定0.4.3目录> --ignore-scripts --offline` 更新；返回0，重启实际 Desktop2.0.15 / Host0.1.7-rc.2。
- 固定0.4.3目录来自受审提交 `62c1d405cb8caf16b9fe58148390f24a7fb59acb`，首次54文件逐项SHA一致；归档补修后固定目录更新到 `3610bfbeb01c336146fb45163875b03d2d85dc79`，再次官方CLI正常重载并核54文件一致，node_modules锚定实际安装版；不指向临时开发分支。旧0.4.2工件保留。
- 当前 profile 其他依赖、cordis覆盖配置、workspace字节均不变；已有8条session JSON的前后SHA全部相等；未删除或恢复生产记录，未发模型请求，不同步镜像。
- 原生菜单出现“删除记录”，Escape回记录操作；缺失源DOCX显示“暂时无法预览文档”/重新读取而状态保留。原生既有已交付 e2e 合成修订DOCX从此前Word降级恢复为真实Word预览；适合宽度/实际大小、简版→Word切换通过，未见渲染失败提示。
- 原生窄窗口与复杂真实合同全覆盖未验；不由本轮个别样例推断。原有社区插件故障在本轮范围之外。
- 私有安装与原生截图证据：开发树 `.runtime/deploy-record-controls`；最后文件与生产记录SHA对账在收口时复核。

## 归档展示补核

独审补充发现：仅返回前200条归档时，更旧的删除对象虽然清空选择，但没有产品内恢复入口。已取消删除区行数裁剪，所有已解析归档均有恢复菜单；覆盖202条归档且最旧记录可见/恢复的集成用例。规模化分页以后另行设计，不以静默截断替代可恢复性。实际 Client + Host 的202条合成归档浏览器验收通过：202个恢复入口，最旧对象恢复后选中且DOCX渲染，错误0。补修后全套299/299、安装版Host24/24及完整构建复验通过，固定部署已切换到 `3610bfbeb01c336146fb45163875b03d2d85dc79`：54文件一致，原生页面/缺失提示/Word预览再验通过，8条记录及其他依赖/config/workspace仍不变。

## 推送门禁环境

全仓 pre-push 首次及隔离复跑因其他 PDF 插件的固定 pypdf6.10.0 与系统6.9.2 不匹配而失败，未绕门。已定位本任务既有 `.runtime/test-python` 的6.10.0，仅为推送测试进程选择该解释器，不安装新依赖、不改系统包或产品配置；`3610bfbeb01c336146fb45163875b03d2d85dc79` 的完整pre-push干净树全套首跑通过，safe-push退出0且远端ref读回匹配；首失败日志保留。
