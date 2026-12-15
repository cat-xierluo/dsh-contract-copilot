# CC-DSH-013 · 本地候选终验记录

2026-12-13。候选为 `0.6.0`，客户端 `lib/client.js` SHA-256 `d5f6d2970c95f87371a759e42e9b69bc5734f5b372e2374d8f236403a92c362a`，Host `lib/host-api.js` `fbb6363a44844a43b67ceda3837f1c7efa4de8d62804a8c023393ba77ee3e3fe`。运行使用官方 `DeepSeek Harness.app` `0.2.2-rc.5`，`app.asar` `6f019878f523428f452957dbaad601c6468051df4093eda8af751ec65226f88e`。本记录只覆盖隔离候选，不代表常用 Profile 已采用。

## A–F 结果

| 卡 | 结果 | 证据 |
| --- | --- | --- |
| A 案内备注与桥接口 | 真实双插件模块回案 `PASS`；桥面、manifest 与回案快照不含内部备注和材料 | [桥回执](../013-bridge-runtime.json)、[说明](../013-bridge.md) |
| B 验收可信度与对照基准 | 同宽基线、四档与证据门可复跑 | [布局回执](layout-baseline.json) |
| C 文档可读性与批注 | 四档、599/600/601、键盘、复杂稿、初读/候审/交付默认稿通过 | [布局回执](layout-baseline.json)、[1000 短窗](1000x620-comment.png)、[460 复核](460x620-comment-review.png)、[阶段 1000](stages-1000x620.png)、[阶段 460](stages-460x620.png) |
| D 双实例、冷重启与切案 | 同 ID 双实例 own/cross 读写、冷重启字节不变、旧 Host 拒绝、窄窗四决定通过；切案恢复未保存输入、删除/恢复通过 | [D1 回执](../013-d1-native/summary.json)、[布局回执](layout-baseline.json) |
| E 经验质量 | 两条既有口径逐条核对、换版清确认、过期拒绝、三态保留、知识库往返 13 项通过 | [Desktop 回执](../013-e-experience/experience.json)、[说明](../013-e-experience.md) |
| F 材料、依据、下一单与正式文书 | normal/retry/reconnect 均 `PASS`；第二单页面逐项依据、三类材料、冻结口径通过；真实模型单变量对照 `PASS` | [normal](../013-f-final/normal-summary.json)、[retry](../013-f-final/retry-summary.json)、[reconnect](../013-f-final/reconnect-summary.json)、[真实模型](../013-f-final/real-model.json)、[说明](../013-f-rules.md) |

## 真实模型对照边界

`verify-review-013-real-model.mjs` 直接调用本机已配置的模型通道（`group/glm-5.3-flash`），使用插件 `buildAnalysisPrompt` 生成的分析提示。同一合同、同一材料、同一设置，只改变是否选用冻结客户口径：

- 选用时，输出引用 `rule-acceptance@1`，并引用本轮材料。
- 未选用时，输出不引用该口径。
- 两次输出不同。

该结果证明模型在给定提示下使用冻结口径，不经过 DSH Agent、工具调用、Host 落盘或 Word 出件，不能扩大为完整模型质量结论。合成合同与合成口径，不含真实客户材料。

## 构建与回归

最终候选构建、Host/Client 类型检查通过。Node `24.14.0`、独立 Terminal、单 runner、2048 MiB 堆顶下，Vitest **27 套 487 项，0 失败**；独立复核环境记为 482 通过、5 跳过。桥接实际文件系统回归、`verify-handoff-real-fs`、gate/flow 11 项自测均退出 0。首轮全量暴露了 E 卡片在“没有可比较规则”时误用新版本提示，以及 Vitest 误收集 `scripts/*.test.mjs`；两处已修正后复跑通过。

独立 reviewer `cc013_final_review` 对当前候选给出 **ACCEPT_WITH_LIMITS**：未发现阻断缺陷；A 桥面不扩展批准能力且内部备注/材料被排除，E 的 Host 写锁仍精确比对已核对规则，F 冻结口径绑定成立，SuitAgent 仅对 `ENOENT` 逐级回退并保留符号链接越界拒绝。复审提出的“桥回执应绑定最终客户端”“真实模型默认模型应与通过证据一致”已在本次收口中处理；复杂稿失败注入与键盘 Tab 遍历的边界保留在下方。

## 复跑

在独立 Terminal、Node `24.14.0`、`NODE_OPTIONS=--max-old-space-size=2048` 下，从插件根目录执行：

```sh
node scripts/verify-review-013-layout.mjs --output /private/tmp/<新目录> \
  --check-reading --check-journey --check-keyboard --check-lifecycle --check-complex
CC_F_SKILL_ROOT='<合同 Skill 根>' node scripts/verify-review-013-d1.mjs --output /private/tmp/<新目录>
node scripts/verify-review-013-gate.mjs --run "$PWD" --output /private/tmp/<新目录> \
  --mode normal --client-sha256 d5f6d2970c95f87371a759e42e9b69bc5734f5b372e2374d8f236403a92c362a \
  --host-sha256 fbb6363a44844a43b67ceda3837f1c7efa4de8d62804a8c023393ba77ee3e3fe
node scripts/verify-review-013-real-model.mjs /private/tmp/<新文件>.json
```

## 仍未覆盖

- SuitAgent 生产 `index.mjs` 的 DSH `ctx.get` 接线、真实双插件页面回案与 `methodVersion` 运行时回执。
- 常用 Desktop Profile 的安装、原生系统文件选择器、真实业务资料和真实客户模型质量。
- 大规模规则库下的语义筛选质量；E 只证明给定样例与界面确认路径。
- F 驱动 `notVerified` 中沿用的“真实模型质量/逐项引用/真实 Host 重启”已分别由本记录的真实模型、页面依据和 D1 覆盖；原生文件选择器仍未验。
- 013-G 独立复审已回执 `ACCEPT_WITH_LIMITS`，复审人 `cc013_final_review`；本记录不是实现者自签。
- 复杂稿失败分支通过页内 `fetch` 替身注入，证明 WordPane 回退与重试，不等价于真实网络/下载路由故障；460px 未重复失败分支。
- 键盘焦点通过 Tab 建立键盘态后程序化聚焦，证明焦点环与决定操作，不等价于完整 Tab 遍历。
