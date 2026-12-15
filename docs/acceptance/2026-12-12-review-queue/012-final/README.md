# CC-DSH-012 · 0.6.0 候选验收

2026-12-12，独立工作树 `feat/contract-review-draft-20261207`。以下原生回放使用官方 Desktop `0.2.2-rc.5`、独立 Profile 和合成文件。原型为 11H v3 的「试用新布局」，原型图与 [交接清单](../012-handoff.md) 一致。日常 Profile 安装清单读取为 0.5.9。

产品候选提交 `ab7cb55cdddd66096fa888b8f8eec605bf47b564`。后续[013 复审](../013-audit.md)记录了结论修正和新增反例。下表反映各次运行时的界面，不能视为同一工件的所有项目同时通过。

- 最终客户端 `421b38f933a7ca4cd1f99f9dfd2ad27348df1abb2b5b2ad11cc352c56bebdda0`。两单主链和在线重连已用该工件复跑。四档布局与批注矩阵仍绑定 `44c86fd9ccef911bf945a6ecbfc7b10989342e07b19579fdccef1ba99e9458a9`；最终增量把「连接丢失」「实时更新降级」「新 Host 待确认」分开，并只在接受当前 Host 快照后清除连接丢失，在线路径中这些状态本为 `false`，布局与决定逻辑未变。原生回放从实际脚本提取插件模块与磁盘比对，浏览器回放核对实际响应的客户端摘要。
- Host 的 `lib/host-api.js` 为 `0ee2e4c5f4b5fc3151180b83b639cb1ae6b26f92f47d179c2eccfe76661dbaed`。该摘要只覆盖此文件。原生回放使用固定合成长稿，决策与答复写入使用隔离数据。
- **测试分两轮**。增加轮询守卫测试前，独立 Terminal 用 Node `24.14.0` 串行运行，26 套、434 项通过。末版在会话沙箱执行，435 项中 430 通过、0 失败、5 跳过（4 项 Vision 和 1 项真实 CLI 双稿集成）。末版的独立 Terminal 全量尚待补跑。Host、客户端构建通过。机械检查 0 FAIL、5 WARN、14 NOT_VERIFIED。lint 缺匹配宿主源码根，实际装载另有回执。

## 原型与实际同宽对照

详情起点和高度为相对工作台顶部的 CSS 像素。1229.5px 四舍五入为 1230px。原型和实装的合同排版及段落长度有差异，因此以信息位置、可读字号及动作命中核对。

| 插件区域 | 原型 Y／高 | 0.5.9 Y／高 | 0.6.0 Y／高 | 三方截图 |
| --- | ---: | ---: | ---: | --- |
| 1230×820 | 69／561 | 157／483 | 67／573 | [原型](prototype-1230-820.png) · [0.5.9](../012-a-baseline/large-cold.png) · [候选](candidate-1230-820.png) |
| 1000×820 | 127／503 | 158／482 | 113／527 | [原型](prototype-1000-820.png) · [0.5.9](../012-a-baseline/resized-wide.png) · [候选](candidate-1000-820.png) |
| 1000×620 | 120／343 | 158／309 | 113／354 | [原型](prototype-1000-620.png) · [0.5.9](../012-a-baseline/resized-short.png) · [候选](candidate-1000-620.png) |
| 460×620 | 158／305 | 187／280 | 155／312 | [原型](prototype-460-620.png) · [0.5.9](../012-a-baseline/cold-narrow-operations.png) · [候选](candidate-460-620.png) |

四档按钮顶沿、中心、底沿均可命中，无横向溢出，采样的 Word 正文声明字号为 16px。覆盖冷开、切项、缩窄后展开。宽窗左列可扫读三个风险，中窗当前项有独立选择器，窄窗切换后保持同一项。候选中宽和短窗截图延续刚打开的批注，旧版截图为切回复核后的状态。[原生四档回执](widths.json)

841px 选择器的条号、460px 同行稿件入口与返回、阅读菜单 Escape、跨页付款批注与原件返回、深色及减少动态效果，另在 F 展开修复之前的 `635085a7` 候选取证。44c86fd9 的改动限已交付记录展开与追问位置，并按上表重验正文、复核及点击；421b38f9 另加连接状态区分，未改布局与决定逻辑。[定向访问与交互回执](../012-bcd-candidate-635085-final/README.md)

## 证据范围

- 正文点击付款、保密和验收可回到相应复核项。开批注保留四个决定。同段第二条批注可展开，其他段折叠。外部批注进入阅读态，当前风险保持 R001。相同文本在 DOCX 内重复、同段位置错位和引文不可核由定向回归挡住。[最终同段批注与外部批注回执](comments.json) · [截图](candidate-comments-841.png)
- 在隔离浏览器用最终客户端取得两单正式双件。第二单有来源入口，口径 v1 默认未选，勾选后在本轮设置中可见。切换客户和立场的页面反馈、排除确认前后按钮状态、补料回原项、父单双件保全及这组同名记录的区分通过。固定分析替身未验证所选口径对具体建议的影响。应用与双件生成走真实 Host 处理与 Skill CLI。保存后外层条款区不收起，内层案内追问保持展开（`followupInnerOpenAfterSave=true`），可从同一 R001 发起新轮。[两单与补料回执](../012-f-final-421b38f9.json)
- 首次正式交付模拟中断后，可在原处按已批准决定重试。重试沿用方案哈希和全部决定，分析派发仍为一次，最后生成完整双件。[已批准方案重试回执](../012-f-retry-421b38f9.json)
- 预置的候审部分失败记录显示失败范围、成功／失败统计、候审双稿和重试入口，1000×620 下四类决定仍可点。点击重试后真实 Skill 生成新的草稿身份和双稿，状态变为成功 3、失败 0。预置失败状态与真实重试分别取证。[部分失败回执](../012-f-partial-421b38f9.json) · [补救前](partial-before.png) · [补救后](partial-after.png)
- 浏览器模拟断网后出现连接错误，恢复网络到本轮检查结束用时 10.1 秒。两种断线提示均已消失，同案文档标签、正式双件记录和两个哈希保持不变。该轮 `liveUpdatesPausedVisible=false`，未证明事件流已重建。另一次定向实验向页面事件源派发合成错误后观察到实时更新暂停提示。[重连回执](../012-f-reconnect-421b38f9.json)
- 把状态接口临时替换为另一 Host 的回包：原本无警告时显示「检测到新的工作台实例」；已处于「实时更新已暂停」时切换为同一未同步提示，不再声称每 10 秒刷新。撤掉替换后恢复。两种顺序均验证新 Host 的轮询结果不会被当成已采用。[新 Host 反例回执](../012-f-newhost-421b38f9.json)
- 扣住较早的 A 轮询，让后一次 B 轮询先建立「新 Host 待确认」，再放行 A 的旧成功回包。提示保持，撤掉替换后恢复。[竞态回执](../012-f-newhost-421b38f9.json)只覆盖浏览器路由替换，未附 Host 文件摘要。早期轮询晚于实时快照失败的另一种顺序见[复审](../013-audit.md#同名记录与异步状态)。
- 独立复审对最终工件给出 `ACCEPT_WITH_LIMITS`：请求序号与 generation 守卫覆盖成功／失败，新 Host 两种顺序和旧成功迟到均通过；稳定在线态布局证据可有条件继承。[任务状态](../../../../status/TASKS.md)
- 保留现有交互阅读和本机 Word 核页入口。SuperDoc 的 460px 实际适宽在关闭批注栏后仍为 56%–58%，固定长稿在该引擎显示三页，历史同稿本机 Word 显示五页。采用批注和决定同屏的交互做法。[引擎回执](../../../research/2026-12-12-docx-viewer.md)
- 从一次真实生成失败自然产生部分失败记录、真实 Host 重启／冷重启、告警态短窗按钮命中、浏览器旧失败迟到、语义质量、系统文件选择器、当前候选的日常 Profile 与真实模型仍为 `NOT_VERIFIED`。原生回放的尺寸来自渲染器实际插件容器，物理窗口控件或系统授权弹窗未验。

## 复跑

在独立 Terminal 从本插件目录运行，保持各轮串行。以下为已有入口，013-B 新增反例与 013-G 所需的全量证据需单独核对。先确认工作树、候选提交、安装版归档、依赖和夹具来源。0.5.9 对照按[旧版步骤](../012-a-baseline/README.md)传入只读发布目录。候选保留当前检出，清理环境中遗留的 `CC_F_PLUGIN_ROOT` 覆盖。指定本机 Skill 根时可调整下方示例中的相对位置。

```sh
(
set -eu
unset CC_F_PLUGIN_ROOT
export CC_F_SKILL_ROOT="$HOME/Library/Application Support/maoscripts/skills/legal-skills/skills/contract-copilot"
export CC_TEST_SKILL_ROOT="$CC_F_SKILL_ROOT"
export CC_REVIEW_SKILL_ROOT="$CC_F_SKILL_ROOT"
test -f "$CC_F_SKILL_ROOT/scripts/review/apply_review_plan.py"
cc_run_dir="$(mktemp -d /private/tmp/cc-review.XXXXXXXX)"
echo "$cc_run_dir"
git rev-parse HEAD
pnpm run build
shasum -a 256 lib/client.js lib/index.js lib/host-api.js lib/suitagent-bridge.js lib/review-experience.js
NODE_OPTIONS=--max-old-space-size=2048 pnpm exec vitest run --maxWorkers=1 --minWorkers=1 --no-file-parallelism
python3 scripts/verify-review-012-a.py --candidate --output "$cc_run_dir/widths"
python3 scripts/verify-review-012-a.py --candidate --phase boundaries --output "$cc_run_dir/boundaries"
python3 scripts/verify-review-012-a.py --candidate --phase comment-matrix --output "$cc_run_dir/comments"
python3 scripts/verify-review-012-a.py --candidate --phase core-d --output "$cc_run_dir/core"
python3 scripts/verify-review-012-a.py --candidate --phase final-layout --output "$cc_run_dir/layout"
python3 scripts/verify-review-012-f.py --skip-build --output "$cc_run_dir/flow"
python3 scripts/verify-review-012-f.py --skip-build --retry-delivery --output "$cc_run_dir/retry"
python3 scripts/verify-review-012-f.py --skip-build --reconnect --output "$cc_run_dir/reconnect"
)
```

构建后按本机 `dsh-plugin-dev` 的 `scripts/lint.mjs` 对本插件做机械审查，版本对账使用匹配的可信宿主源码根。A 驱动写各自的 `baseline.json`，F 驱动写各自的 `summary.json`。先看首个失败、跳过与缺字段，再结合实际使用的测试环境和工件判断覆盖范围。验收目录内只保留已核对的合成材料，临时启动信息和配置留在本机。

[任务状态](../../../../status/TASKS.md)记录采用决定和仍需补证的范围。
