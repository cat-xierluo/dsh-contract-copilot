# dsh-contract-copilot

合同审查 Copilot——把既有 `contract-copilot` 审查 skill（v1.6.3，**Python 一行不动**，插件只做外壳）接入 DeepSeek Harness（DSH）的桌面插件。审查流程不变（SKILL.md §3.2 四步），把交互、产物落位、长程续接投影到 DSH 的工具链、持久层与内嵌工作台。

> **仓库主从关系（2026-09-29 起固定）**：本插件的**唯一权威增值源**是 [dsh-plugins](https://github.com/cat-xierluo/dsh-plugins) 仓库的 `plugins/dsh-contract-copilot` 目录；本独立仓库 `cat-xierluo/dsh-contract-copilot` 只是经 `git subtree push` 单向同步的**派发镜像**——请勿在此直接修改、提交或发 PR，改动一律回 dsh-plugins 进行后再同步。接入与同步细则见 [dsh-plugins 的接入说明](https://github.com/cat-xierluo/dsh-plugins/blob/main/docs/CONTRACT-COPILOT.md)；当前任务见 [status/TASKS.md](status/TASKS.md)。
>
> **当前验证状态（v0.4.3，2026-10-09）**：匹配 DSH Desktop 2.0.15 / 内嵌运行时 0.1.7-rc.2。0.4.2 已部署并验证主区域页面入口；0.4.3 补审查记录右键删除/恢复、缺失 DOCX 提示及文档自适应。安装版隔离 Host 与合成 DOCX 浏览器验证通过，当前 Desktop 已更新，原生右键菜单、缺失提示、既有合成修订 DOCX 的 Word/简版和大小切换已验证；原生窄窗口与完整模型业务链仍 NOT_VERIFIED。见[本轮验收](docs/acceptance/2026-10-09-record-controls.md)。

## 功能一览

- 7 个合同领域 Agent tool 与 Python CLI 原样保留；Python 审查 skill 是**外部依赖**，`skillRoot` 必须显式配置指向本机的 `legal-skills/skills/contract-copilot`（不在本仓库内）。
- 合同业务 SessionStore 与 Agent 协调器：持久案件与专属 Agent/session 关联，提供取消、重试与恢复入口；并发进度注入和命令生命周期的待验缺口见 CC-DSH-002，不能视为完整隔离已验收。
- 三栏工作台：左侧审查队列，中间 Word 修订视图，右侧「前置信息 → 风险分析 → 律师决策 → 修订交付 → 完成」五阶段进度。
- 律师决策门：修订前逐 finding 批准——按建议处理 / 仅批注 / 仅意见书 / 忽略，可调整风险等级、填写内部备注，决定落入可审计历史；批准后由同一 Agent 继续交付。
- 明暗主题、窄屏操作、Word/简版批注双向定位（v0.3.1 工作台体验已通过独立验收与真实 DSH Web 浏览器验收）。

## 快速开始

> 以下安装用法来自 v0.3.1 时代经真实浏览器验收的流程；当前 v0.4.2 候选尚未在真实桌面复验装载，先阅读顶部验证状态。已有安装须先核对实际加载目录，不能只更新本仓源码。

安装（在律师 profile 中）：

```sh
dsh plugin --profile lawyer add ./dsh-contract-copilot
```

profile 的 `cordis.patch.yml` 配置 skill 根目录（必填）：

```yaml
- id: contract-copilot
  config:
    skillRoot: /path/to/legal-skills/skills/contract-copilot
    workbench:
      enabled: true
      analysisContractTextMaxChars: 40000
```

启动 DSH Web 后，侧栏“全局面板”中的“合同审查”入口（与插件、常驻任务同区）会在主区域打开工作台；窄主区使用任务/文档/操作标签，关闭回当前聊天，不切换 Session 或停止审查。该入口已在实际 Desktop 验证，见[页面验收](docs/acceptance/2026-10-09-page-audit.md)。审查记录支持右键或“⋯”删除，可在“已删除记录”恢复；原合同、交付文件及历史保留，执行中的记录禁止删除。Word 预览默认适合可用宽度，可切换实际大小；缺失或损坏 DOCX 提供重新读取入口。工作台专属 Agent 不要求 Web profile 开放通用文件或 skill 工具：Host 在分析派发前提取本地 DOCX 正文，并把有界正文和最小审查指导作为数据注入分析回合（`analysisContractTextMaxChars` 默认 40000，可在 1000–200000 之间配置）。工作台所有 RPC、实时事件和 DOCX 下载都复用 DSH 的浏览器会话认证；headless profile 不加载界面，但 7 个工具及批准门仍照常工作。

## 为什么选择 DSH 工作台

DSH 同时提供可观察的 Agent 生命周期、持久 Session、命名 Tool 调用和状态事件，使插件能够在一次完整审查内部设置暂停、确认、取消、重试和恢复点，而不必把全部交互压缩成一轮轮聊天。Contract Copilot 将这些运行信号投影为可持久化、可操作、可审计的案件状态；这不表示展示模型的隐藏思维链。具体职责映射和边界见 [`docs/ARCHITECTURE.md` §2.1](docs/ARCHITECTURE.md#21-工作台交互粒度的来源)及 [`docs/DECISIONS.md` Q40](docs/DECISIONS.md#q40dsh-可观察运行面支撑工作台交互粒度2026-09-04)。

## 项目协议

协议文件沿用原独立仓的全局 AGENTS.md（v4）约定随历史保留；其权威维护与新增记录同样只在 dsh-plugins 进行。

| 文件 | 职责 |
|---|---|
| `README.md` | 项目说明、安装、使用 |
| `AGENTS.md`（`CLAUDE.md` 为其 `@AGENTS.md` 引导文件） | 项目协作规则 |
| `CHANGELOG.md` | 已交付的 commit 历史 |
| `docs/DECISIONS.md` | 真实发生过的取舍与影响 |
| `docs/ROADMAP.md` | 愿景、阶段退出条件、依赖风险 |
| `docs/ARCHITECTURE.md` | 当前已实现的模块、边界、数据流 |
| `docs/DSH-PLUGIN-REFERENCE.md` | **DSH 插件技术范式与参考文件索引**（开发其他 DSH 插件可复用） |
| `docs/2026-08-18-dsh-plugin-design.md` | v0.2 设计稿（含审计、e2e 记录、决策日志 Q1–Q28） |
| `docs/plans/2026-09-04-dsh-0.1.2-workbench-migration-design.md` | DSH 0.1.2 工作台迁移设计与验收边界 |
| `docs/acceptance/2026-09-04-dsh-0.1.2-workbench.md` | DSH 0.1.2 候选构建、安全与浏览器验收证据 |
| `docs/plans/2026-09-04-lawyer-decision-workbench-design.md` | v0.3 专属 Agent、律师决策门与逐 finding 交互设计 |
| `docs/acceptance/2026-09-04-lawyer-decision-workbench.md` | v0.3 候选绑定、完整链路、重启恢复与正式插件审查证据 |
| `docs/acceptance/2026-09-05-workbench-ux-hardening.md` | v0.3.1 明暗主题、窄屏、焦点与批注双向导航验收证据 |
| `status/TASKS.md` | 当前执行任务、范围、验收条件与证据 |

## 开发循环（本地 link 安装）

**插件代码不热加载**（2026-08-19 双向实测：node half 改 `lib/` 后长驻进程不重载 apply；client half 重建 bundle 后 `__DSH_BOOT__` rev 不重扫）。改代码后必须 `pnpm run build` + 重启 dsh。

macOS 免手动 build 的一行命令（fswatch）：

```sh
fswatch -o src/ | while read -r _; do pnpm run build; done
# 重启 dsh 仍需手动（另开终端）
```

只有 profile 的 `cordis.patch.yml`（配置层）是热重载的——调 skillRoot 等配置无需重启。

开发一律在 dsh-plugins 仓库进行（本镜像不接受直接修改）：clone dsh-plugins 后在 `plugins/dsh-contract-copilot/` 内工作；合入 main 后在 dsh-plugins 仓库根执行 `scripts/subtree-push.sh dsh-contract-copilot`，把本目录同步到本镜像。

## License

CC-BY-NC-4.0 © 杨卫薪律师（微信 ywxlaw）
