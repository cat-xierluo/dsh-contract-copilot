# CC-DSH-012 B/C/D 候选回放（95d736dd）

2026-12-12。候选客户端 SHA-256 为 `95d736dd43583399a367e20c3e1c789b1d05b0df1423c0fb30fb679c50cbcfda`，两轮回放均确认 `runtimeEqualsDisk=true`，运行模块摘要 `6bab86520b319d80a1d5c8c655ead23ef31c3fbba317f6cfec7d514cb3823b76`。使用官方 DeepSeek Harness 0.2.2-rc.5、独立 DSH_HOME / Electron 用户数据 / 进程 HOME / sessions / workspace，模型适配器关闭。

## 结果

- warm：exit 0，证据 `warm.json`。1230 宽详情 Y=66.594、高=573.406；1000×820 与 1000×620 详情 Y=66.594，选择器高 33px；四类决定中心命中，无横向溢出。1159/1160、840/841 边界均无裁切或溢出，四类决定中心命中。批注打开后 `[data-review-comments]` 与 `[data-review-finding]` 同存，四个决定可见且可点；唯一标记将 R003 切到 R001。选中批注正文在 DOM 中出现 1 次，且不在按钮文本内重复。
- cold：exit 0，证据 `cold.json`。460×620 冷开先看文档，一次点击「复核」后条号、标题、等级和四个决定同屏；详情 Y=155.25、高=311.75，四个决定 Y=509/547，顶/中/底命中，无横向溢出。
- r8 旧基线保留在 `../012-a-baseline/`。上一轮 c111f12b 候选证据保留在 `../012-bcd-candidate-c111-replay1/`，已由本轮 95d736dd 取代。

## 未验证边界

- 记录、知识库、关闭按钮在截图中可见，但未逐项做键盘焦点和真实点击回放。
- 「未关联批注不切风险」没有专用未关联批注夹具，仍为 NOT_VERIFIED。
- 新增 report-only、partial、delivered、长标题记录已通过 Host `SessionStore` 读取校验；这四类记录的完整原生切换未在本轮回放中展开。

## 精确断点补充

`boundaries.json` 绑定同一 95d736dd 客户端。实际插件宽度 1159.5px 时风险目录不渲染、当前项选择器渲染；1160.5px 时风险目录出现（207px）、选择器消失。两侧工具条高 45/44px、`horizontalClip=0`，详情 Y=66.594。打开「阅读」后，Word 版式、下载 Word、原版大小、文字版中心命中，工作台无横向溢出。截图见 `exact-boundary-*.png`、`reader-more-open.png`。
