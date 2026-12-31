// The text on the lower part of a card photograph, read on this Mac by the macOS Vision framework.
// No network, no model download, no cost. `identify/printread.py` compiles and runs it: photo paths
// come in on stdin, one JSON row per photo goes out. `y` is measured up from the bottom of the frame
// in fractions of the region read, which is the lower `roi` of the photo.
import Foundation
import ImageIO
import Vision

// the lower part of the frame holds the card's bottom line and its printed name on this rig
let roi = 0.55

var paths: [String] = []
while let line = readLine() { if !line.isEmpty { paths.append(line) } }
let lock = NSLock()

DispatchQueue.concurrentPerform(iterations: paths.count) { i in
  autoreleasepool {
    let path = paths[i]
    var texts: [[String: Any]] = []
    var failed = false
    if let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
       let img = CGImageSourceCreateImageAtIndex(src, 0, nil) {
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.usesLanguageCorrection = false
      request.recognitionLanguages = ["en-US"]
      request.regionOfInterest = CGRect(x: 0, y: 0, width: 1, height: roi)
      request.minimumTextHeight = 0.005
      do {
        try VNImageRequestHandler(cgImage: img, options: [:]).perform([request])
        for seen in request.results ?? [] {
          if let top = seen.topCandidates(1).first {
            let box = seen.boundingBox
            texts.append(["t": top.string, "x": box.minX, "y": box.minY, "w": box.width, "h": box.height])
          }
        }
      } catch { failed = true }
    } else { failed = true }
    let row: [String: Any] = ["path": path, "failed": failed, "roi": roi, "texts": texts]
    if let data = try? JSONSerialization.data(withJSONObject: row), let text = String(data: data, encoding: .utf8) {
      lock.lock()
      print(text)
      lock.unlock()
    }
  }
}
