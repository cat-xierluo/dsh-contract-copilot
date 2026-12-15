# CC-DSH-012 B–D 核心 smoke（955092d8）

2026-12-12。业务候选 client SHA-256 `955092d8d26fc8f445907ab7ef246ef9bb44bca74dcf69aad915f5816ff7b815`，Host `lib/host-api.js` SHA-256 `0ee2e4c5f4b5fc3151180b83b639cb1ae6b26f92f47d179c2eccfe76661dbaed`。实际下发模块与磁盘 `runtimeEqualsDisk=true`，运行模块摘要 `fae63a4999cdc21463be532fdce344c00a673593099e8af142a607b1b9d90b2d`。官方 DeepSeek Harness 0.2.2-rc.5，独立 DSH_HOME / Electron 用户数据 / 进程 HOME / sessions / workspace，模型适配器关闭。

## 真实 GUI 通过项

- R002 付款 → R003 保密 → R001 验收 → R003 保密：条号、标题、等级逐项正确。
- 点击付款段落批注后原地切到 R002；批注区可见，四个决定全部可见且可点；选择「仅批注」后 `aria-pressed=true` 唯一。
- 切回 R003 核对原文后 `.cc-comment-flash=1`；返回审查项仍为第 8 条保密。
- 知识库返回后详情 Y=66.594、无溢出，四个决定中心命中。
- 460×620 暗色 + reduced motion：详情 Y=155.25、无溢出，四个决定中心命中；Tab 路径从逐项复核到来源、备注、追问和决定控件。

证据：`core.json`、`core-d-dark-narrow.png`。

## 未验证边界

- 同段两条批注、重复批注、错版、同段无关修改、未落痕、外部未关联批注、旧响应迟到未做真实 GUI 破坏性矩阵；现有定位纯函数有既有测试，但本轮未新增这些反例的 GUI 证据。
- 长引用、零依据、多来源、展开追问的知识库返回矩阵未在本轮核心 smoke 中展开。
- 键盘证据是实际 Tab 焦点路径，未断言完整无鼠标操作完成所有功能。
