# react-docx 引擎原型实测

2026-12-13 · CC-DSH-015A。隔离原型验证 `@extend-ai/react-docx` 0.15.5 能否在浏览器内直接渲染合同 DOCX，并保留修订、批注与可选文本。结论见[选型记录](../../research/2026-12-13-react-docx-evaluation.md)。

## 条件

- 原型目录 `/private/tmp/cc014-react-docx-proto`，Vite 7.3.8、React 18.3.1、无头 Chrome，设备像素比 2。
- 样本一：第一单已交付正式修订稿（SHA-256 `a8dc4ba9…`），4 条 Word 批注、5 处插入、3 处删除，取自常用 Desktop 的既有合成记录。
- 样本二：把 `tests/fixtures/contract-review-012/source.docx` 正文重复六次并插入分页符，得到 25 页长稿。
- 引擎配置：`mode="read-only"`、`revisionDisplay` 在行内与页边气泡间切换、`showComments`、自定义 `renderCommentCard` 与 `renderTrackedChangeCard`、`defaultZoom="fit-width"`、`useWorker: false`。

## 读数

| 项 | 样本一 | 样本二 |
| --- | --- | --- |
| 批注 | 4 条，含作者、日期、正文、锚定原文 | 0 |
| 可选文本 | 选中 12 字符，返回原文 | 同左 |
| 修订标记 | `span[data-docx-tracked-change]`，插入下划线、删除删除线 | 无 |
| 批注锚点 | `data-docx-comment-id` | 无 |
| 总页数 | 1 | 25 |
| 挂载页数 | 1 | 3（虚拟化） |
| 首开耗时 | 约 1.2 s | 约 0.5 s |
| 外部请求 / 控制台错误 | 0 / 0 | 0 / 0 |

窄窗 460px：含页边批注时缩放 41%，纸面 336px，批注卡落在视口外；关闭页边批注后 56%，纸面 460px；固定 80% 时纸面 653px，需要宿主横向滚动。

## 文件

- `probe.json`：三档窗宽的完整 DOM 读数，含批注 ID、缩放、滚动容器与请求清单。
- `wide-custom-cards.png`：1440px，行内修订 + 插件自绘的紧凑批注卡，未显示引擎的接受／拒绝。
- `narrow-460-zoom80.png`：460px，80% 缩放、关闭页边批注后的纸面。

## 复跑

```sh
cd /private/tmp/cc014-react-docx-proto
pnpm install --ignore-scripts
pnpm dev
# 另一个终端
node drive.mjs     # 三档窗宽与交互读数
node pages.mjs     # 多页与总页数
```

## 边界

原型只验证独立浏览器中的渲染与交互，未接入 DSH 插件包，未验证生产静态资源路由、真实 Desktop、真实 Word 分页一致性和 DOCX 写回。Vite 开发态的导入 worker 启动失败，原型改用主线程解析。
