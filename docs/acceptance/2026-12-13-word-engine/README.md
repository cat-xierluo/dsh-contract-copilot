# 浏览器内 Word 引擎接入验收

2026-12-13 · CC-DSH-015-B。目标是把文档区从「本机 Word 排版后导出的页面图」换成由框架直接渲染的 Word 版式，正文可选字、可定位。选型见[复评记录](../../research/2026-12-13-react-docx-evaluation.md)。

## 接入形态

- `scripts/build-word-engine.mjs` 用 esbuild 把 `@extend-ai/react-docx` 的 vanilla 入口打成自包含 ESM。发布包里的 `index.js` 含裸模块名（`react`、`fast-png`、自身的 `/internal`），浏览器无法直接 import，必须在构建期解析。
- 输出 `lib/word-engine/`：`index.js` 2.98 MB（gzip 557 KB）、`docx_wasm_bg.wasm` 15.35 MB、`docx-import-worker.js`、9 个字体与共享分块、两份许可文件，`manifest.json` 记录字节数与 SHA-256。
- Host 按构建清单为每个引擎文件注册一条**精确** `GET` 路由（`/api/contract-copilot.engine/<file>`），返回 ETag 与 `private, no-cache`。官方 `fetch.register` 只接受精确路径：带尾斜杠的前缀会让 `assertFetchRoute` 抛错，并把同一作用域内所有 `/api` 路由一起带崩。
- 客户端用变量说明符动态 `import()`，引擎不进入工作台首屏包；默认文档视图走引擎，失败时提供页面图与连续阅读两个回落入口。

## 路由与引擎端到端

`scripts/verify-review-015-engine-route.mjs` 在回环端口挂载真实的 `wordEngineAssetResponse`，用无头 Chrome 执行：

| 步骤 | 结果 |
| --- | --- |
| `import('/api/contract-copilot.engine/index.js')` | 成功，导出 6 项 |
| `setWasmSource(...)` 与 WASM 拉取 | 200，无失败请求 |
| `parseDocxForViewer(bytes)` | 返回 `model`、`package`、`timings` |
| `createDocxViewer(file, …)` 挂载 | 3 页、6 处修订、选中 10 字符 |
| 用第一单正式修订稿复跑 | 1 页、1 条批注锚点、8 处修订、选中 10 字符 |

样本为 `tests/fixtures/contract-review-012/reviewed.docx`（合成）与第一单已交付正式稿（合成）。

## 静态与单元

- `tests/word-engine-assets.spec.ts` 6 项：MIME、ETag 与 304、`..`／编码穿越拒绝、清单白名单、非 GET／HEAD 拒绝。
- 全量 `vitest run`（Node 24.14.0，2048 MiB 堆顶）：**28 套 501 项通过，0 失败**。

## 接入期反例

首版把引擎路由注册成 `/api/contract-copilot.engine/`（带尾斜杠的前缀）。官方 `fetch.register` 只接受精确路径，`assertFetchRoute` 抛错后整个 `inject` 作用域失败，插件原有的 `state`、`events`、下载等路由一并消失，日常 Desktop 表现为「工作台连接失败：HTTP 404」。改为按清单逐文件注册精确路由后恢复。这个反例同时解释了隔离 Profile 的 404，之前归因为缺桥接是错的。

## 未验

- 导入 worker 首版固定 `useWorker: false`，大稿主线程解析的阻塞阈值未测。
- 25 MB 引擎资源的首开耗时与缓存命中未测。
