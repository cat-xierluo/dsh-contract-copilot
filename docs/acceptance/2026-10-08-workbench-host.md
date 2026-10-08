# 2026-10-08 工作台打开失败：v0.4.2 修复候选

任务：[CC-DSH-004](../../status/TASKS.md)。结论：代码切片及隔离真实宿主验证通过，候选尚未部署，修复后 Desktop 页面与完整业务链 **NOT_VERIFIED**。

## 现场与根因

- 实际宿主：DSH Desktop 2.0.15，内嵌 DSH 0.1.7-rc.2 / Cordis 4.0.4。
- 2026-10-08 15:24:48.745 的 Host error log 出现 `[contract-copilot] Error: cannot get property "webServer" without inject`，调用链为官方 Connection.register（安装版 `lib/index.js:656`）→ caller owner.webServer → 插件 registerHostApi。只读检查未触碰 profile 配置或客户数据。
- 实际加载路径是旧独立项目 `legal-dsh-plugin/dsh-contract-copilot/lib/host-api.js`，package 0.3.0；当前权威仓基准源码为 0.4.1。更新本仓并不会自动更新该目录或重载宿主。
- 在原 Desktop 通过侧栏打开工作台，原生界面显示 `工作台连接失败：transport failure for /contract-copilot/state: HTTP 405`。随后关闭工作台。未运行合同审查、未保留含私人聊天的截图。
- 在隔离实例使用安装版真实服务，原基准 Host 工件复现同一缺 inject 错误，见 [negative-control.json](2026-10-08-workbench-host/negative-control.json)。该历史负控只测试服务激活，不测试鉴权；当时 JSON 的 auth 字段描述驱动采用的机制，不能作为鉴权通过证据。
- 仅增加双依赖后，通用 `connection.rpc.handle` 在该实际版本仍报同错。Cordis service shadowing 使此路径的 owner 不能保留调用者 WebServer 依赖作用域。采用官方精确 Fetch 路由，决策见 [DECISIONS Q49](../DECISIONS.md)。

## 修复边界

1. Host 在 `connection`、`webServer` 同时可用时，注册十个 `/api/contract-copilot.<endpoint>` POST 路由及原 SSE/下载路由；调用方明确持有每个 disposer。没有 WebServer 时不建立 Web 数据面。
2. Client 同步改用官方 Connection RPC 客户端的 `/api` 通道与具名 method。Host 使用官方 `clientRequestSchema`、`RpcId` 与 server-response 信封，精确检查路由与 method 一致，畸形信封保留 gateway/bad-request 返回格式。
3. 请求仍经过官方 Host/Origin fence 和签名 Cookie 鉴权。未增加私有 HTTP 服务、通用 `/api` 拦截器或鉴权豁免。
4. Connection 因运行时 schema 导入移为正式 dependency，仍钉定 0.1.7-rc.2；锁文件只调整 importer 的 dependency 分类，未升级无关包。版本为 0.4.2 候选。

七工具、业务 RPC 分派、律师批准与 plan hash 门、Python、SuitAgent 桥均未改。CC-DSH-002 的跨 Agent 进度注入与命令生命周期缺口继续保留。

## 验证证据

基准 OID：`aa2b7245363dcced74824bc654f032b48d3b1869`。开发与验证均在独立 `contract-page-repair` worktree；原始本地候选 `bf62b16ad1b8220bc8fe2b4bbdf0045e9f9c7c30` 保留在 `fix/contract-workbench-host-017rc2`。发表分支为 `fix/contract-workbench-reviewed`，仅将文档/日志中的本机 home 绝对路径替换为 `$HOME`，验证结果和产品工件不变。主目录、旧安装目录与生产配置没有采用本轮变更。源码与构建工件哈希见 [artifacts.json](2026-10-08-workbench-host/artifacts.json)。

| 验证层 | 实测结果 | 证据 |
|---|---|---|
| scoped 单元/模拟 | 3 个 spec，70/70，退出 0 | [tests.txt](2026-10-08-workbench-host/tests.txt) |
| Host/Client typecheck + build | 退出 0，client bundle 535.50 kB | [build.txt](2026-10-08-workbench-host/build.txt) |
| 真实安装版服务隔离消费者 | 17/17，退出 0 | [host.json](2026-10-08-workbench-host/host.json) |
| 匹配 harness 源码 lint | 0 FAIL / 3 WARN / 0 NOT_VERIFIED，退出 0 | [lint.txt](2026-10-08-workbench-host/lint.txt) |
| 独立审查 | ACCEPT_WITH_LIMITS，零阻断项；独立重跑最终 17/17 | 本节下方 reviewer 回执 |
| 修复后的 Desktop 实际装载/界面 | NOT_VERIFIED | 尚未部署候选 |
| 模型、完整审查/修订交付链 | NOT_VERIFIED | 本轮未调用模型或 Python 审查 |

真实服务驱动直接导入 `/Applications/DSH Desktop.app/Contents/Resources/app/node_modules` 的 Cordis/Connection/WebServer，版本和 SHA-256 见 host.json。仅 credentials provider 使用内存合成存储，Cookie 的生成、签名校验和 Origin 限制均由官方 Connection 执行。端口由 localhost 动态分配，合成 SessionStore 与下载文件在驱动自建临时目录，finally 释放 Context 并删除自己的目录。

17 项覆盖：缺服务时等待、Connection 单独存在无路由且无激活错误、官方 Cookie 交换、RPC 未认证 401 / 外域 403、真实 HTTP state 与 rpcId、下载合成字节一致及未认证拒绝、SSE 初始 snapshot 和状态变化事件、WebServer 撤回清理、再次提供无重复路由、插件卸载清理 RPC/下载以及无激活/清理错误。下载 fixture 只是命名为 `.docx` 的合成字节，不是 Word 渲染验收；SSE 在本驱动撤回服务前已取消，**既有 SSE 流在插件卸载时是否关闭仍 NOT_VERIFIED**。

独立 reviewer `/root/contract_review` 只读检查完整产品/测试/依赖差异和官方 Host/Client 载体，初版 15 项及增强版 17 项均独立执行退出 0。最终绑定 `lib/host-api.js` SHA-256：`9396c4c75bbb1c7884f7377373940f7afa9b40521a042746444d541c87c552f4`。畸形信封、method 固定、分帧 SSE 读取与 caller disposer 所有权复核通过；未将该结论扩大为整个插件已验收。

lint 警告人工处置：bare builtins 位于 JSZip Node-stream lazy 调用链，入口为 try/catch 特征探测，DSH 浏览器缺 Node stream 时捕获并禁用 nodestream，独审核查通过。Reviewer 还在 browser-shaped Node VM（window=self、不提供 process、只允许 React 模块，stream 导入故意抛错）消费实际 client factory，退出 0 并导出 apply/inject；这只是模拟工件消费，不能代表 DOM/apply/真实 Desktop。现有 CJK 文案和历史 DECISIONS 中旧平台模块说明保留，属于后续文案治理/历史时点说明。首次 lint 输入曾指向缺文件的旧临时源码目录，报告见 [lint-incomplete-source.txt](2026-10-08-workbench-host/lint-incomplete-source.txt)，不能用作验收。最终改用官方本地仓的匹配 OID `477b4f420553e8a52c2fbccc464d7561b239c443`，在开发树 `.runtime/harness-lint` 做独立只读 sparse checkout 后重跑。

复跑命令（插件根；lint 命令在 dsh-plugins 根）：

```sh
NODE_OPTIONS=--max-old-space-size=2048 pnpm run build
NODE_OPTIONS=--max-old-space-size=2048 node node_modules/vitest/vitest.mjs run tests/host-api.spec.ts tests/workbench-client.spec.ts tests/plan-review.spec.ts --bail 1
NODE_OPTIONS=--max-old-space-size=2048 node scripts/verify-workbench-host.mjs '/Applications/DSH Desktop.app/Contents/Resources/app/node_modules'
# <skill-root> 为当前 dsh-plugin-dev 的真实安装目录
NODE_OPTIONS=--max-old-space-size=2048 node '<skill-root>/scripts/lint.mjs' plugins/dsh-contract-copilot --harness-root .runtime/harness-lint --json
```

冻结锁文件离线安装命令已退出 0：`CI=true pnpm install --frozen-lockfile --ignore-scripts --offline --config.package-lock=true`。未运行全量插件测试、pre-push 或云 CI；当前未推送。

## 授权后的部署与页面复验

1. 将本候选按项目既有流程经 PR 集成到权威 main；不把临时开发树设为长期生产入口，不直接覆盖派发镜像。实际推送、合并和生产安装各按既有授权结算。
2. 通过当前安装版官方插件入口核对 web profile 已登记 package/旧目录与 plugin id。保留既有 `skillRoot`、`sessionsDir` 及配置，不删除业务数据；用权威 main 构建的候选更新安装映射，确认只保留一个 contract-copilot 实例。不能仅在工作树 build 后宣称安装已更新。
3. 在用户允许的时点重启 DSH Desktop（Host/Client 工件不热加载）。只用合成材料打开侧栏工作台，确认真实加载 0.4.2、Host 无本轮依赖报错、state/SSE/下载无 405，并检查实际页面交互。
4. 若需完整分析、批准、修订交付、跨 Agent/重连/恢复验收，继续 CC-DSH-002；缺陷不能以本轮 17 项运输层检查替代业务验收。

本轮没有修改其他同时报错的社区插件，也未将其错误归于合同插件。生产更新及重启需用户明确授权，参见根 AGENTS.md 的安装边界。
