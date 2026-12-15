# CC-DSH-012 B–D targeted 收口（6f0cbf61）

2026-12-12。候选包版本 0.6.0，client SHA-256 `6f0cbf61b33404a65a42835a318668b44f760f54e8b1b670ee618bde692d8d62`，Host `lib/host-api.js` SHA-256 `0ee2e4c5f4b5fc3151180b83b639cb1ae6b26f92f47d179c2eccfe76661dbaed`。运行模块与磁盘 `runtimeEqualsDisk=true`，模块摘要 `0f256875aa1870e09c14c52ee7c8f8df78047a5cad60d7abe824ba8e8f2c40d0`。独立 Terminal 单实例串行执行；官方 DeepSeek Harness 0.2.2-rc.5，独立 DSH_HOME / Electron 用户数据 / 进程 HOME / sessions / workspace，模型适配器关闭。

破坏性变体只生成在 `/private/tmp` 输出目录，`reviewed.docx` SHA-256 `df82121eea958030e97350402e527dbaa8c8ebfc8666a4035170ac338347875b`；入库基础夹具仍为 `cb305b17…3a22`。变体在验收段落加同段第二条合成批注，在项目范围段落加外部未关联合成批注。

## 实测结果

- 841×820 长名记录：工作台无横向溢出；阅读工具条宽 500px、高 45px、`horizontalClip=0`；当前条款、标题、等级可见；四个决定 Y=688/688/730/730，顶/中/底中心命中。截图 `long-title-841.png`。
- 同段批注：点击关联正文标记后 `relation=current`、当前风险 R001；共 5 条批注，「本段其他批注（1）」存在并可展开为 1 条；其他段分组保持折叠；四个决定全部可见。选中正文为验收批注原文。
- 外部未关联批注：点击项目范围段正文标记后 `relation=reading`，提示「批注阅读 · 未切换当前审查项」；选中文本为「外部未关联合成批注」，当前风险仍 R001，四个决定全部可见。
- 记录短 ID：打开审查记录后长名行显示 `记录 report-o…ture`，完整标题仍带 `report-only-fixture`，首尾段短 ID 不再丢失可辨识尾部。

机器回执见 `baseline.json`。`long-title-841.png` 记录 841px 布局；`comment-matrix-841.png` 记录外部批注为阅读态且四决定同存；`record-identity-841.png` 记录长名与首尾段短 ID。

## 边界

本卡只覆盖上述 targeted 反例；重复批注、错版、同段无关修改、未落痕、旧响应迟到以及长引用/零依据/多来源/展开追问完整矩阵未在本轮展开。
