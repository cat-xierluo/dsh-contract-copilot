# 浏览器内 Word 版式引擎复评

2026-12-13 · CC-DSH-015A。014 把默认视图换成「本机 Word 排版后导出的页面图」，版式接近 Word，但正文是位图：不能选字、不能搜索、不能把风险项绑到真实文本节点。用户要求改为由框架本身渲染 Office 文件，并在插件内保留原生 Word 的阅读与批注观感。本记录只回答选型与分工，接入与验收见 [CC-DSH-015](../../status/TASKS.md)。

## 结论

采用 [`@extend-ai/react-docx`](https://www.npmjs.com/package/@extend-ai/react-docx) 0.15.5（MIT）作为文档区的渲染引擎，替代 014 的页面图默认视图；本机 Word／LibreOffice 排版保留为精确核页入口，`docx-preview` 保留为连续阅读兜底。引擎只在打开文档时按需加载，不进入插件首屏包。

重新开启 012-E 选型的触发条件不是「要在正文接受或拒绝修订并写回 DOCX」，而是 014 的页面图无法满足可选中、可定位、可搜索这三项阅读基本要求。本轮仍只做只读审阅，不引入引擎自带的接受／拒绝与写回。

## 候选比较

| 候选 | 许可 | 体积 | 本轮判断 |
| --- | --- | --- | --- |
| `@extend-ai/react-docx` 0.15.5 | MIT | JS 2.88 MB、WASM 15.35 MB（原始）、导入 worker 28.7 KB | 采用。React 组件、真分页、修订与批注均为 DOM，卡面可自定义 |
| `superdoc` 2.39.0 | AGPL-3.0；`@superdoc/docx-engine` 0.38.0 为专有许可 | 包 14.1 MB，引擎另计 | 不采用。商用分发需单独授权，与 012-E 结论一致 |
| `docx-preview` 0.4.0 | Apache-2.0 | 最小脚本约 75 KB | 保留为连续阅读。无真分页与页边批注，修订与批注渲染仍是实验特性 |
| `ooxml-pages` 0.4.0 | MIT | 2.5 MB | 不采用。能导出可选字 PDF，但不支持修订与批注 |
| `parchment` 3.0.0 | BSD-3 | 316 KB | 不采用。是 Quill 文档模型，不是 DOCX 引擎 |
| ONLYOFFICE / Collabora | 各自服务许可 | 需独立文档服务 | 不采用。超出单插件范围，文件访问与运行边界另议 |

## 原型实测

隔离目录 `/private/tmp/cc014-react-docx-proto`，Vite 7.3.8 + React 18.3.1 + 无头 Chrome。输入为第一单已交付的正式修订稿（SHA-256 `a8dc4ba9d3dcfb5cba99931c17fec51039340f054b97ffddbe75f41f7978b068`），含 4 条 Word 批注、5 处插入、3 处删除；长稿由 `tests/fixtures/contract-review-012/source.docx` 正文重复并插入分页符扩成。

| 观察项 | 结果 |
| --- | --- |
| 批注解析 | 4 条批注全部读出，含作者、日期、正文与锚定原文 |
| 文本可选 | 选中 12 个字符，`getSelection().toString()` 返回原文，无位图 |
| 修订 DOM | 插入与删除是带 `data-docx-tracked-change` 与 `data-docx-tracked-change-id` 的 `span`，不是 `ins`／`del` 元素 |
| 批注锚点 | 正文锚点带 `data-docx-comment-id`，可直接由风险项定位到条款 |
| 卡面自定义 | `renderCommentCard` 与 `renderTrackedChangeCard` 均生效；只读下可隐藏引擎自带的接受／拒绝 |
| 分页 | 25 页合成长稿 `editor.totalPages=25`，虚拟化只挂载 3 页，首开约 0.5 s |
| 外部请求 | 0 |
| 控制台错误 | 0 |

证据：[宽窗自定义批注卡](../acceptance/2026-12-13-react-docx-proto/wide-custom-cards.png)、[460px 窄窗](../acceptance/2026-12-13-react-docx-proto/narrow-460-zoom80.png)、[原始读数](../acceptance/2026-12-13-react-docx-proto/probe.json)。

## 窄窗与资源边界

| 条件 | 缩放 | 结果 |
| --- | ---: | --- |
| 1440px，含页边批注 | 100% | 纸面 1053×1363，批注栏 300px，阅读正常 |
| 460px，含页边批注 | 41% | 纸面 336px，字高不足，批注卡在视口外 |
| 460px，关闭页边批注 | 56% | 纸面 460px，仍偏小 |
| 460px，固定 80% | 80% | 纸面 653px，需要宿主提供横向滚动 |

引擎的页边栏固定在纸面右侧，没有左置或浮层选项；自身也不提供横向滚动。因此窄窗必须关闭引擎页边栏，把批注交给插件自己的分区，并给容器 `overflow-x: auto`。

Vite 开发态的导入 worker 起不来，`useWorker: false` 改走主线程后正常。生产接入需要给 `docx-import-worker.js` 与 `docx_wasm_bg.wasm` 提供同源静态路由，或固定主线程解析并接受大稿阻塞输入。

## 批注与复核区的分工

冲突来自两处都在展示「批注列表」。按阅读与判断分开：

- **文档区只负责读和定位。** 纸面保留行内修订，页边只放紧凑批注卡：作者、两到三行摘要、决定徽标。卡面由插件渲染，和右栏同一套视觉。
- **右栏只负责判断。** 只显示当前选中风险项的依据、改法、四类决定、案内追问与内部备注，不再重复整份批注列表；未选中时显示队列摘要和「下一项」。
- **双向同步。** 点页边卡选中右栏对应风险；点右栏风险滚到 `data-docx-comment-id` 锚点并高亮。修订与批注的关联按同一段落与同一 `tracked-change-id` 核对，无法唯一对应时保留当前选择，不猜测。
- **决定只走审批门。** 只读模式不显示引擎的接受／拒绝；逐项批准仍按 Q37 执行，正式稿照批准结果重新生成。

## 何时重新评估

引擎在真实 DSH 内嵌中不能稳定加载 WASM／worker，或长稿分页与实际 Word 相差一页以上且无法用核页入口解释时，退回「页面图 + 连续阅读」组合。若产品改为在正文直接接受修订并写回 DOCX，需另做修订往返、批注身份与授权验证。
