# dsh-contract-copilot

Contract Copilot 是 DeepSeek Harness（DSH）的合同审查工作台。律师在同一页面初读合同、确认审查设置、复核候审稿并定稿。工作台复用本机 `contract-copilot` Skill 的审查方法和 Word 生成脚本。

> **仓库主从关系（2026-09-29 起固定）**：本插件的**唯一权威增值源**是 [dsh-plugins](https://github.com/cat-xierluo/dsh-plugins) 仓库的 `plugins/dsh-contract-copilot` 目录；本独立仓库 `cat-xierluo/dsh-contract-copilot` 只是经 `git subtree push` 单向同步的**派发镜像**——请勿在此直接修改、提交或发 PR，改动一律回 dsh-plugins 进行后再同步。接入与同步细则见 [dsh-plugins 的接入说明](https://github.com/cat-xierluo/dsh-plugins/blob/main/docs/CONTRACT-COPILOT.md)；当前任务见 [status/TASKS.md](status/TASKS.md)。
>
> **v0.6.0（2026-12-12，候选）**沿用 DeepSeek Harness 内嵌运行时 `0.2.2-rc.5`。工作台以文档为主，审查记录按需打开，阅读区按阶段显示原件、待复核修订稿或正式审查稿。当前候选的同宽对照和两单回放见 [CC-DSH-012 验收](docs/acceptance/2026-12-12-review-queue/012-final/README.md)。旧版证据见 [CC-DSH-011](docs/acceptance/2026-12-09-shared-document-reader/README.md)。

## 功能一览

- 7 个合同领域 Agent tool 与 Python CLI 原样保留；Python 审查 skill 是**外部依赖**，`skillRoot` 必须显式配置指向本机的 `legal-skills/skills/contract-copilot`（不在本仓库内）。
- 合同业务 SessionStore 与 Agent 协调器：持久案件与专属 Agent/session 关联，提供取消、重试与恢复入口；并发进度注入和命令生命周期的待验缺口见 CC-DSH-002，不能视为完整隔离已验收。
- 选择本机 DOCX 后查看原文和可识别的签约方，再确认合同类型、立场、目的、口径和署名审查人。可分行填写本轮重点。署名进入 Word 批注与意见书。含未处理修订的合同需先在 Word 确认采用的条文并另存副本。
- 在「本轮材料」粘贴聊天或邮件正文，或选取文本、邮件文件和截图。macOS 本机识别截图文字，核对后可随本轮提交。客户与行业口径可保存复用，审查人按案选用，确认时记录所用版本。确认后的材料文字进入与合同相同的分析通道。
- 审查按已确认的设置生成候审修订稿和意见书。阅读区显示待复核修订稿，从「稿件与设置」下载候审双稿。选择风险时同步定位对应修改，正文批注在当前复核区展开，四个处理决定继续可用；同文多解或无法证明关联的批注只展开阅读。处理方式可撤回为待定。全部决定后先核对清单，再确认排除范围和正式生成。未提交的输入只在当前工作台内暂存，刷新或关闭页面前请先保存追问。
- 阅读区默认用内嵌 Word 引擎直接打开 DOCX：正文可选字、可查找、可跳页，保留修订标记与页边批注；窄窗自动转为同版连续阅读，仍可手动切回。下载的 Word 文件保持原字节。需要核对与办公软件一致的精确分页时，再从「稿件与设置」打开「核对分页」：macOS 调用本机 Microsoft Word 对临时只读副本排版（可改用 LibreOffice），插件内显示分页图，可放大和切页；首次可能需在系统允许自动化，需要本机 Swift、PDFKit 和对应办公软件，一次最多 80 页，图像合计不超过 18 MiB。页内展示取决于办公软件的打印标记设置，点批注可回交互稿。
- 在逐项复核中展开「查看审查依据」，可回看该项引用的本轮材料和口径版本。使用委托方档案的案件，在逐项批准后可把决定概括为客户口径，确认适用范围后保存。下次按档案、合同类型和代表立场推荐，确认选用才进入本轮。
- 完成逐项复核后，在「审查经验」查看待提炼的复核备注。能说明何时适用、应怎样做的，可写成客户口径，经确认后加入档案。下次在「本轮可选口径」可看来源与适用范围，再决定是否选用。
- 遇到待核实事项，可在原风险项展开「案内追问」，填写问题、答复和来源，核对后从该处发起复审。新轮次可以返回原记录，原轮次已定稿的文书仍可下载。
- 逐项确认后重生成正式双件。改动处置或等级时，正式意见书按保留事项更新建议，签署结论留待审查人确认。定稿过程中可以停止，失败可按已批准决定重试。
- 明暗主题、窄屏操作、Word/简版批注双向定位（v0.3.1 工作台体验已通过独立验收与真实 DSH Web 浏览器验收）。

## 快速开始

安装入口由实际运行 profile 决定。已有安装可以先核对该 profile 的 bundles 与加载版本。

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

在 DSH 侧栏打开「合同审查」进入工作台。页头的「审查记录」打开案件列表，宽窗可让它与正文并排，窄窗在选择后回到文档。记录以合同名、客户、代表立场、更新时间和稳定短标识区分同名文件。工作区宽度不大于 840px 时用「文档／复核」标签切换，交付后右栏为「成果」。审查记录可从右键菜单或「⋯」删除，并在「已删除记录」恢复。Word 预览在阅读区较窄时按可读宽度重排，可切回原版纸张大小；需要逐字核对版式时下载 DOCX 用本机 Word 打开。上传支持 8 MiB 以内的 DOCX，分析正文上限由 `analysisContractTextMaxChars` 控制，默认为 40000 字符。通过已激活的工作台打开历史记录，可以按该记录的当前步骤继续。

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
