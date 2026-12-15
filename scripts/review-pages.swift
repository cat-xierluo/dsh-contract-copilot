import Foundation
import PDFKit
import AppKit

guard CommandLine.arguments.count == 2,
      let document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])),
      !document.isLocked, (1...80).contains(document.pageCount) else { exit(2) }

var size = 0
var pages = [[String:String]]()
for i in 0..<document.pageCount {
    autoreleasepool {
        guard let page = document.page(at: i) else { exit(2) }
        let bounds = page.bounds(for: .mediaBox)
        let scale = 1700.0 / max(bounds.width, bounds.height)
        guard scale.isFinite, scale > 0 else { exit(2) }
        let image = page.thumbnail(of: NSSize(width: bounds.width * scale, height: bounds.height * scale), for: .mediaBox)
        guard let tiff = image.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff),
              let data = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.88]) else { exit(3) }
        size += data.count
        guard size <= 18 * 1024 * 1024 else { exit(4) }
        pages.append(["image": data.base64EncodedString(), "text": String((page.string ?? "").prefix(32_000))])
    }
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: pages))
