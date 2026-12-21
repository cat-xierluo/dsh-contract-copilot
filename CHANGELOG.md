# 变更日志

## 待发布 · 2026-12-21

[批注与复核切换的同宽对照及验收](docs/acceptance/2026-12-21-reading-review/README.md#cc-dsh-019--一个右栏)

- 批注和复核共用右栏，正文旁仅留编号。点击编号阅读批注，能确认关联时可直达相应复核项或已复核条款。收放批注不再缩放文档。已交付稿查看无关联批注后保留原条款，阅读器加载失败时也能返回复核。

## 0.6.1 · 待发布 · 2026-12-21

[隔离验收与同宽对照](docs/acceptance/2026-12-21-reading-review/README.md) · [选中状态与配色实测](docs/acceptance/2026-12-21-reading-review/selection.json) · 官方 Desktop 明暗色、Chrome 及合成合同回归。

- 调整明暗主题下的选中提示。当前合同和风险使用柔和底色，打开批注后可按相同色块编号对照正文。已选复核决定显示勾号，悬停和键盘焦点与当前选择分开显示。进入案件后「新建审查」改为次要按钮。
- 桌面工作区达到 1100px 即显示记录、Word 与复核三栏。中窗可从左侧滑出记录并用 Escape 返回。列表支持合同、客户、立场和编号查找，清空筛选后可看见当前记录，同名合同有编号区分，处理状态与详情一致。
- 放大或缩小正文时，页边批注保持可读字号。收起批注可扩大纸面，同段多个编号不压住行尾。从风险定位后，批注箭头按文档顺序继续。连续调整窗口宽度时保留阅读位置，放大跨页表格时保留刚定位的目标列。页码跟随当前纸面，查找、跳页和缩放移到底部。
- 旧的 Office 转图接口返回 410，安装包移除本机排版脚本与旧预览依赖。
- 缩放收尾阶段若版面未变而读者已移动阅读位置，停止旧的定位修正，避免刚回到页首又跳回原页。
- 纸面比例按实际稿件和可用宽度计算。文档区短暂隐藏时保留原比例，防止重新打开长稿后错页。
- 初读先确认类型、立场、目的、口径和署名。点缺项提示可定位。批准前预览和正式文件明确区分，正式出件失败保留原决定与重试入口。
- 交付成果、已复核条款和审查经验可直接切换。按已批准决定回看正式稿，只有唯一对应的同版修改才联动。正式双件下载绑定所见文件指纹。
- 审查经验显示待确认数量。知识库和下一单推荐可回看原决定。换客户、立场或合同类型时清除不适用的选择，刷新失败时保留输入并暂停确认。

## 待发布 · 原生 Word 三栏审查

- 文档区只保留内嵌 Word 引擎，移除连续阅读、文字版和本机 Office 核版入口。加载失败在原处重试，不生成页图。
- 左侧审查记录、中间 Word、右侧当前判断组成固定工作台。记录列和右栏支持鼠标、触摸、方向键拖动及双击复位，宽度偏好保存在本机；中窗自动把记录收为抽屉，拖动上限给正文与页边批注保留空间。
- 批注回到 Word 页边，右栏集中显示当前风险的依据、改法、决定和案内追问。文档净宽不足 600px 时才在右栏显示批注，窄窗点击「批注」会直接切到复核区。
- 「稿件与设置」移到右栏，阅读工具只保留当前条款、批注、查找、页码、缩放和下载。
- 右侧分隔条单独处理方向，向左拖动加宽右栏；读屏读取真实像素宽度，不使用内部镜像值。

## 待发布 · 短窗复核、切案接续与经验确认

- 长合同里落在表格内的条款现在能定位并高亮；此前引擎给单元格段落的是另一套宿主属性，这类风险永远提示「未能定位」。页码跳转能到达末页，虚拟滚动的高度只代表已挂载窗口时不再停在前几页。23 页合成合同的条款定位由约 2.4 秒降到 0.2 秒内，599／600／601px 阅读区、短高、分段表格、脚注、减少动态效果与三阶段默认稿件已在隔离 Desktop 通过。[长稿矩阵](docs/acceptance/2026-12-14-daily-word-engine/README.md#长稿与复杂稿矩阵)。

- 正式稿中只有点引用的 Word 批注也能定位到原段落。正文旁的编号可打开对应批注，同段多条可分别选中。无法确认与某项风险关联时，停留在批注阅读状态，保留原决定及草稿。

- 2026-12-14 [015 接续验收](docs/acceptance/2026-12-14-daily-word-engine/README.md#015-接续验收)：候选 `822a7d01` 在隔离 Desktop 通过 E1 全部 27 项检查。点风险后正文、当前项与决定对象一致，窄窗自动转同版连续阅读；核对原文落到同句并恢复阅读位置；无关联批注锁定四项决定；查找、页跳转、下载、缩放可用；WASM 404 与坏稿都能重试或转连续阅读。常用 Desktop 尚未同步本候选。
- 默认用内嵌引擎直接阅读 DOCX，保留修订与页边批注。隔离 Desktop 已验证正文拖选。点页边卡可读全文，部分批注能定位原文。按文件注册资源路由修复工作台连接失败，切换批注不再重建视图。
- 2026-12-14 [复审勘误](docs/acceptance/2026-12-14-daily-word-engine/README.md#复审补测)。长稿的当前条款与决定对象可能不一致，核原文或切案返回会丢失阅读位置，窄窗字小。搜索和完整失败恢复尚未验收。本次只更新证据与任务。
- 旧版的本机 Word／LibreOffice 核页使用分页图，恢复入口的计划已由 Q62、Q63 取代。
- 常用 Desktop 两单全链验收：两单均从初读走到 `delivered`，正式双件哈希一致、无内部材料标签外泄；第二单推荐并选用既有客户口径后，分析逐项引用了该口径的版本。过程中修复的三个阻断见上，[验收记录](docs/acceptance/2026-12-13-daily-two-orders/README.md)。
- 候审稿部分修改未能写入时，除重新生成外提供「重新分析」入口，并说明重新生成不会改变方案，避免在同一个失败方案上反复重试。
- 提交审查方案时，未引用材料或口径的风险项也按合同原文核对定位文本；漏字或转述的引文当轮退回改正，避免到生成审查稿时才以「找不到条款」失败并挡住正式定稿。
- 分析回合的模型输出被 `max-tokens` 截断且尚未提交方案时，自动补一次只要求提交结果的续写，复用同一会话里已完成的推理，不重跑整轮分析；续写后仍未提交时给出明确的截断原因。用户取消或已有进展时不再续写。
- 窄的 Word 阅读区优先重排正文，保留插入和删除的字高。按需核对原版分页时，无法唯一定位的条款留在当前页。
- 点击已关联批注时，同文说明只显示一次，改法、依据和核对原文更靠前，当前决定可继续操作。
- 同版换案返回可接续选中的风险、批注、未提交决定和阅读位置。工作台确认宿主身份前暂停修改。已保存的追问答复在回读一致后自动退出未提交状态。
- 复核经验区说明单案备注为何不适合复用。已有客户口径集中对照，可查看首选、退让和升级条件，并逐条确认。规则版本变化后须重新核对。
- 经验区已载入规则但尚未逐条核对时，提示先核对新版本，不再误报“完整版本未能读取”；过期确认仍由 Host 拒绝。
- 复杂稿显式启用脚注渲染，避免第三方阅读器默认值变化导致脚注漏显。
- SuitAgent 回案落盘前逐级解析尚不存在的目标路径，修复创建快照前 `realpath` 返回 `ENOENT` 导致的 `HANDOFF_WRITE_FAILED`；符号链接越界仍拒绝。

## 2026-12-12 · 0.6.0 候选复审

- [013 复审](docs/acceptance/2026-12-12-review-queue/013-audit.md)区分了已安装版本、各轮界面证据和末版测试结果，记录短窗阅读、内部备注、经验筛选与断线恢复的反例。[后续分工](status/TASKS.md)供接手者逐项验证。本次只更新文档。

## [0.6.0] — 2026-12-12 原型对齐、同屏批注与记录辨识（候选）

- SuitAgent 桥接按方法重建只读快照，当前及历史决定不再带出律师内部备注，发现、列表和成果只保留下游所需字段。工作台仍可回看完整案内记录；这是跨插件返回范围的收窄，真实双插件回案仍待验。
- 宽窗保留风险目录，中窗在复核区上沿用条号和处理状态切项。窄窗把进度并入文档／复核切换，可以在复核区打开稿件与设置并直接返回当前项。文档工具条集中批注和阅读选项。
- 点正文批注时，在同一复核区展开批注、作者和时间，四个处理决定保持可用。点击本稿中唯一对应且引文范围覆盖实际修订的批注时同步切项。无法确认关联的批注只展开阅读。
- 风险详情按判断、改法、来源和追问排列。与判断完全相同的材料摘要不重复展示，完整材料、口径版本和出处仍可展开。全部批注和正文修订继续可查。
- 审查记录增加客户、代表立场和稳定短标识，便于区分同名合同。换客户时明确提示已移除客户口径、保留仍适用的行业口径。
- 已交付案件保存案内答复后保留该风险项，「已复核的条款」区不自动收起，内层案内追问保持展开。律师可以从同一风险项直接发起补料复审，之后返回原条款。
- 网络恢复后，只有当前 Host 的状态快照被接受才清除「连接已断开／正在重新连接」提示；新 Host 或过期回包保留未同步状态。事件流未恢复时改显示「实时更新已暂停」，同案文档和正式双件保持不变。
- 阅读器补测结论为保留现有交互稿与 Word 核页路径，不引入新的正文引擎。证据见 [012-E 选型](docs/research/2026-12-12-docx-viewer.md#cc-dsh-012-e--公开接口与复杂稿补测)。

## 2026-12-12 · 审查工作台对照资料

- 补充[原型与 0.5.9 的同宽对照](docs/acceptance/2026-12-12-review-queue/012-handoff.md)和[阅读器选型补测](docs/research/2026-12-12-docx-viewer.md)，供核对界面差距与后续实施范围。当前安装版本仍为 0.5.9。

## [0.5.9] — 2026-12-12 条款联动和 Word 版式预览

- 宽窗并排显示风险目录、合同和当前决定。中窗用选择器切项，窄窗在文档和复核之间切换。处理选项固定在下方，切换条款保留未提交的追问、来源和答复。
- 可撤回决定、查看全部或待决定条款。定稿前列明排除事项，修改决定后重新确认。候审双稿与批量处理在「稿件与设置」里。
- 新增本机 Word 分页预览，支持切页、放大及 LibreOffice 备选。可识别时定位到当前条款所在页，无法唯一定位时提示手动核对。

## 待发布 · 逐项复核动线

- 逐项复核改为当前项加紧凑队列。其余风险显示编号、等级和决定状态，可按全部／待决定筛选；底部固定「上一项／下一未决定」，全部决定后才切换为正式生成。未提交的决定在进度旁标明。
- 每条风险的处理方式改为四个直接按钮：按建议处理、仅批注、仅意见书、忽略。等级和内部备注保留在同一张详情卡内。
- 原文核对条新增「返回审查项」。核对原文后一次回到当前审查稿、复核标签和同一风险详情；「返回审查稿」仍只回到文档。
- 候审双稿在复核阶段常驻为「待审批」修订稿／意见书入口，不再默认折叠。存在排除项时须勾选确认，清单可展开查看。实际交互和首屏限制见[同宽体验复审](docs/acceptance/2026-12-12-review-queue/11h-audit.md)。
- 窄窗页头改为单行，标题截断，记录、知识库和关闭不再换行重叠。短窗中复核页头随内容滚动，底部生成操作保持可见。

## 待发布 · 审查工作台视觉更新

- 统一案头、记录、工具栏和成果文件的样式。待复核的条款先呈现风险和建议，候审下载及生成统计可展开查看。部分生成失败时直接给出统计和重试入口。
- 文档、复核和批注之间以短过渡标明切换。逐项决定后，底部进度随实际决定数量更新。系统开启减少动态效果时，界面切换和批注定位即时完成。
- 窄窗可从文档工具栏直接进入逐项复核。交付后突出正式稿和意见书，复核历史仍可展开。

## [0.5.8] — 2026-12-10 文档优先布局与交付首屏（候选）

- 页头显示当前合同。审查记录按需打开，容器宽度超过 1280px 时可并排，其余宽度使用独立列表，选择后回到文档。容器不大于 840px 时用「文档／复核」两区。
- 阅读区按阶段只显示一份文书：初读显示原件，候审期显示待复核修订稿，交付后显示正式审查稿。从风险项核对原文时临时打开原件，并提供「返回审查稿」，回到原阅读位置。
- Word 预览保留纸张页面和页间距；阅读区不足 600px 时按可读宽度重排正文，可切回原版大小。工具栏提供下载 Word 和文字版，移除常驻的原件／审查稿、Word／简版切换。
- 交付后右栏先显示正式审查稿和意见书，已复核条款、复审、历史和审查设置折叠备查。

## [0.5.7] — 2026-12-09 Word 阅读与审查知识库

- 打开审查记录默认进入 Word，原件与当前审查稿的切换留在阅读区顶部。正文标记打开对应批注，点批注可回到条款。宽窗在右栏切换复核与批注，窄窗在文档页内查看。
- 窄窗的批注区和正文可分别滚动。点击批注时，条款定位在正文区内，仍能切换原件和当前审查稿。
- 工作台页头新增「审查知识库」，可搜索、新增、编辑和停用客户或行业口径，查看来源、适用范围与版本。可从案件设置进入知识库，返回保留本轮设置，失效口径提示清除后重新确认。

## [0.5.6] — 2026-12-09 分析提交校验

- 工作台在保存方案前按风险项核对标题、概述、处理建议、等级和依据。缺失时把具体项和字段返回给模型，在同一轮补齐后再生成候审稿。
- 逐项复核沿用意见书的风险标题，能显示独立填写的标题和处理建议。

## 待发布 · 工作台布局与文档阅读

- 本机日常 Desktop 已同步候选 0.5.5。两份合成合同已在工作台生成正式双件，第二单保留显式选用的客户口径及来源。

- 在原件与当前审查稿之间切换时保留 Word 阅读大小，小窗口可以在适合宽度和实际大小之间切换。
- 合同设置先确认类型、立场与客户范围，再查看可选口径、填写本轮重点和添加材料。候审和正式成果在当前轮次集中查看与下载。补料复审可回到原轮次的风险项，原轮次换版时给出提示。

- 点击风险标题定位本案 Word 原件中的对应段落。遇到重复或无法定位的引文时留在文档并提示核对。Word 与 SuitAgent 的同版 PDF 原页共用阅读区与宽度操作。

- 审查记录栏可用鼠标或键盘调整宽度。窄窗切换布局时保留本次分栏宽度，关闭工作台后焦点返回侧栏入口。

## 2026-12-08 · 工作台设计候选

- 新增[工作台系统设计](docs/plans/2026-12-08-workbench-system-design.md)与合成合同交互原型，供审阅复核、成果与经验的接续动线。
- 设计稿补充 Word 与 PDF 预览的选型、版次锚点、共享组件接入及 Desktop 验收条件。

## [0.5.5] — 2026-12-08 审查经验复盘与口径入口（候选）

- 复核备注单独展示为来源。「可复用规则」由审查人填写，确认后加入客户口径。退让与升级条件可选展开。
- 下单时把匹配的口径移到案件设置中，放在本轮材料之前，并分开显示来源和适用范围。加载失败时可在原处重试。窄窗保留签约方摘要，原文节选按需展开。

## [0.5.4] — 2026-12-08 审查经验沉淀（候选）

- 逐项复核后，「审查经验」从已确认的人工备注提出客户口径。可编辑并确认加入、仅保留在本案或忽略。确认后才写入口径库。
- 后续合同在同一客户档案、合同类型和代表立场下推荐已确认的口径，并显示来源合同、风险项和版本。修改范围后重新核对，显式选用的版本才进入审查。

## [0.5.3] — 2026-12-08 案内追问与补料复审（候选）

- 可在原风险项记录追问，补填可核对的答复与来源。确认后从原处发起补料复审，并在新旧轮次间返回。同一版答复重复发起会打开已建轮次。
- 补料复审生成新候审双稿，逐项决定重新确认。原轮次的决定与正式稿可继续查看、下载。
- 保存追问或答复后保留原卡片的展开状态。正式稿生成结束后可从已批准的决定保存客户口径。
- 候审报告在模型遗漏条款标题时显示可核实的定位提示，全文事项和无法定位的条文明确标出。

## [0.5.2] — 2026-12-08 逐项依据与客户档案（候选）

- 可为委托方建立和选用档案，记录主要业务和常见交易。合同签约方仍供人工核对。
- 风险项可展开查看当前审查引用的材料、状态与口径版本。全文事项明确标出无单条原文定位。
- 从已批准的逐项决定概括并确认可复用的客户口径。下一单按客户档案、合同类型和代表立场推荐，显式选用才生效。已启用的口径可在设置中编辑或停用，历史案件保留当时版本。

## [0.5.1] — 2026-12-08 审查材料与审查口径（候选）

补充了[客户记忆与逐项复核的调研](docs/research/2026-12-08-contract-review-products.md#五补充调研客户记忆怎么进入工作台)，实施状态见任务卡。

- 确认设置时先选合同大类，「本轮重点」改为多行并前移，可写明本轮要核对的事项。所选大类用于匹配口径，并为本机 Skill 的分析指导补上该类的优先审查顺序。
- 新增「本轮材料」：可粘贴文字、选择 UTF-8 的 `.txt`／`.md`／`.eml`，或粘贴、拖入、选择 PNG／JPEG 截图。邮件只提取主题、收发件人与正文，附件与传输编码不进入材料，编码的中文主题会解码显示；正文无法可靠提取时回退为原文并提示删减。截图在本机内存中识别、不写入磁盘，识别文字可修改，勾选核对后才纳入分析；识别失败、截图超过 5 MB 或识别繁忙时保留来源并可手动输入。每份材料可标注类型、来源和状态（已确认／我方要求／对方提议／待核实）。
- 新增客户口径与行业口径：记录主题、首选立场、退让立场、需确认事项与来源，可新增、编辑和停用。按填写的客户或行业与合同类型列出可用口径，需显式选用；确认设置后可在「本轮已确认的审查设置」回看本轮材料与口径版本。
- Host 在确认设置时校验口径的启用状态、范围与版本，过期或不适用的提交会被拒绝并说明原因，案件保持未确认状态。已开始的审查使用确认时的版本。
- 没有材料或没有口径时流程与之前一致；旧记录不受影响。内部沟通材料不进入正式交付回合，也不经跨插件桥面外传。
- 实测与边界见 [CC-DSH-010](status/TASKS.md#cc-dsh-010--审查上下文与审查口径2026-12-08)。

## [0.5.0] — 2026-12-07 合同初读、候审与定稿（候选）

- 选择本机 DOCX 后先查看原文与可识别的签约方，再确认审查立场、目的、口径、署名及补充信息。
- 复用合同审查 Skill 生成候审修订稿和意见书。工作台提供对照原件、下载双稿、逐项复核与正式定稿。正式意见书使用人工确认的风险等级，按复核结果更新草稿摘要。
- 新记录按已确认的合同和设置继续。源稿换版形成新记录。候审稿失效、生成失败或宿主中断时可从相应阶段恢复。
- Host 与 Client 依赖对齐官方安装版 `0.2.2-rc.5`。候选状态与实测边界见 [CC-DSH-008](status/TASKS.md#cc-dsh-008--合同初读审查设置与待审批稿2026-12-07)。
- 逐项复核中未提交的处理方式、等级和备注在切换记录、刷新与宿主重启后保留；「全部按建议」覆盖已修改项前先确认，「忽略」需确认该项不进入修订稿和意见书。
- 操作区顶部显示当前步骤与本阶段可执行的动作，批准操作固定在底部；候审失败、正式稿失败与分析中断各自提供对应的恢复入口。列表支持搜索与计数，断线时显示提示。
- 实测与边界见 [CC-DSH-009](status/TASKS.md#cc-dsh-009--工作台信息架构与决定保护2026-12-07)。

## [0.4.3] — 2026-10-09 记录管理与文档适配（已部署）

- 审查记录支持右键/更多菜单删除及恢复，保留原合同、交付文件和审计历史；运行和准入期间拒绝删除，其他窗口通过事件同步列表。
- 文档与状态独立加载；缺失、损坏 DOCX 显示短提示及重新读取入口；切换记录会清理旧文档，迟到 Word 渲染不会覆盖当前对象。
- Word 默认适合容器宽度，可切换实际大小；窄主区与简版长表格/路径适配。恢复旧记录后仍可选中和显示。
- 合成 DOCX 浏览器、安装版隔离鉴权 Host、299 项测试及构建通过；部署回执与未验边界见[验收记录](docs/acceptance/2026-10-09-record-controls.md)。

## [0.4.2] — 2026-10-08 工作台连接修复（2026-10-09 已部署）

- 合同审查入口移至官方全局面板，与插件/常驻任务同区；在主区域复用工作台，不再注册底部入口。页面模式保留侧栏导航，Tab 不受弹窗约束，关闭回当前聊天；按主区宽度切换窄屏。合成浏览器验证见[入口验收](docs/acceptance/2026-10-08-global-panel.md)；2026-10-09 实际 Desktop 页面部署通过，见[部署回执](docs/acceptance/2026-10-09-page-audit.md)。

### Fixed

- 修复安装版 DSH 0.1.7-rc.2 中工作台 generic RPC 注册触发 `webServer without inject`、页面查询返回 HTTP405 的问题：通过官方 `/api/contract-copilot.<endpoint>` 精确 Fetch 路由承载 RPC，保持官方信封、请求 schema、Cookie 与 Host/Origin 鉴权。
- 工作台等待 Connection/WebServer 双依赖；显式持有路由 disposer，依赖撤回、重新提供和插件卸载时释放/恢复自有路由。
- Host/Client 一起重建；2026-10-09 已替换实际 Desktop 旧 0.3.0 加载入口并验证主页面/列表。完整模型业务链仍 NOT_VERIFIED。新增可复跑的安装版 Host 消费验证与信封/命名空间回归，详见[本轮记录](docs/acceptance/2026-10-08-workbench-host.md)。

## [0.4.1] — 2026-10-03 DSH 插件列表显示名修正

### Changed

- 包名 `@yangweixin/dsh-contract-copilot` → `@cat-xierluo/dsh-contract-copilot`（与 GitHub 主仓/镜像仓地址 `cat-xierluo/dsh-contract-copilot` 对齐）。DSH 插件详情页的包名 code 行显示的就是包名（也是安装 spec），改 scope 后该行即显示为仓库地址形式。npm 上新旧两名此前均无发布（404），无占用冲突；旧名安装（tarball/git）需卸载后按新名重装。
- 新增 `locale/en.json`（`meta.title: "dsh-contract-copilot"`，经 `exports["./locale/*"]` 对外解析）：DSH 插件详情页/列表的标题此前回退到 package.json `name`（含 scope 全名），现显示无前缀的真实名 `dsh-contract-copilot`。描述行仍回退 package.json `description`，不变。
- `cordis.patch.yml` row `name`、`tsdown.client.config.ts` client 工件 banner `PACKAGE_ID`、`docs/ARCHITECTURE.md` 同步改为新包名（lint §2 要求 patch row name 与 package.json name 一致，否则 Loader 解析不到；banner id 须与模块名一致，否则浏览器端模块注册表加载不到 client 工件）。
- package.json 补 `repository` 字段指向 `github.com/cat-xierluo/dsh-contract-copilot`（subtree 派发镜像仓）；`files` 增加 `locale` 目录随包分发。

## 2026-09-30 Maintenance（镜像仓卫生与 README 重写）

- 镜像仓 `cat-xierluo/dsh-contract-copilot` 清理（用户确认）：关闭旧开发线 PR #4/#11（评论指向 dsh-plugins 侧 CC-DSH-002 接续线）；删除 5 个旧开发线远端分支（`ci/diagnose-force-edit-oom`、`codex-cc-agent-progress-isolation-0908`、`contract-copilot-v301-assets`、`feat-v5-quality-hardening`、`fix-cc-v5-async-docx-extraction`），各头端 SHA 均由导入 bundle（dsh-plugins `docs/evidence/contract-import-20260929/source-history.bundle`）保全，镜像仅存 main 与标签 `v0.1.0`；GitHub About 文案重写为面向读者的功能 + 主从说明，Projects 关闭、Issues 保留。
- README 面向镜像读者重写：主从关系与验证状态上移为顶部横幅；新增「功能一览」；「快速开始」标注 v0.3.1 验证来源与 v0.4.0 NOT_VERIFIED 边界；修复失效的 `参考项目/deepseek-harness/AGENTS.md` 链接脚注与「原 skill」相对路径表述；「项目协议」前言改为镜像语义。

## [0.4.0] — 2026-09-29 DSH 运行时对齐 0.1.7-rc.2

### Changed

- `@deepseek-ai/dsh-*` 依赖（dependencies 与 devDependencies）由 0.1.2-rc.1 全量钉定到 **0.1.7-rc.2**，与真实安装的 DSH Desktop 2.0.15 内嵌运行时一致，消除双版本漂移；cordis devDep 对齐内嵌 4.0.4（peer `^4.0.2` 不变）。移除 devDep `@deepseek-ai/dsh-code-runtime`（npm 无该版本分发且源码零引用）。
- 消息 source 适配 0.1.7 的 merge-extensible 模型：上游移除共享 `kind: 'plugin'`，新增 `src/message-source.ts` 以声明合并注册本插件自有 kind **`contract-copilot`**（沿用 dsh-llm `ContextFormed` mixin，`form: 'snapshot' + sections` 形状与旧 plugin kind 等价）；pre-step 进度注入与 Agent followup 调用点同步改写。
- `connection.fetch.register` 补 0.1.7 必填字段：工作台 events / download 两条 GET/HEAD 路由显式 `requestBody: 'buffered'`。
- 版本 0.3.0 → 0.4.0（不占用旧 README 历史描述中从未发布的 v0.3.1 语义）。验收记录见 `docs/acceptance/2026-09-29-runtime-0.1.7-rc.2-alignment.md`（typecheck×2 / build / vitest 267/267 / 版本匹配 lint 0 FAIL；真实桌面装载 NOT_VERIFIED）。
- 文档：README 与 AGENTS.md 头部固定**主从关系声明**——dsh-plugins `plugins/dsh-contract-copilot` 是唯一权威源，独立仓 `cat-xierluo/dsh-contract-copilot` 仅为 subtree 派发镜像、禁止直接修改（2026-09-29 用户明确，随 subtree 同步到镜像仓）。

## 2026-09-29 Repository integration

- 本副本以完整历史 subtree 纳入 dsh-plugins；原 main 提交、分支历史与未提交改动保全。补充新的任务与同步入口，产品源码、锁定依赖、版本与 Python 行为不变。DSH 0.2 Desktop 适配待 CC-DSH-002 验收。

本文件记录本仓库已交付的用户可见变化。

## [Unreleased] — 推进中

### Fixed（2026-09-10，main 输出收集保尾上限）

- apply 的 Python CLI bridge（`src/python-bridge.ts` `runApplyCli`）子进程 stdout/stderr 收集改为每流独立、UTF-8 字节计量、保尾的 8MiB 上限：超限后继续排空管道，保留的是最新尾部——判类标记（完整性失败块/「存在失败项」都是 `SystemExit(1)` 前最后写入 stderr 的内容）与 `parseStdout` 的收尾 summary 行（产物路径/执行统计）在真实截断后仍存活，分类与产物解析不因超限降级；取消、进程树 TERM/KILL、forced settle 语义不变。此前保头截断在超限时恰好丢掉这些尾部标记（Q46 审查 F2）
- 新增真实超限行为测试（Q46 审查 F1）：`tests/python-bridge.integration.spec.ts` 以 fixture skillRoot + `sh` 子进程经真实管道向两流各写约 9.5MiB，证明两流独立封顶 ≤8MiB、前部 filler 被淘汰、退出前尾部标记仍驱动 `classify`/`parseStdout`；红绿证据：收集器临时改回保头方向后该测试失败（保留前部 filler、丢尾部标记），恢复保尾后 21/21 绿

### Maintenance（2026-09-10，分支与 worktree 二轮清理）

- 分支与 worktree 二轮批量清理（用户会话内确认，含 g14 树）：删除 13 个已结算/被取代 worker worktree 与 11 条本地分支 ref（worktree 18→5、本地分支 20→9），判定依据为编排 receipt 终态（g11–g13 全部 consumed/released、g14 terminal_missing 零产物）、tip 可达性（交付头经保留分支覆盖）与内容等价核验（governance-repair 树内四文件脏 diff 与已提交 `988d344` 逐字节一致）。16 个 session 证据先归档至 `.git/orchestration/cc-audit-20260908/archive-<session>/` 再删树；分支删除均按 expected-tip 绑定校验。保留：main、feat-v5（PR #4/#11 base）、`glm-cc-q46-main-tail-g12`（b4a126a 交付头）、`glm-cc-pr4-tail-cap-g12`（c086b47 PR #4 冻结候选头）、PR #11 head、governance-r2（988d344 待复审）、execution-r1（停车门冻结资产）、`ci/diagnose-force-edit-oom`（定界续接载体）、PR #4 head 同名本地 ref；远端分支全部不动（`origin/fix-cc-v5-async-docx-extraction` 为 PR #4 关联分支）。g14 recovery 凭证的 worktree:preserved 由本清理取代，恢复按 resumeConditions 新建 worktree 即可。详见 `branch-cleanup-20260910.json`。无产品代码变更。

### Maintenance（2026-09-09，PM 交接与验收状态）

- 当前 Codex 任务接任唯一 PM，完成原 GLM PM 交接并恢复 10 分钟 heartbeat；任务源补齐两份独立 review 的有效提交与证据、已完成 reviewer 的资源释放，以及合并前仍待处置的取消路径和治理续接问题。未合并或发布产品变更。
- 将取消路径 N1 纳入合并前返修并建立排队任务；补齐进度隔离独立 review 的机械验收记录，明确区分代码审查通过、云端检查缺失和真实工作台尚未验收。
- N1 返修的独立 GLM 复审通过，71 项定向测试及类型检查证据完成机械验收，已释放实现及复审 Worker 的运行资源。该结论限于冻结候选的 N1 与累计生命周期修复，完整 PR #4 和真实工作台仍待验收，尚未合并产品修复。
- 补齐 PR #4 完整源码候选验收任务，区分已验收的取消逻辑和待审的抽取、配置、Host 接线；后续仍需打包与真实工作台验证。
- 记录 PR #4 独立审查连接中断后的暂停与原会话保留策略；校正生命周期总卡的 N1 已验收状态，未将未完成审查或外部故障写作产品交付。
- 派发独立 GLM 执行 PR #11 的打包和真实多 Agent 工作台验收，并将该任务纳入 PM heartbeat；保留两项暂停会话，未将源码审查通过等同于运行时验收或产品发布。
- 明确 PR #11 验收可使用隔离的本地确定性模型服务，保留真实工作台、Agent 和持久化链路及零合同外发边界；尚未形成运行时通过结论。
- PR #11 运行时验收因脚本内额外安装与全量 skill 复制暂停，已停止对应 worker 和已识别的遗留服务、释放运行租约并暂停 heartbeat；保留证据待安全处置，不视为验收通过或产品交付。
- 用户授权继续稳定性恢复后，将 PR #11 验收拆成“安全脚本设计 → 独立审查 → 全新隔离运行”三个串行门；首个 GLM 子任务仅产出执行前脚本，不安装或启动任何运行资源。
- 首个安全脚本任务通过价值门，但 GLM 额度为 0% 时派发在零资源副作用阶段被拒；任务保持 ready，改由 heartbeat 在额度恢复后重试同一冻结合同，不绕过判停线或换用其他模型。
- GLM 额度恢复后已按原冻结合同派发安全脚本 Worker；独立 worktree、Dispatch、终端与 provider lease 身份已核对，未授予安装或启动运行时服务的权限。
- 安全脚本候选通过静态交付门并完成资源结算，随后已交给不同 Dispatch/Session 的 GLM reviewer 做只读安全审查；脚本尚未执行，PR #11 运行时仍未验收。
- 安全脚本独立复审正式 ACCEPT 并完成资源结算；随后派发新的 GLM Worker，只在冻结候选上准备 tarball、全新私有 DSH profile 与可复核 manifest。安装、manifest 复核和 runtime 启动保持串行分离，当前仍未执行脚本或形成真实工作台通过结论。
- profile 准备首轮在候选包生成后因安装命令 shell allowlist 快照缺口 fail-closed；已结算该 Worker，并以全新 Task/Dispatch 只续做私有 profile 与 manifest。资源复查同时收束两个此前遗漏的旧 unsafe runtime 孤儿进程及其回环监听器；未删除旧证据、未启动当前 runtime gate。
- 恢复 Worker 已从冻结 tarball 建立全新私有 DSH web profile，并通过实体哈希、realpath、依赖与资源零增量检查；准备者资源已结算。现由不同 GLM reviewer 只读复核 manifest 与运行前假设，脚本仍未执行。
- profile/manifest 独立复审正式 ACCEPT；Orca runtime 两次重启后由唯一 PM 恢复 generation 4 控制面，并在保全 worktree 进度的前提下并行续接三个 GLM 5.3 Flash Worker：PR #4 完整源码候选复审、治理候选恢复提交、PR #11 单次真实 runtime gate。三者均使用独立 worktree 和冻结合同，当前仅表示任务已启动，不表示产品验收或合并完成。
- Orca 随后第三次重启，三个恢复 Worker 同时失去终端且均无正式 Delivery；PM 重绑 generation 5、保全治理四文件 diff及其余工作树，并确认 runtime gate 未留下 owned 进程或指定端口监听。新 runtime 连续一个 heartbeat 周期保持 ready 后，三个 GLM Worker 已在原 worktree 有界恢复，未把控制面中断记为产品失败。
- 第四次 Orca 重启前，治理 Worker 已提交 `988d344` 并正式交付；PM 独立复跑 17 项配置测试、Host/Client noEmit 与 diff-check 均通过并结算资源，后续仍需不同 GLM reviewer。PR #4 与 runtime Worker 因控制面中断暂停；当前系统负载高于恢复阈值，各测试 worktree 同步 Q46 堆顶护栏前不再恢复重负载任务。
- 2026-09-09 晚注销风暴事故排查收口：受控复现确认治理恢复 worktree 无固有 OOM 测试（283/283 全绿，`--bail 1` + 2048 堆顶），21:22/21:52 两次 vitest worker V8 `FatalProcessOutOfMemory` 定性为负载诱导——ORCA 会话恢复路径拉起的全量 vitest 绕过了 `pnpm test` 入口的堆顶护栏（裸入口 fork worker 默认可到 ~4GB）。据此把 2048MiB 合约护栏下沉到 `vitest.config.ts` 的 `poolOptions.forks.execArgv`，任何入口跑测试每个 worker 都带 2048 顶、单 worker 爆只死自己；裸入口以临时 spec 断言 `process.execArgv` 实测生效。见 DECISIONS Q46。
- 分支与 worktree 批量清理（用户确认）：删除 11 个已收口 worker worktree 与 10 个分支 ref（worktree 22→11、本地分支 22→12），判定依据为编排 receipt 终态与 tip 可达性；各 session 证据先归档至 `.git/orchestration/cc-audit-20260908/archive-<session>/` 再删树。保留全部活跃 worker 现场、PR #4/#11 交付链分支、集成分支与远端素材分支；详见同目录 `branch-cleanup-20260909.json` 与 `status/TASKS.md` CC-V5 清理记录。无产品代码变更。
- 负载门曾连续两个 heartbeat 通过后，PM 将 Q46 的 2048MiB worker 堆顶及致命错误诊断报告配置等价同步至治理、PR #4、PR #11 runtime 三个保留 worktree，并把 Run 重绑为 generation 8；派发前负载回升至 27.86，故未启动新 Worker。三个 Q46 同步提交只改变各自验收环境，不改变冻结业务候选或合并结论。
- 负载随后再次连续两轮低于 20，派发前复查为 11.25；generation 8 已并行启动治理独立 review、PR #4 完整候选 review 和 PR #11 单次 runtime gate 三个 GLM 5.3 Flash Worker。机械额度预检的 11% 低于默认判停线，本波依据用户关于重置卡和充足额度的明确指令作限域 override；当前仅表示任务运行中，尚无 Delivery、验收或合并结论。
- Orca runtime 再次切换导致 generation 8 三个 Worker 同时 terminal_missing；精确 Dispatch 资源已释放，worktree 和证据保留。治理审查已写完整 ACCEPT 报告但缺正式 Delivery，PR #4 尚无报告，PR #11 仅复制运行脚本与 manifest 且单次 runtime 预算未消耗。Run 已改由 generation 10 GLM 控制桥接管；此前临时 Codex 控制桥未领取业务任务、现已关闭，后续派发执行者仅使用 GLM 或 MiniMax。高负载及 Q46 新增保护提交同步完成前不恢复 Worker。
- 系统负载恢复后将 Run 重绑至 generation 11 GLM 控制桥；新鲜价值门、额度门（GLM 81%）和内存门（8 个 3 GiB 槽位）通过。本波已启动两个 GLM 5.3 Flash Worker：独立审查 main 的 Q46/OOM 安全基线，以及在 PR #4 候选 `058ce80` 修复 Host CLI 与 force-edit acceptance 的无界输出收集并补真实截断行为测试；两个 Dispatch 均已核对冻结 head、隔离 worktree、输入接收和 active provider lease。重型验证继续强制脱离 Orca 进程树，当前尚无 Worker Delivery、合并或产品验收结论。
- Q46/OOM 安全基线独立审查已正式完成并由 PM 接纳审查交付：实际 2 个 spec 20/20、Host noEmit 与 diff-check 通过，reviewer 未运行重型验证、未修改 tracked 文件，资源已结算。审查同时确认两项必须后续修复的缺口：main 输出上限尚无真实截断行为测试，且保头截断会丢失位于尾部的分类、统计和用户诊断信息；在独立返修与复审前不宣称该安全基线完全收口。PR #4 输出上限 Worker 继续运行。
- PR #4 第一版输出 cap 提交 `4c9cd04` 完成 8 文件范围与 33/33、类型检查、diff-check 的价值后门，但 PM 依据独立审查拒绝冻结该候选：保头截断在真正超限时会丢失退出前的分类标记、产物路径、统计与用户错误尾部。该 Worker 资源已结算，提交保留为下一轮保尾返修起点；main 同类实现也必须补行为测试并改保尾后再独立验收。
- generation 12 已并行启动两个 GLM 5.3 Flash 保尾返修 Worker：一条从 main `f25b041` 修复 Host bridge 并补真实子进程超限行为测试，另一条从 PR #4 首版 `4c9cd04` 同步修复 Host 与 force-edit acceptance collector。新鲜价值、44% 额度和 6 个 3 GiB 内存槽位门通过且未使用 override；两个 Dispatch 已核对冻结 head、隔离 worktree、input accepted 与 active provider lease。当前仍是返修运行态，不代表 Delivery、验收或合并完成。
- main 保尾返修已交付 `b4a126a` 并通过 PM 机械与源码检查：stdout/stderr 各自按 UTF-8 字节保留最新 8 MiB、达到上限后继续排空；真实子进程向两流各输出约 9.5 MiB 的测试证明尾部判类、产物路径与统计仍可解析。2 个 spec 21/21、类型检查、diff-check 和价值后门通过，Worker 资源已结算；该实现仍待不同 GLM/MiniMax reviewer，尚未进入 main。PR #4 同类返修继续运行。
- PR #4 保尾返修也已交付 `c086b47` 并通过 PM 范围、源码与价值后门检查：Host 与 force-edit acceptance 两条收集器均按每流独立 UTF-8 字节预算保留最新 8 MiB，真实超限与多字节边界用例 35/35；类型检查和 diff-check 通过，Worker 资源已结算。随后并行启动两个新的 GLM 独立 reviewer，分别冻结 main `b4a126a` 与 PR #4 `c086b47`；当前仅表示 review 运行中，尚无 verdict、集成或合并结论。

### Maintenance（2026-09-08，交付审计）

- 校正治理与 V5 任务的交付状态，记录并发命令、案件进度隔离、CODEOWNERS 与 CI 环境缺口，并建立 GLM 实现及独立验收任务；已按用户要求接入当前任务的 10 分钟 heartbeat 回访验收，整改完成情况以 `status/TASKS.md` 为准。
- 两项修复已完成 PM 定向复验与交付范围检查；GLM 额度恢复后已派独立 reviewer。任务源记录冻结提交、验收证据及治理 Worker 的续跑授权等待，尚未宣称合并交付。

### Added（2026-09-06，治理三件套 Phase 1 — TASK-2026-09-06-orca-gov-01）

- 新增 `.github/pull_request_template.md`：ELI5 / Summary / Why / What Changed / Linked Issue / Visual Proof / Test Plan / AI Disclosure / Notes / Checklist 十段锚点，PR 描述从纯自由文本变为可机读（模板全文权威来源：`docs/orca-governance-adoption/ADOPTION-dsh-contract-copilot.md` §1.1）
- 新增 `.github/CODEOWNERS`：业务规则层（`/docs/business-rules/`、`/src/plan-review/`、`/src/intake-fields/`、`/src/host-api/contract-types.ts`）路由 `@杨卫薪律师` 审核；核心实现、`/tests/`、CI 与发布配置归 `@maoking`；兜底 `* @maoking`（§1.2）
- 新增 `.github/workflows/ci.yml`：`typecheck` / `test` / `build` 三 job，`on: pull_request` + `push: main`；test job 显式 `NODE_OPTIONS=--max-old-space-size=2048`，把 `7eae439` 的堆顶止血从本机合约固化到 CI runner（§1.3）
- 验证（scoped，不跑全量测试——.github-only 改动不影响测试，全量归宿为 GitHub Actions runner）：三文件存在；ci.yml 含 `max-old-space-size=2048` 与 `typecheck`；CODEOWNERS 含律师路由；`git status` 确认仅新增三文件 + 本条 CHANGELOG，零已有文件改动
- 已知缺口（源自 ADOPTION §1 权威模板与仓库现状的既存冲突，派发指令要求照抄权威文本，留待后续卡/提交补齐）：① package.json 无 `typecheck` 脚本（仅 `typecheck:client`），CI typecheck job 首跑会红；② ci.yml `node-version: 20` 与 engines `>=22` 不一致；③ `pull_request: [opened, synchronize, reopened]` 数组简写不是合法 GH Actions 语法（activity types 须嵌套在 `types:` 下，且这三个恰为默认值）；④ CODEOWNERS 律师路由引用的 4 条路径在仓库内不存在（src 为平铺文件 `plan-review.ts` / `intake-fields.ts` / `host-api.ts`，无 `docs/business-rules/` 目录），按 gitignore 语义这些规则永不命中——律师自动 review 请求不会触发，实际靠兜底 `* @maoking` 与手动 @律师
- 边界：分支保护勾 `test` / `typecheck` 为 required check、fork/branch PR 实测 CI 与锚点可机读属任务卡验收的后续人工步骤，不在本提交内；不修改任何已有源文件、测试、package.json、tsconfig

### Added（2026-09-06，issue 模板 Phase 1 增补 — TASK-2026-09-06-orca-gov-03）
- 新增 `.github/ISSUE_TEMPLATE/01-business-rule-review.yml`（杨律师业务规则审核专用）：schema-friendly 必填字段 `rule_version` / `affected_contract_clause` / `repro_docx_path`（字段约束显式要求脱敏/合成 DOCX 样例，防客户敏感信息入库）+ `details` 审核意见；title 前缀 `[Business rule]: ` 与顶层 label `business-rule` 双轨编码
- 新增 `.github/ISSUE_TEMPLATE/bug_report.yml`：`module` dropdown（intake / plan-review / docx-view / python-bridge / session，字段 description 内置 src 模块映射并引导规则类问题走业务规则审核表单）+ `os` + `details` 必填；`[Bug]: ` 前缀、`type: Bug`、`labels: ["bug"]` 三处冗余编码
- 依据 `docs/orca-governance-adoption/ISSUE-LIFECYCLE.md` §6.2 落地；按卡 03 边界不建 labeler workflow、不建 other.yml；仓库设置"Issues must be created from a template"与 fork 实测（module dropdown 渲染、CODEOWNERS 路由）需维护者在 GitHub web UI 完成后方可收卡
- 验证：scoped 自检——两文件存在、三字段 id 与 `module` 五选项/`[Bug]: ` 前缀/`labels` 关键结构齐全（`grep` 逐项核对）；零源码/测试改动，未跑全量测试套件

### Fixed（2026-09-06，vitest 状态污染根治 — TASK-2026-09-06-orca-gov-02）
- 新增 `vitest.config.ts`：全局 `hookTimeout: 30_000`——2026-09-05/06 崩溃循环期间 agent-coordinator 6 连败的真实形态是 beforeEach 里派生真实 python3 超过 vitest 默认 10s hook 上限；30s 与真实子进程用例的 testTimeout 对齐，不改 pool/worker 数
- `tests/docx-extract.spec.ts` 重写隔离契约：beforeEach 把进程级 TMPDIR 重定向进独占 mkdtemp 目录，afterEach 还原环境后断言零 `cc-docx-*` 残留——残留从"事后观察"变为确定性断言，且不受历史运行（进程被杀来不及清理）留在系统临时目录的陈旧条目影响；fixture 生成改用 `docx-fixture.ts` 的 python3 stdlib zipfile（旧 makeDocx 的 `|| true ||` 回退分支永不执行，python-docx 缺失时静默产出缺失文件）；真实子进程用例显式 30s 超时
- `AGENTS.md` 新增"claude 会话跑测试的限定"：agent 会话跑单 spec 或 `--bail 1` 早停，不直接 `pnpm test` 跑全量；全量留给与 CI 一致的受控场景；`NODE_OPTIONS=--max-old-space-size=2048` 堆顶为合约级护栏不得移除
- 验证：守卫自检（注入假 `cc-docx-*` 残留）确认断言会红后删除自检文件；受控环境全量 3 连跑 266/266 全绿（每轮 ~1.4s）、零残留断言失败、零崩溃报告；`$TMPDIR` 无新增残留（历史现场 5 个 `cc-docx-extract-*` 与崩溃报告时间戳一一对应，为归因物证）；dsh-plugin-lint 已跑，10 FAIL 均为 §5 client 构建产物存量问题、与本次改动无关
- 边界：不动 `src/` 产品代码；不移除堆顶；CC-V5-004 异步抽取（Q44）合入后 docx-extract.spec 以该分支异步版为准

### Planning（2026-09-06，orca 治理调研材料落库）
- 新增 `docs/orca-governance-adoption/` 目录，包含 11 份调研文件（`HANDOFF.md` / `SUMMARY.md` / `CHECKLIST.md` / `REPORT.md` / `ISSUE-LIFECYCLE.md` / `PR-LIFECYCLE.md` / `RELEASE-GOVERNANCE.md` / `MAINTAINER-WORKFLOW.md` / `UPDATE-INDEX.md` / `ADOPTION-folia.md` / `ADOPTION-dsh-contract-copilot.md`，与桌面源 byte-identical，共 2782 行）；为 orca 治理体系在 dsh 仓库的完整归口，桌面 `~/Desktop/orca-governance-adoption/` 未来不可达不影响
- `status/TASKS.md` 顶部追加 5 张任务卡（`TASK-2026-09-06-orca-gov-01`–`05`）：PR 模板+CODEOWNERS+CI baseline / vitest 状态污染根治 / issue 业务规则模板+module dropdown / 路径感知 pr.yml+verify required / 元调研收口——不修改版本号、不实现任何源码或 workflow 改动
- 调研背景：dsh vitest 套件 2026-09-05 深夜 + 09-06 14:25 / 15:16 / 15:31 / 16:32 四轮 OOM 崩溃循环的真正根因已定位为"会话侧状态污染"（22% 失败率 + docx-extract 临时目录残留 + agent-coordinator hook 超时），堆顶防护（commit `7eae439`，`NODE_OPTIONS=--max-old-space-size=2048`）是合约级保留的次生防护；根治方向由 `status/TASKS.md` 卡 02 跟踪
- `docs/orca-governance-adoption/HANDOFF.md` 顶部加 dsh 仓库入口声明：显式指向本目录 + 5 张任务卡，让接手 agent 一打开仓库即能找到完整调研材料

### Added（2026-09-05，工作台体验基础）
- DOCX 批注获得内容派生的稳定锚点和可持久传输的定位元数据；简版正文同步输出可选择的锚点标记，无法精确定位时返回确定性降级原因
- 新增纯客户端批注导航控制器，统一稳定选择器解析、滚动、焦点、瞬时高亮清理和结构化未命中结果
- 新增类型完整的中英文工作台词典，以中文为键集事实源，并在编译期核对英文键、逐键插值参数和业务枚举覆盖

### Changed（2026-09-05，工作台壳层）
- 工作台视觉统一使用 DSH 官方主题变量；窄屏由隐藏操作栏改为任务、文档、操作三栏切换，所有区域保持可达
- 工作台对话框补齐初始焦点、Tab 环、执行中 Escape 门控和关闭后焦点归还
- 工作台产品文案统一由 typed locale 字典提供；未知或不可用浏览器 locale 确定性回退中文
- Word 预览启用原生批注渲染；侧栏批注与 Word/简版正文可双向选择、滚动、聚焦和瞬时高亮，未命中时给出本地化状态且不误跳
- 侧栏渲染全部批注并以作者短名和正文摘录组成辅助名称；切换审查会话时清理旧批注导航状态
- 同时兼容 `docx-preview` 的原生引用元素和 run-style `.docx_commentreference` 占位元素；后者从相邻范围结束标记恢复批注 id，并增强为可见、可聚焦且支持 Enter/Space 的入口
- 工作台专属 Agent 的分析回合由 Host 注入有界合同正文与最小审查指导，不再要求 DSH Web profile 开放通用文件或 skill 工具；伪造边界标记会被隔离，提取失败或正文为空时在创建 Agent 前显式失败

### Fixed（2026-09-05，验收修复）
- 简单视图点击侧栏批注恢复正文定位：导航控制器支持逐次视图绑定选项后，`data-cc-anchor` 打点属性随跳转传递；此前 Workbench 把它丢在共享 navigator 之外，简单视图每次跳转都按默认属性寻址而未命中（Word 视图经注释标记命中，不受影响）
- 批注跳转的短暂高亮在 Word 与简单两套视图真实可见：导航控制器一直输出 `cc-comment-flash`，但从未有对应 CSS；现以纸面静态琥珀底色加描边限定在两个文档容器内，明暗主题下均可读
- 批注导航请求的已处理水位随案件切换复位；A→B→A 返回旧案件后不会把新请求误判为已消费，同一案件重复激活也不会清空仍有效的导航状态
- 简版文档挂载点现在绑定 `simpleHolder`，侧栏跳转能取得实际正文根节点并命中稳定锚点；源码接线回归同时保护 Word 与简版两个 holder ref

### Testing（2026-09-05，工作台体验基础）
- client typecheck、16 个测试文件 266 项测试和 Node/Client build 通过
- 候选 `cfcfb77` 以 tarball 安装到 DSH `0.1.2-rc.1` 隔离 Web profile；真实浏览器通过明暗主题、窄屏页签、Escape 焦点归还、Word/简版侧栏前向定位与正文反向选择、A→B→A 和同案件重复激活复验
- 正式 `dsh-plugin-lint` 输出 `0 FAIL / 3 WARN / 0 NOT_VERIFIED`；三项 WARN 已按真实 tarball boot、typed locale 与历史决策语义完成人工处置
- 最终 GUI GIF 已绑定 SHA-256 `3f19a70ea655b5a1f1969349bd309957122cb3b63d578779c4549009c068aace`；未参与实现的 GLM reviewer 在 PR 头 `cdcbbcca69dbaff768d98fe450f9a86ba7fa6ca2` 给出 `ACCEPT`，结构化角色分离与 merge-gate 均通过
- 收口后重打包 SHA-256 为 `713d73025ac3e243e7fc29df6e9a34e499926a9dd15ec2c3d29457c98a8835d1`；与浏览器验收包相比仅 README 状态变化，运行载荷逐文件一致

### Planning（2026-09-04，工作台体验收口）
- 将暗色主题、窄屏操作区和对话框焦点统一划为工作台壳层任务，将 DOCX 批注稳定定位划为独立 Host/协议任务
- 批注双向跳转在两项基础验收后单独集成，避免并行任务同时修改工作台主组件
- 更新路线图、任务源和 Q41，明确使用 DSH 主题变量、typed locale 字典以及真实浏览器候选证据
- 将只读研究收敛为两个可复用工程资产：纯客户端批注导航控制器，以及类型完整的中英文工作台词典；最终浏览器验收仍由独立 reviewer 执行

### Docs（2026-09-04，工作台交互原则）
- 明确 DSH 的 Agent、Session、Tools 和状态事件是细粒度工作台交互的运行基础，并由 ContractSession 投影为可持久化、可操作、可审计的案件状态
- 明确可观察运行过程不等于模型隐藏思维链；新交互必须对应可恢复业务状态或授权门

### Planning（2026-09-04，律师决策工作台）
- 确认 `0.3.0` 采用案件专属 DSH Agent：工作台负责建案、启动分析、等待律师和恢复交付
- 确认 analyze 后设置不可绕过的律师决策门，并以 plan hash 约束批准有效性
- 确认第一版 finding 支持按建议处理、仅批注、仅意见书、忽略、风险等级调整和内部备注
- 设计与执行清单见 `docs/plans/2026-09-04-lawyer-decision-workbench-design.md`、`status/TASKS.md`

### Added（2026-09-04，律师计划批准门）
- ContractSession 新增可选 `planReview`：保存当前计划 hash、逐 finding 决定、批准 hash 与追加式审计历史
- 工作台协议新增 plan approve RPC；任一 finding 未决定、未知或重复决定、旧页面 hash 均以稳定领域错误拒绝
- 四种决定确定性投影到获批 plan：保留建议、仅批注、仅意见书或从执行计划忽略，并支持风险等级覆盖和内部备注

### Added（2026-09-04，案件专属 Agent）
- 工作台新增分析、交付和取消命令，直接创建或恢复案件专属 DSH Agent，不要求律师返回聊天窗口补发指令
- Agent 分析阶段停在待律师决策，批准后由同一 DSH session 继续修订与交付；工作台持久显示运行、等待、失败和完成状态
- 同一案件只允许一个在途命令；取消、插件卸载和结果投影均等待 Agent 实际进入 idle
- 新建 Agent 继承 DSH 当前默认模型选择；首次创建失败保留错误但不产生无效 session 关联，重试仍可重新创建

### Added（2026-09-04，律师决策界面）
- 工作台改为“前置信息、风险分析、律师决策、修订交付、完成”五阶段，并展示 Agent 运行、等待、失败和已交付状态
- 每项风险卡可选择四种处理方式、调整 P0/P1/P2 等级并填写仅内部留存的律师备注；全部按建议仍生成逐项决定
- 计划全部决定后可一次完成批准和交付派发；运行中可取消，已批准但派发失败时可按原方案重试
- 空 finding 计划仍可显式批准；页面刷新后从业务 session 恢复当前决定，计划 hash 变化时丢弃旧页面草稿

### Security（2026-09-04，律师计划批准门）
- `contract_copilot_apply` 在 Python 启动前强制检查律师批准和文件 hash；未批准或批准后被改写的计划无法执行

### Fixed（2026-09-04，浏览器验收）
- 前置信息自由文本输入框使用问题正文作为辅助标签，键盘和辅助技术可直接识别输入目的
- Agent 到达“等待律师决策”或“已交付”后清除旧的运行中提示，避免持久状态与临时消息相互矛盾

### Changed（2026-09-04，DSH 0.1.2 迁移）
- 依赖从 DSH `0.1.0-rc.7` 升级到 `0.1.2-rc.1`，客户端由已移除的 `dsh-client-runtime` 迁到 connection、ui-renderer、ui-sidebar
- 工作台入口由手动追加 sidebar DOM 改为官方 `sidebar.footer.action`；折叠和展开侧栏均有对应显示
- Host 数据面由未认证 `/contract-copilot/*` HTTP 路由改为 Connection 认证 RPC，以及 `/api/contract-copilot.events`、`/api/contract-copilot.download` 精确 Fetch 路由
- 工作台新增“前置信息 → 分析与风险 → 修订与批注 → 交付与复审”四阶段进度，以及最近八条工具状态跃迁
- `workbench` 配置收敛为 `enabled`；删除已无意义的 `port`、`host`、`autoOpen`

### Security（2026-09-04）
- 工作台状态、文档渲染、表单提交、实时事件和 DOCX 下载统一复用 DSH Host/Origin fence 与签名 Cookie 认证
- RPC payload 对路径、session ID、答案数量与长度做显式校验；下载只接受 GET/HEAD 和固定产物类型

### Testing（2026-09-04）
- 候选 `e287ee2` 从 tarball 安装到隔离 DSH `0.1.2-rc.1` Web profile；使用脱敏合成合同和本地 replay provider 跑通 Agent 分析、律师批准、真实 Python apply、finalize 与双 DOCX 交付
- 浏览器验证批准前禁用、逐项决定后解锁、修订高亮、批注、交付统计和下载入口；DSH 重启后已交付状态、决定及批准锁完整恢复
- 正式 dsh-plugin-lint 五层审查通过，机械结果为 `0 FAIL / 0 WARN`；候选截图与报告见 `docs/acceptance/2026-09-04-lawyer-decision-workbench.md`
- 新增工作台纯投影与直接 tool 入口测试，覆盖五阶段、漏项禁用、决定字段规范化、空计划、精确 session 复用和未批准 apply 拒绝
- 13 个文件 103 项完整测试、真实 Python spawn、Node/Client build 与 `pnpm peers check` 通过
- 新增确定性 Agent 生命周期测试，覆盖 create/resume、busy、创建失败重试、批准后交付、取消和 teardown；不依赖固定 sleep
- DSH 运行时及测试 peer 依赖统一到 `0.1.2-rc.1`，`pnpm peers check` 无版本混装
- 新增 Host/Client 工作台测试，覆盖 RPC、错误传播、路由注册、SSE 生命周期、Unicode session ID 和 DOCX GET/HEAD 下载
- 真实 Python spawn 集成测试改用独有临时配置与归档目录，避免改写用户的 Contract Copilot 配置或 archive
- `pnpm run build`、9 个文件 80 项完整测试与 dsh-plugin-lint 机械层通过
- 候选 `943b1b7` 从真实 tarball 安装到隔离 DSH home 并启动 Web profile；匿名 RPC、事件、下载请求均返回 `401`
- 浏览器验收通过：官方侧栏入口、四阶段、最近操作、Word 正文、批注、发现、表单与下载入口均可见；证据见 `docs/acceptance/2026-09-04-dsh-0.1.2-workbench.md`

### Build（2026-09-04）
- 候选版本升级为 `0.3.0`，用于绑定 tarball、DSH profile 与浏览器验收证据
- 客户端 tsdown 配置改用 DSH 0.1.2 的 `deps.neverBundle/alwaysBundle` 与 `outputOptions`，并把 React 类型对齐到 React 18
- 新增受版本控制的 pnpm 锁文件，并仅允许 `esbuild` 执行安装脚本
- 完整构建先清理本包 `lib/`，防止已删除源码的旧 JavaScript 混入发布 tarball

### Added（2026-08-19 第二轮）
- **A1 产物下载**：工作台右栏一键下载审核修订版/审查意见书 DOCX（流式 + `filename*=UTF-8''` 中文文件名）
- **A2 SSE 实时推送**：`/events` 端点 + client EventSource——store 变更即时上屏，轮询降为 10s 兜底
- **A3 再审入口（§9.5 UI 化）**：delivered session 右栏输入新版合同路径 → POST `/recheck` 更新 session 指向 → 用户让 agent resume+analyze
- **C1 client typecheck**：`tsconfig.client.json`（DOM + react-jsx）+ `@types/react`；类型上补齐 `@deepseek-ai/dsh-client-ui-conversation` devDep + `dsh.client.inject`（SlotMap 声明合并 + 加载顺序双保险，better-sidebar 同款做法）
- **加固**：POST body 1MB 上限（防无界 buffer）
- **D 源 skill 文档修正**（legal-skills 仓库）：版本戳 1.6.1→1.6.3、移除不存在的 `--skip-integrity-check` 描述

### Fixed
- host-api：`ctx.effect` 回调须返回 disposer（`() => () => {...}`）；shorthand `handler` 引用错名（boot fail-loud 即时暴露）

### Added（2026-08-19 第一轮）
- **工作台表单→agent 消费回路 e2e 闭环**（2026-08-19）：intake blocked → 表单答案（pendingAnswers）→ agent 无参重调 intake 消费（Q33 复用 blocked session，sessionId 不变）→ analyze(force_edit) → apply 4/0/0/0 → finalize
- **V3 接线**：intake 写入 `dshSessionId`（`exec.agent.id` 即 DSH session id）
- `tests/python-bridge.integration.spec.ts`：runApplyCli 真实 python3 spawn 的 success 路径集成测试（无 defusedxml 环境自动跳过）

### 已知限制
- **V4（HMR）不支持**：out-of-tree 插件重建 client bundle 后需重启 dsh web（见 DECISIONS Q34 / DSH-PLUGIN-REFERENCE）
- **v2 插件 UI（DSH 原生路径）落地并实测**（2026-08-19）：
  - `package.json` 声明 `dsh.client`（platform web, inject runtime）+ `exports["./client"]`
  - `src/client/`（浏览器 half）：会话头部"📋 审查工作台"按钮 + 三栏工作台对话框（session 列表实时轮询 / Word 文档视图含修订高亮与批注气泡 / 状态·统计·产物·审查发现·确认表单），挂载 `conversation.session.header.utilities`
  - `src/host-api.ts`（host half 数据面）：`ctx.get('webServer')` 可选注册 `/contract-copilot/*` 同源路由（state/detail/document/answers），headless 下自动跳过
  - `tsdown.client.config.ts`：复刻 harness closure-factory 工件契约（banner 构造 module/exports、cjs、平台模块 external）
  - **浏览器实测**：web profile 安装 → `__DSH_BOOT__` 注册 → bundle 下发 → 按钮渲染 → 对话框三栏 + 合同正文 + 批注 + 审查发现全部正常（截图验证）
- **协议文件建立**（2026-08-19）：`README.md` / `AGENTS.md`（`CLAUDE.md` symlink）/ `docs/ARCHITECTURE.md` / `docs/DECISIONS.md` / `docs/ROADMAP.md` / `docs/DSH-PLUGIN-REFERENCE.md` / `CHANGELOG.md`
- `src/docx-view.ts`（OOXML→HTML 渲染器）+ 集成测试（真实 python3 抽取，回归 ESM 内联 require 漏网 bug）；`src/session.ts` 事件订阅、`intakeMissing`/`pendingAnswers` 交互回路

### Fixed
- client bundle 工件契约两处对齐：banner 需构造 `var module = { exports: {} }; var exports = module.exports`（否则浏览器端 `exports is not defined`）；cjs 产物在 `"type": "module"` 包内需 `outExtensions` 强制 `.js`
- `extractDocxParts` ESM 下内联 `require('node:fs')` 的 ReferenceError（补集成测试防回归）

### Removed
- **v2 localhost 错路径代码**：`src/workbench/{server,page}.ts`（node:http 自起服务器方向已被否决，见 `docs/DECISIONS.md` Q30/Q31）

---

## [0.1.0] - 2026-08-19

### Added
- **feat: 插件骨架 v0.1** (`ece3fff`)——7 个 defineTool（intake/analyze/list_findings/apply/finalize/inspect_session/resume）+ session 9 态状态机 + Python bridge + pre-step 进度注入
- **feat: analyze 必填 summary 段 + re-analyze 状态扩展 + 修订授权语义文档化** (`f92aaf8`)——e2e 实测后修复三个真实缺口
- **fix: tool 返回值过 compactUndefinedDeep 满足 DSH lossless JSON 校验** (`395af88`)——深度递归剥离 undefined 字段
- **test: 53 → 66 个 vitest 单测** (`37d1fea`)——python-bridge/session/paths/progress/docx-view；+ 修 latestByContractKey 逻辑

### Docs
- **docs: §12 交付形态分阶段** (`f628e80`)——v1 session-first vs v2 插件工作台路线
- **docs: 设计稿 v0.2——审计修订** (`ac00110`)——修 4 处硬伤、补 §5/§6/§7、新增 §1.4/§3.3/§8 Q17-Q25、§9 审计回执
- **docs: DSH plugin 改造设计稿 v0.1（草案，待审计）** (`0910e65`)——brainstorming 初稿

### Verified（端到端）
- **headless profile + 自定义网关 127.0.0.1:8787（OpenAI 协议代理 deepseek-v4-flash）** 跑通全链路：intake → analyze（含 summary）→ apply（真实 Python CLI，成功=3 失败=0 仅意见书=1）→ finalize
- session 状态机完整走完 `intake_done → plan_ready → applying → applied → delivered`
- 产物双 DOCX + skill archive 完整留痕
- Word 修订实测：`force_edit: true` 的 replace 落成 w:ins/w:del 最小差异修订（XML 验证）
- 退码分类实测：第一轮因 plan 缺 summary 段被 integrity 拒绝 → `classify` 正确判 `rejected`
- partial 分类实测：python exit=1 + stderr "存在失败项" + 产物已产出 → classify 判 `partial`
- resume 跨进程实测：new SessionStore 实例按合同名从磁盘命中 `e2econtract-20260818164812` delivered 状态

---

## 格式说明

- `feat`：新功能（用户可见行为）
- `fix`：修复
- `docs`：仅文档
- `test`：测试
- `refactor`：内部重构
- **Verified** 区块：用户/agent 实测过的功能，不依赖静态检查
- 2026-09-10 上午第 5 次 worker OOM（09:21/09:33，主动复现触发）定界与永久修复：诊断报告确认 2.11GB 全在 old space（长期对象累积而非巨型字符串）、爆点为 PR4 候选测试的 vitest worker、`$HOME/.hermes` node；`src/python-bridge.ts` 的 `runApplyCli` 输出收集改为每流独立 8MiB `OUTPUT_CAP_BYTES` 保尾模式（消除无上限 `+= chunk`，并保留输出末端判类与 summary）；`AGENTS.md` 新增「重负载验证与 ORCA 进程树解耦」——全量/acceptance/DSH 启动类验证只走 GitHub Actions 或独立 Terminal.app（进程树与 ORCA 无父子关系），ORCA 内只跑 scoped 单 spec；PR4 候选 acceptance 脚本的同族缺口已由 `c086b47` 返修并完成专项验收。隔离定界跑（独立 Terminal.app）进行中。
- ORCA 上游反馈与修复 PR：事故完整证据链已提交 issue [stablyai/orca#19828](https://github.com/stablyai/orca/issues/19828)（子进程 OOM 后 daemon 跟随重启 + 恢复在高压窗口重投重负载命令形成死循环；daemon.log 时间线、崩溃指纹、2.11GB 堆诊断为证据，关联 #12588/#16084/#13653）；基于用户 fork 提交修复 PR [stablyai/orca#19830](https://github.com/stablyai/orca/pull/19830)——startup-command 投递前的 opt-in 负载门（`ORCA_STARTUP_COMMAND_MAX_LOAD_PER_CPU`，默认关闭零行为变化；负载超限时延迟投递、PTY 留提示、`startup-command-deferred-load` 事件记录），断开"恢复→重跑→再崩"的放大环。PR 含 7 项新测试、现有 8/8 无回归、typecheck 干净。另修正一处归因：09:21 的崩溃报告实为本会话验证 `--report-directory` 缺陷的测试进程，非事故（真正事故链为昨晚 4 次 + 09:33 共 5 次）。
- 2026-09-10 generation 13 独立 GLM 验收完成：main 保尾修复 `b4a126a` 与 PR #4 cap 堆叠 `058ce80..c086b47` 均获 `ACCEPT_WITH_FINDINGS`、零 blocker；对应 scoped specs 分别 21/21 与 35/35，Host noEmit、diff-check 及 PM value-postflight 通过，所有 reviewer terminal、provider lease 与 Delivery 已结算。main 候选已本地集成并在最终树复跑 21/21、Host noEmit 与双 diff-check；PR #4 仅完成 cap 专项验收，完整源码门和真实工作台路径仍未验证。
- 2026-09-10 generation 14 已派出新的独立 GLM 5.3 Flash reviewer，对 PR #4 完整源码候选 `35527c2..c086b47` 恢复冻结门；新鲜价值、41% 额度、5 个 3GiB 内存槽、负载、角色、输入接收和 provider lease 七门通过且无 override。reviewer 只读业务树并执行 7 个 scoped specs、Host/Client noEmit 和 diff-check；当前仅为运行态，尚无 verdict、合并或真实工作台验收结论。
- 2026-09-10 generation 14 在执行含 force-edit 的 scoped vitest 时触发第 6 次同指纹 worker OOM，随后 Orca runtime 切换；reviewer 以 `terminal_missing` 失败且没有 STATUS、报告、worker_done 或 Delivery，不构成代码 REJECT。PM 按机械恢复表判为 `safety_unknown → park`，已释放精确 terminal resource 与 GLM provider lease并保留冻结 worktree；PR #4 链后续在 Orca 内禁止一切 vitest，新 worktree 必须先同步 Q46 护栏，测试证据改由 GitHub Actions workflow_dispatch 或独立 Terminal.app 产生。
- 【CI 定界收口】ORCA 树内第 6 次 worker OOM 根因定界完成（诊断分支 `ci/diagnose-force-edit-oom`，run #34459640945 / #34460166243）：①以 17:05 崩溃现场修订 DOCX 为 fixture 云端复现渲染链——4251 字符 XML 渲染 2ms 无异常，**渲染核心排除**；②全量 21 spec / 347 测试在 CI 以 2048 顶跑 42 秒全绿零 OOM（force-edit 10 例因真实 skill 根不可达按设计 skip），**多 spec 累积排除**。结合 g12 已修无界收集后仍爆：**引爆非仓库内确定性代码缺陷，而是 ORCA 终端树环境耦合**（后台 QoS 降级 + 系统高压窗口下 worker 走平时不触发的路径）——与三次本机受控复刻全绿、六次树内必爆自洽。修复策略定案：结构性隔离（止血指令 + AGENTS.md 解耦规则已生效）+ 上游断环（stablyai/orca#19830/#19828 排队中）+ 陷阱待命（新 worktree 强制同步，再爆自动留 JS 栈）。
