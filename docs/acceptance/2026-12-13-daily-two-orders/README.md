# 2026-12-13 常用 Desktop 两单全链验收

按用户要求，把 0.6.0 候选同步到常用 `desktop` Profile，只用之前的两份合成软件采购合同，从初读走到正式交付。日常 Desktop 为官方 `DeepSeek Harness 0.2.2-rc.5`，合成材料不含客户数据。

## 安装

- 候选提交 `97214b7808a1b55f0d099970fa010ed19f07d594`，发布目录 `dsh-plugin-releases/dsh-contract-copilot/0.6.0-97214b78`。
- `lib/client.js` `c2cc572f092240d151e562ac0a38d24ab56fbe944f23a38d08f9ec7a62511e2d`；`lib/agent-coordinator.js` `862026a50604bfbe3368a9138bbadc07552d3e1ba6c711f14c92054c1f432e10`；`lib/tools/analyze.js` `3cdf24533b0f81637619f5c7beb5957e05b63fd28dae7b034dd37379f8d6a188`。
- 常用 Profile 只改合同插件链接及 `package.json`、`pnpm-lock.yaml` 对应记录；其余 11 个 scoped 链接与 bundles 逐项不变。安装回执见 `/private/tmp/cc013-daily4-20261213/installation.json`。
- 未推送、未建 PR、未同步镜像；常用实例为本次重启后的新进程，Host 指向 `~/.dsh/profiles/desktop`。

## 两单结果

| 项 | 第一单 | 第二单 |
| --- | --- | --- |
| 源文件 SHA-256 | `59262d91820ad7ed9a0bdbc2798ede9f148fe040189af8a1451d788f9e0b6411` | `11ba07bc691bf3024183f484c9782a3df5a8f9778b394ed2d0b1cab55d9f3e6d` |
| 记录 | `第一单合成软件采购-20261213072627` | `第二单合成软件采购-20261213081059` |
| 设置 | 服务类／甲方／签约前把关／常规，材料 M1 邮件 | 同上，另显式选用「软件验收标准（Desktop 验收）」v1 |
| 复核决定 | 10 项全部按建议处理 | 10 项全部按建议处理 |
| 正式稿统计 | applied 4 / failed 0 / reportOnly 6 | applied 5 / failed 0 / reportOnly 5 |
| 正式修订稿 | 47124 B，插入 5／删除 3／批注 4 | 46410 B，插入 0／删除 0／批注 5 |
| 正式意见书 | 13128 B | 14120 B |
| 哈希与记录一致 | 是 | 是 |
| 内部邮件标签外泄 | 无 | 无 |
| 状态 | `delivered` | `delivered` |

第二单 R003（验收条款）在 `findingEvidence` 中引用本轮冻结的 `23a4b23d-9ad1-4e24-a834-cce53f97fe10` v1，建议内容与口径一致，下一单推荐、显式选用、分析引用、正式交付的链路闭合。

## 本轮发现并修复的三个阻断

1. **分析输出截断后无法提交**。第一单首轮 `outputTokens=32768`、`turn/end.reason=max-tokens`，推理占满输出预算，工具调用未发出，界面只剩「分析未完成」。修复：`max-tokens` 且无进展时补一次只要求提交结果的续写（`cecb2655`）。重析后第二轮仍触顶，续写第三轮提交成功。
2. **引用失真到 apply 才失败**。第二单首轮 R005 的 `target_text` 漏写「无条件」，CLI 报 `Node not found`，草稿降为 `partial`（applied 4／failed 1），正式路径只接受 `success`。修复：未引用材料或口径的风险项也按合同原文核对定位文本，失败当轮退回改正（`6b4d5b6f`）。
3. **部分失败没有重新分析入口**。`review` 阶段只提供会重复同一失败的「重新生成候审稿」。修复：`partial` 时并列提供「重新分析」，并说明重新生成不改变方案（`97214b78`）。

## 复跑

```sh
node scripts/verify-review-013-layout.mjs --output /private/tmp/<新目录> \
  --check-reading --check-journey --check-keyboard --check-lifecycle --check-complex
CC_F_SKILL_ROOT='<外部合同审查 Skill 根>' node scripts/verify-review-013-d1.mjs --output /private/tmp/<新目录>
```

全链两单需在日常 Desktop 手工操作：导入 DOCX → 确认设置 → 分析 → 逐项决定 → 核对 → 正式双件。落盘核验用 `~/.dsh/contract-copilot/sessions` 中两份记录的 `state`、`planReview.status`、`outputs.hashes` 与 DOCX 内的 `w:ins`／`w:del`／`w:comment` 计数。

候选最终验证：Node 24.14.0、2048 MiB、独立 Terminal 串行，`CC_TEST_SKILL_ROOT` 指向本机 Skill 时 `vitest run` 为 **27 套／491 项全通过、退出码 0**（含真实 Python apply 的集成项）；机械 lint 为 **0 FAIL／5 WARN／14 NOT_VERIFIED**，与基线一致。

## 未验与剩余

- 第二单正文修订为 0：模型给的是整段改写，按既有「实质性整段改写降级为批注」规则处理，修订以 5 条批注呈现。同案能否产出插入／删除未验。
- 真实模型单变量对照（同一合同只改口径选用）未执行。
- `maxTokens` 未放大：两单首轮均触顶 32768，续写解决了提交，但每单多花约 10 分钟。
- 小窗口、暗色、减少动态效果本轮未验；本轮目标是全链交付。
- 结构化回执见 [runtime.json](runtime.json)。
