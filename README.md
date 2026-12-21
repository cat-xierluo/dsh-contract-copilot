# dsh-contract-copilot

Contract Copilot 是 DeepSeek Harness（DSH）的合同审查工作台。律师在同一页面初读合同、确认审查设置、复核候审稿并定稿。工作台复用本机 `contract-copilot` Skill 的审查方法和 Word 生成脚本。

> **仓库主从关系（2026-09-29 起固定）**：本插件的**唯一权威增值源**是 [dsh-plugins](https://github.com/cat-xierluo/dsh-plugins) 仓库的 `plugins/dsh-contract-copilot` 目录；本独立仓库 `cat-xierluo/dsh-contract-copilot` 只是经 `git subtree push` 单向同步的**派发镜像**——请勿在此直接修改、提交或发 PR，改动一律回 dsh-plugins 进行后再同步。接入与同步细则见 [dsh-plugins 的接入说明](https://github.com/cat-xierluo/dsh-plugins/blob/main/docs/CONTRACT-COPILOT.md)；当前任务见 [status/TASKS.md](status/TASKS.md)。
>
> **v0.6.1 候选**适配官方 DeepSeek Harness `0.2.2-rc.5`。从「合同审查」进入已有案件，默认打开当前轮的 Word 文档。查看[本轮任务和验收范围](status/TASKS.md#cc-dsh-017--从选案到读稿复核和交付的实际走查2026-12-21)。

## 功能一览

- 7 个合同领域 Agent tool 与 Python CLI 原样保留；Python 审查 skill 是**外部依赖**，`skillRoot` 必须显式配置指向本机的 `legal-skills/skills/contract-copilot`（不在本仓库内）。
- 合同业务 SessionStore 与 Agent 协调器：持久案件与专属 Agent/session 关联，提供取消、重试与恢复入口；并发进度注入和命令生命周期的待验缺口见 CC-DSH-002，不能视为完整隔离已验收。
- 选择本机 DOCX 后查看原文和可识别的签约方，再确认合同类型、立场、目的、口径和署名审查人。可分行填写本轮重点。署名进入 Word 批注与意见书。含未处理修订的合同需先在 Word 确认采用的条文并另存副本。
- 在「本轮材料」粘贴聊天或邮件正文，或选取文本、邮件文件和截图。macOS 本机识别截图文字，核对后可随本轮提交。客户与行业口径可保存复用，审查人按案选用，确认时记录所用版本。确认后的材料文字进入与合同相同的分析通道。
- 审查按已确认的设置生成候审修订稿和意见书。阅读区显示待复核修订稿，从「稿件与设置」下载候审双稿。选择风险时同步定位对应修改，与条款匹配的批注和处理决定同步选中；同文多解或无法证明关联的批注只展开阅读。处理方式可撤回为待定。全部决定后先核对清单，再确认排除范围和正式生成。未提交的输入只在当前工作台内暂存，刷新或关闭页面前请先保存追问。
- 文档区只使用内嵌 Word 引擎直接打开 DOCX：正文可选字、可查找、可跳页，保留修订标记与页边批注编号。宽窗为左侧审查记录、中间 Word、右侧当前判断，记录列和右栏均可拖动并记住宽度；中窗把记录收为抽屉，窄窗用「文档／复核」页签。点击页边编号或「批注」时，右栏切换到批注列表。已关联的批注可点「复核此条款」查看依据、改法、决定和案内追问。外部未关联批注只供阅读。回到复核时保留本轮选择，交付后组合显示成果、审查经验与已复核条款。加载失败在原处重试，不调用本机 Word 或 LibreOffice 生成预览，也不提供连续阅读或文字版。下载的 Word 文件保持原字节。
- 在逐项复核中展开「查看审查依据」，可回看该项引用的本轮材料和口径版本。使用委托方档案的案件，在逐项批准后可把决定概括为客户口径，确认适用范围后保存。下次按档案、合同类型和代表立场推荐，确认选用才进入本轮。
- 已交付的案件在右栏集中显示「交付成果」「已复核」「审查经验」。点对应批注能回到已复核条款，核对原件后可返回正式稿。批准后出件未成功时会提示当前为批准前预览，可按原决定重试。
- 审查经验从已批准的复核备注中筛选有明确要求和适用情境的候选，由审查人判断是否值得复用。确认保存后，下次按客户档案、立场和合同类型推荐，默认不选用。推荐处和知识库都可回看原决定。变更范围时会撤销不适用的选择。未绑定档案的旧口径仅按名称及类型匹配，须人工核对立场。
- 遇到待核实事项，可在原风险项展开「案内追问」，填写问题、答复和来源，核对后从该处发起复审。新轮次可以返回原记录，原轮次已定稿的文书仍可下载。
- 逐项确认后重生成正式双件。改动处置或等级时，正式意见书按保留事项更新建议，签署结论留待审查人确认。定稿过程中可以停止，失败可按已批准决定重试。
- 工作台跟随宿主明暗主题，Word 保持白色纸面。窗口较窄时，默认优先保证字号，长行或宽表可以横向平移。需要整页宽度时在纸面底部选择「适宽」。

## 快速开始

安装入口由实际运行 profile 决定。已有安装可以先核对该 profile 的 bundles 与加载版本。

如果同一 profile 安装了 DS Bot，在 Bot 模式下官方全局面板可能被隐藏。点击左下角账户菜单中的「经典 Agent 模式」，再从常用 Desktop 的左侧「合同审查」进入。DS Bot 0.4.14 与 DSH 0.2.2-rc.5 的组合已实测该路径。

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

在 DSH 侧栏打开「合同审查」进入工作台。工作区达到 1100px 时左侧常驻审查记录，841–1099px 从页头打开记录抽屉，不大于 840px 时用「文档／复核」标签切换，交付后右栏为「成果」。记录以合同名、客户、代表立场、更新时间和稳定短标识区分同名文件，可从右键菜单或「⋯」删除并在「已删除记录」恢复。拖动左右分隔条调整三栏宽度，方向键微调，双击恢复默认。可按合同、客户、立场和记录编号搜索。上传支持 8 MiB 以内的 DOCX，分析正文上限由 `analysisContractTextMaxChars` 控制，默认为 40000 字符。通过已激活的工作台打开历史记录，可以按该记录的当前步骤继续。

批注编号在正文外，点编号或批注可定位条款。收起批注会扩大纸面。阅读区不足 600px 时，从「批注」切换到侧边检查区或窄窗页签。页码、查找和缩放在纸面下方。自动缩放优先保持字高，极窄时可在纸面内横向平移，选「适宽」可看完整页宽。预览为只读，换行与分页可能随字体及排版引擎变化。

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

工作台在主仓构建时直接引用 `packages/dsh-ui-kit`。`vendor/dsh-ui-kit/` 是共享源码的构建快照，供独立镜像从源码安装。公共组件修改后在主仓更新源码，再在本插件目录执行 `pnpm run sync:ui-kit` 生成快照。构建会核对文件摘要，主仓构建同时核对源包一致性。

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
