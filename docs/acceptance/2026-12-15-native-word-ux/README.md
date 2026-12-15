# CC-DSH-016 原生 Word 三栏验收

2026-12-15，在官方 `DeepSeek Harness 0.2.2-rc.5` 的隔离 Desktop 与回环浏览器中验收。所有记录、邮件标签和合同均为合成材料；没有修改常用 Profile、真实客户材料或外部 Python Skill。

## 结论

| 运行面 | 结果 | 证据 |
| --- | --- | --- |
| 原生 Desktop，浅色 | 30/30 PASS，页面与控制台错误均为 0 | [light.json](native-light.json)、[宽窗](wide.png)、[页边批注全文](wide-comment.png) |
| 原生 Desktop，深色 | 30/30 PASS，页面与控制台错误均为 0 | [dark.json](native-dark.json)、[宽窗](dark-wide.png)、[窄窗批注](dark-narrow-comments.png) |
| 浏览器：真实 Host、实际客户端构建、实际 DOCX 引擎 | 30/30 PASS，页面与控制台错误均为 0 | [browser.json](browser.json) |
| 全量测试，Node 24.14.0，单 runner，2048 MiB | 30 套通过、1 套既有跳过；518 项通过、1 项既有跳过 | 见下方命令 |
| DSH 机械检查 | 0 FAIL / 5 WARN / 14 NOT_VERIFIED | harness 根未提供，平台声明对账保持未验 |

三份 30/30 回执绑定同一工件：

- `lib/client.js`：`25f1ab4d58ccf901798a04d0169fea3dcc8cf4f0d6ee73ad6d107dfcac1c15f1`
- `lib/host-api.js`：`f1627d6e7e233e6682d3f80d0272543dc47c166f1758ac9b5064c49aa4d89cae`
- `lib/word-engine/index.js`：`b8575e2412af75e33ead1ea0b24330a31c35af12edf3366af17316bec3304431`
- `lib/word-engine/docx_wasm_bg.wasm`：`7cb0eb90e5995e03b2b218907ca4cf5c074038bc8d0eaf2f78fabe7ecc755f0a`

回执中的 `head=64c3ed31…` 是开发基线，`dirty=true` 如实表示验收时实现尚未提交；不能把它解释为干净提交的证明。提交后的干净候选重建需另行核对同一组摘要。

**提交后核对已完成。** 产品提交为 `e6f9f2f8544f91bd4b20ddcf35b893baa998bc31`。从该提交的干净工作树执行完整 `pnpm run build`，退出 0；四项工件摘要与上述三份回执逐项相同，构建后 `git status --porcelain` 为空。该核对把原有运行回执与固定产品提交连接起来，没有把开发期 `dirty=true` 回执改写成新运行证据。

原生回执使用 `cc-016-native-v1` 并分别写入 `light.json`／`dark.json`。浏览器入口使用 `cc-016-browser-v1` 并写入 `browser.json`，与归档文件一致。

独立复审 `cc016_final_review` 已对最终差异、三份回执和左右方向键反例给出 **ACCEPT**。

原始回执的 `screenshots` 保留各轮运行时的同名文件映射；仓内深色图以 `dark-` 前缀区分，浏览器轮图片未另行归档。阅读代表图请使用本页表格链接，不把 JSON 同名指针当作跨轮图片索引。

## 实际覆盖

- 1400 CSS px：左侧记录、中间 Word、右侧判断同时常驻；记录向右拖动加宽，右栏向左拖动加宽，中栏相应收缩。右栏 `ArrowLeft` 使右栏变宽、`ArrowRight` 使右栏变窄，同时核对中栏反向变化；双击复位、`230/360px` 本机偏好和真实像素读屏值均通过。
- 1290px：右栏已拖宽后继续缩放，文档滚动区实测 `clientWidth=596`、几何宽度 `601px`，仍保留四张页边批注；同档缩放没有回到窄窗降级。
- 1000px：记录收为抽屉，文档和右栏保持可操作，四张批注仍在页边；打开抽屉再选记录能返回文档，无横向溢出。
- 460×620px：默认文档页签，点击「批注」切到实际复核区。批注全文可读，仅打开目录不会锁定四项决定；文档／复核往返保留所选批注，并滚入可见范围。
- 正文真实拖选得到合同文字；页边批注选中后就地展开全文，可以收起和重开。界面没有「连续阅读」「文字版」「核对分页」或第二套阅读器。
- 亮暗两套原生检查均覆盖上述流程，无未捕获异常、控制台错误或工作台横向溢出。

## 首个失败与修复

[native-width-diagnosis.json](native-width-diagnosis.json) 保留修复前的 29/30：1290px 时文档滚动区 `clientWidth=596`，几何宽度为 `601px`。引擎用 `clientWidth` 判定页边空间，工作台却按几何宽度做预算，导致同档缩放后误关页边批注。两边统一使用 `getBoundingClientRect().width`，并把文档最小预算与同一个 600px 页边阈值绑定；复跑后亮暗均为 30/30。这不是增加等待或放宽 1px 阈值得到的通过。

更早一次 Electron `dyld mmap` 启动阻塞曾阻止原生验收，记录保留在当时的临时输出中。后续官方应用启动并完成上述亮暗矩阵，该启动问题不再作为当前阻塞，也不再写入新回执的 `notVerified`。

浏览器入口整理后的首轮为 `DRIVER_ERROR`、0 项检查：服务误用了只有默认样例、没有 `sample-a` 的隔离 sessions。修正 `CC_SESSIONS_DIR` 指向此前含合成 `sample-a` 的目录后重跑；首轮失败不计为产品失败，也不计为通过。

## 复跑

以下命令在插件根运行。原生与浏览器重验证必须从独立 Terminal 执行，不要挂在 Orca/Codex 进程树下。

```sh
node scripts/verify-review-016-native.mjs --output /private/tmp/cc016-light-<新目录>
node scripts/verify-review-016-native.mjs --output /private/tmp/cc016-dark-<新目录> --dark
```

浏览器入口先启动 `serve-record-preview.mjs`，再把实际回环地址传给驱动。`CC_SESSIONS_DIR` 可指向已有隔离会话；不使用常用数据目录。

```sh
node scripts/serve-record-preview.mjs /private/tmp/cc016-preview-<新目录> 57353
node scripts/verify-review-016-browser.mjs \
  --output /private/tmp/cc016-browser-<新目录> \
  --url http://127.0.0.1:57353
```

全量与机械检查：

```sh
NODE_OPTIONS=--max-old-space-size=2048 pnpm test
node ../../.claude/skills/dsh-plugin-dev/scripts/lint.mjs . \
  --client-source lib/client.js --client-source src/client --json
```

## 未验范围

- 常用 Desktop 尚未安装本候选；本记录只证明隔离 Profile 和回环浏览器。
- 本轮没有重新执行真实模型两单全链，也没有重跑多页长稿、复杂稿、减少动态效果及完整键盘矩阵。
- 分隔条复用支持触摸的共享 `Splitter`，本轮实际操作为鼠标和键盘，触摸拖动仍为 `NOT_VERIFIED`。
- 右栏 `aria-valuenow` 报告右栏真实宽度；按屏幕方向按 `ArrowRight` 会使该值减小。完整读屏体验未验，作为已登记的语义取舍保留。
- 旧 `contract-copilot.pages` Host 路由为旧客户端兼容保留，当前工作台不调用；不能把旧路由或旧验收脚本的存在解释为产品仍提供本机核版。
