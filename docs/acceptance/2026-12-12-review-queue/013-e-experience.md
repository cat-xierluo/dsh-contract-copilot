# CC-DSH-013-E · 审查经验质量补测

2026-12-13。基准 `c56cfc10afb0d4f769481fb03a8a33be162d0c5e`。本轮只做有界验收和回归锁定，未改产品源码。

## 复跑

在插件根目录、Node 24.14.0 下执行：

```sh
NODE_OPTIONS=--max-old-space-size=2048 pnpm exec vitest run tests/review-experience.spec.ts --maxWorkers=1 --minWorkers=1 --no-file-parallelism
node scripts/verify-review-013-experience.mjs /private/tmp/cc013-e.json
```

第二条命令会先核对已编译 Host 工件中的分类与旧手工入口门禁，再核对已编译客户端中的来源、理由、退让、升级和逐条核对呈现，最后串行运行上述定向套件并写回 JSON。退出码 0 表示全部通过。

实际 Desktop 验收另用独立 Terminal 单任务执行：

```sh
node scripts/verify-review-013-experience-desktop.mjs --selftest
node scripts/verify-review-013-experience-desktop.mjs --run /private/tmp/cc013-e-desktop.json
```

Desktop 入口复用 `verify-review-012-a.py` 的官方 `0.2.2-rc.5` 隔离启动、夹具和退出清理，绑定 `delivered-fixture` 的已批准记录；预置同客户、同立场、同合同类型的两条活动规则，在页面中核对首选、退让、升级并逐条确认，改写一条规则的 revision 后重新打开并验证旧确认失效，再核仅本案、忽略和已保存三态及知识库往返。脚本把实际加载的客户端模块、四张截图、页面错误和 13 项检查写入 JSON。

## 2026-12-13 Desktop 通过

独立 Terminal 中官方 `0.2.2-rc.5` 隔离 Desktop 的 `PASS` 回执已归档：[experience.json](013-e-experience/experience.json)、[experience.log](013-e-experience/experience.log)。客户端 `d5f6d2970c95f87371a759e42e9b69bc5734f5b372e2374d8f236403a92c362a`，Host `fbb6363a44844a43b67ceda3837f1c7efa4de8d62804a8c023393ba77ee3e3fe`，`app.asar` `6f019878…`。13 项检查全部为 true，页面错误为空，失败项为空。

| 检查 | 实际结果 |
| --- | --- |
| 两条既有口径 | 逐条展开并完成首选、退让、升级核对；保存第一条经验 |
| 规则换版 | v1→v2 后旧确认清除；过期确认不能保存 |
| 三种处理 | 仅本案、忽略、已保存分别保留，已保存项不能被覆盖 |
| 往返 | 知识库与案件返回后保留来源、焦点和原阅读状态 |

截图：[规则核对](013-e-experience/013-e-rules-reviewed.png)、[换版清除确认](013-e-experience/013-e-revision-cleared.png)、[三态保留](013-e-experience/013-e-decisions-preserved.png)、[返回案件](013-e-experience/013-e-return-journey.png)。

## 结果

- 定向套件：54 项通过，0 失败。
- 12 条可重放分类样例全部符合预期：日期事实、临时让步、待核实、泛泛意见、仅本次、简单同意均不成常规口径；两条可复用要求保留，改一个条件后的反例也分别落入预期类别。
- 规则比较：同客户、同立场、同合同类型的两条活动规则逐一呈现首选、退让和升级；陈旧 revision 不能代替新版本完成确认，缺任一版本时写入被拒。
- 处理边界：仅本案与忽略分别持久保留；已保存规则不能再被当前候选改为忽略或仅本案。
- 手工入口：复制未筛选备注被拒，独立写出的规则仍可保存。
- 首轮静态验收客户端工件摘要：`ca79789e9b0894c5139679d98a4e108515a178c3aa956abb69298160242283b9`；Desktop 通过轮绑定上节的 `d5f6d297…`。
- 桌面验收静态自测：`--selftest` 退出 0，13 项检查有明确的 PASS/FAIL 正反例；独立 `node --test scripts/verify-review-013-experience-desktop.test.mjs` 退出 0。

## 边界

- 真实模型与大规模语义质量仍未验证；下一单选用由 013-F 验收。本次 Desktop 使用合成记录和隔离 Profile，不代表日常 Profile 已采用。
- 分类是文本启发式，样本通过不推断长期语义准确率；大量口径下的查对效率仍待真实库规模验证。
- 本轮已重建客户端并运行全量；最终候选证据由 013-G 汇总。
