import Foundation
import ImageIO
import Vision

// Reads the screenshot from stdin; the image is never written to disk.
// Exit codes: 0 ok, 2 invalid or oversized image, 3 recognition failure.
guard CommandLine.arguments.count == 2, CommandLine.arguments[1] == "public.png" || CommandLine.arguments[1] == "public.jpeg" else {
    exit(2)
}
let data = FileHandle.standardInput.readDataToEndOfFile()
guard !data.isEmpty, data.count <= 5 * 1024 * 1024,
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      CGImageSourceGetCount(source) == 1,
      CGImageSourceGetType(source) as String? == CommandLine.arguments[1],
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0, width <= 10_000, height <= 10_000,
      width * height <= 40_000_000,
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    exit(2)
}

do {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    print(lines.joined(separator: "\n"))
} catch {
    exit(3)
}
