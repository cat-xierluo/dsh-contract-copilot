# 合成测试夹具

## CC-DSH-012-A 原生布局基准

`contract-review-012/` 存放 11H 同源合成合同与候审双稿：原件含跨页正文与同文重复，候审稿含 3 条批注、5 段插入和 6 段删除；计划对应验收、付款、保密三项。`session-template.json` 只保存相对路径，`scripts/verify-review-012-a.py` 复制到 `/private/tmp` 后重写绝对路径并逐项核对 SHA-256。该夹具不含真实客户、凭据或生产业务数据。

在独立 Terminal 运行，先确认官方 DeepSeek Harness 0.2.2-rc.5、Python Playwright 和本机 Skill 根可用。驱动建立独立 DSH_HOME、Electron 用户数据、进程 HOME、工作区和 sessions，关闭模型适配器，并在退出时核对自有进程组与调试监听释放。

- [旧版回放](../../docs/acceptance/2026-12-12-review-queue/012-a-baseline/README.md)需要用 `--plugin-root` 指向完整的 0.5.9 构建，驱动校验包版本和客户端摘要。
- [当前候选回放](../../docs/acceptance/2026-12-12-review-queue/012-final/README.md#复跑)需先构建 Host 与 Client，再传 `--candidate`，按检查项选择 `--phase`。请为每轮使用新的输出目录。

`comment-matrix` 会把候审稿复制到独立输出目录后生成破坏性 OOXML 变体：在验收段落加入同段第二条合成批注，在项目范围段落加入外部未关联合成批注。基础夹具 SHA 仍锁定入库原件；变体字节哈希写入回执，不回写 `tests/fixtures/contract-review-012/reviewed.docx`。

`context-ocr-privacy.png`：用 AppKit 绘制的 900×220 白底截图，含一行隐私标记与一行中文「付款期限三十天」，无任何真实业务内容。供 `review-context-image.spec.ts` 验证截图在内存中识别且不在临时目录留下副本。

重新生成：

```swift
import AppKit
let size = NSSize(width: 900, height: 220)
let image = NSImage(size: size)
image.lockFocus()
NSColor.white.setFill()
NSRect(origin: .zero, size: size).fill()
let text = "CcOcrPrivacyMarker-5f1d9a7e-never-write-me\n付款期限三十天" as NSString
text.draw(in: NSRect(x: 20, y: 80, width: 860, height: 140), withAttributes: [.font: NSFont.systemFont(ofSize: 28), .foregroundColor: NSColor.black])
image.unlockFocus()
let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
try! bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "context-ocr-privacy.png"))
```
