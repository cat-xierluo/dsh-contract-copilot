# CC-DSH-012-A 旧基线（0.5.9）

2026-12-12。本页固定 11I 交付的 0.5.9 基线，客户端 SHA-256 `d8ee93f4d86a055cf05e9574f10b971e4d607a64c6485835d135a845b916b99d`，Host `lib/index.js` SHA-256 `d37f43b084222e0360f57cdca1730c6349ed10287a4f30ea9e360d46368de96f`。运行时模块与磁盘 `runtimeEqualsDisk=true`，运行模块摘要 `bf56770e8547338c74428c14aa42aae4523cab79c551d08b385901f7b168d9bf`。官方 DeepSeek Harness 0.2.2-rc.5，独立 DSH_HOME / Electron 用户数据 / 进程 HOME / sessions / workspace，模型适配器关闭。

## 机器读数

| 插件可用区 | 详情 Y / 高 | 四决定 Y | 真实命中 | 横向溢出 |
| --- | ---: | ---: | --- | ---: |
| 1230×820 冷开 | 156.594 / 483.406 | 688、688、730、730 | 4/4 | 0 |
| 1000×820 | 157.594 / 482.406 | 688、688、730、730 | 4/4 | 0 |
| 1000×620 | 157.594 / 309.406 | 509、509、547、547 | 4/4 | 0 |
| 460×620 冷开 | 187.195 / 279.805 | 509、509、547、547 | 4/4 | 0 |

同宽原型详情 Y 分别为 69、127、120、158。0.5.9 的四个决定可命中，页头和重复操作压缩了详情空间。切换 R003 后条号、标题和等级仍可见，点批注后可见决定为 0。原件定位、已交付只读、暗色和 Word／LibreOffice 页数的既有回执见 [11I Desktop](../11i-desktop.json)。

## 证据与边界

- 机器回执：`baseline.json`。
- 代表截图：`large-cold.png`、`large-switched.png`、`large-original.png`、`large-comment.png`、`resized-wide.png`、`resized-short.png`、`resized-narrow.png`、`expanded-large.png`、`cold-narrow-before-tab.png`、`cold-narrow-operations.png`。
- 从当前插件目录使用已构建的旧版工件回放，须在独立 Terminal 执行；插件路径指向旧发布目录的只读输入，不会改写日常 Profile。脚本在启动前核验版本和 client SHA-256，工件不匹配会停止：

  ```sh
  python3 scripts/verify-review-012-a.py --plugin-root "$HOME/Library/Application Support/maoscripts/dsh-plugin-releases/dsh-contract-copilot/0.5.9-f07da898" --output /private/tmp/contract-review-012-baseline-NEW
  ```

  输出目录须是新的绝对路径。夹具来自当前检出；需本机官方 0.2.2-rc.5 与 Python Playwright。路径不可用时提供相同 SHA 的完整 0.5.9 构建，不能将 0.6.0 候选称作旧基线。
- 这是 0.5.9 对照，不代表后续 B/C/D 候选；后续读数见 `012-bcd-*` 目录。
