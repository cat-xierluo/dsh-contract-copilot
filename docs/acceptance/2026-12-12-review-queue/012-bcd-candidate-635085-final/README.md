# 012 B/C/D 最终工件回放

2026-12-12，官方隔离 Desktop 0.2.2-rc.5，独立 Terminal 串行。client SHA-256 `635085a7a4e227f0a5458b0ba50690911badccbcb19d11f39f29e1b8ce183f55`，Host `host-api.js` SHA-256 `0ee2e4c5f4b5fc3151180b83b639cb1ae6b26f92f47d179c2eccfe76661dbaed`；两轮通过证据均核对 served=disk。

`layout.json`：841/1000px 右栏选择器宽分别为 226.125/246.125px，短条号和长条款选项可识别；460px 在复核中打开稿件与设置、看到修订稿和意见书入口、返回同一 R001 后一次切文档，只有一个批注按钮。宽窗 Escape 关闭阅读菜单、焦点返回且工作台仍打开。截图为 `final-layout-841.png`、`final-layout-1000.png`、`final-layout-460-document.png`。

`core.json`：真实 DOCX 风险 R002→R003→R001→R003 正反向；点击付款标记定位 R002、四决定同存并选中仅批注；第八条原文高亮和返回、知识库往返、460px 暗色与 reduced-motion 通过。截图为 `core-d-dark-narrow.png`。上述两轮退出码均为 0。

`comments-failed.json`：同段/外部批注变体在 GUI 等待文档时超时，页面报告无法读取 DOCX；没有进入批注交互。本轮 GUI **未验证**该变体，不将更早版本结果扩大到最终工件。后续需排查隔离数据与请求后复跑；失败记录保留。1230、1000×620 的最终工件独立截图、真实模型和日常 Profile 亦未在本轮验收。三轮调试监听均已退出。
