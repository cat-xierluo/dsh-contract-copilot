# CC-DSH-013-A · 实际 SuitAgent 回案联调

2026-12-13，合同候选 `c56cfc10afb0d4f769481fb03a8a33be162d0c5e`。本轮将真实合同桥、真实 `handleWorkbenchRpc`、SuitAgent 当前 `handoffRun` 与 Node 文件适配器接在同一条调用链。没有使用内存桥或伪造回案成功。

## 首个失败

复跑命令：

```sh
node scripts/verify-review-013-bridge.mjs \
  --suitagent-root "$HOME/Library/Application Support/maoscripts/dsh-plugins/plugins/dsh-suitagent" \
  --output /private/tmp/cc013-bridge-first.json
```

退出码为 **1**。实际错误：

```text
HANDOFF_WRITE_FAILED: 快照落盘失败 plan-snapshot.json:
ENOENT: no such file or directory, realpath
/private/tmp/cc013-bridge-pyYQkd/case/suitagent-derivatives/handoff/handoff.241013.20261213T010000Z.a1b2c3/plan-snapshot.json
```

失败发生在 `runs.resolveArtifactPath(runId, 'plan-snapshot.json')`。快照尚未写入，实际 `fs.realpath` 因文件不存在而拒绝。SuitAgent 的单元测试使用内存文件系统，其 `realpath` 对不存在的目标返回词法路径，未覆盖这次实际组合。

本轮保留 `/private/tmp/cc013-bridge-pyYQkd`。没有生成成功回执，也没有修改 SuitAgent 或生产配置。实际桥读取、提交和轮询已执行到快照落盘前；不能据此称完整回案通过。

## 责任与复核

1. SuitAgent 在 `DSH-SUIT-013` 修复快照创建与路径复核的先后，或给出经审查的等价处理。补一个使用实际文件系统的回归，断言创建文件前即可解析产物路径，同时保留符号链接越界拒绝。
2. 合同侧重跑上述入口。成功回执须同时证明实际 `methodVersion`、计划/findings 快照、manifest 的同案 `sessionId + planHash`、`awaitingLawyerApproval=true`，以及内部备注和材料不进入桥面或回案快照。
3. 当前 `handoffRun` 尚未在该 SuitAgent 的生产 `index.mjs` 注册为可调用入口。上述属于真实双插件模块联调；DSH `ctx.get` 注册和页面回案仍需按 SuitAgent 的接线轮分别记录。

## 修复后复跑

SuitAgent 的 `moduleRunsStore` 现在只对 `ENOENT` 逐级解析已存在的父目录，再拼回尚不存在的路径段；其它错误继续抛出，`assertRealpathInside` 仍比较解析后的真实路径。实际文件系统回归 `plugins/dsh-suitagent/scripts/verify-handoff-real-fs.mjs` 退出 0，覆盖创建前解析、创建后同文件、登记实际文件及符号链接越界拒绝。

修复后同一入口退出 **0**。原始回执：[013-bridge-runtime.json](013-bridge-runtime.json)。实际结果：

- 真实提交后，SuitAgent 适配器完成轮询、计划/findings 快照和 manifest 落盘，run 为 `completed`，`awaitingLawyerApproval=true`，批准所有者仍为原工作台。
- `methodVersion` 为 `handoff@013b+bridge.e5324418`，与本次合同桥源摘要一致；manifest 的 `sessionId + planHash` 与合同记录一致。
- 工作台 `detail` 保留内部备注；桥的七方法、manifest 及两份回案快照均不含内部备注或材料标记。修改桥返回副本不改变后续读取、合同记录或文书字节。

边界：run 账本使用内存域，manifest 与快照使用实际文件；两个适配器在同一 Node 进程内运行。DSH `ctx.get` 注册、SuitAgent 生产入口与页面回案不由本脚本证明。
