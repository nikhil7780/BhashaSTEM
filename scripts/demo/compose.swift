// Builds a narrated slide video: each slide image is shown for exactly as
// long as its narration audio. Usage: swift compose.swift manifest.json out.mp4
// manifest: {"width":1280,"height":720,"segments":[{"image":"a.png","audio":"a.aiff"}, ...]}
import AVFoundation
import AppKit
import Foundation

struct Segment: Decodable { let image: String; let audio: String }
struct Manifest: Decodable { let width: Int; let height: Int; let segments: [Segment] }

let args = CommandLine.arguments
guard args.count == 3 else { print("usage: compose manifest.json out.mp4"); exit(2) }
let manifest = try JSONDecoder().decode(Manifest.self, from: Data(contentsOf: URL(fileURLWithPath: args[1])))
let outURL = URL(fileURLWithPath: args[2])
let tmpVideo = outURL.deletingPathExtension().appendingPathExtension("silent.mov")
try? FileManager.default.removeItem(at: tmpVideo)
try? FileManager.default.removeItem(at: outURL)

func duration(_ path: String) async throws -> CMTime {
  try await AVURLAsset(url: URL(fileURLWithPath: path)).load(.duration)
}

func pixelBuffer(_ path: String, _ w: Int, _ h: Int) -> CVPixelBuffer {
  let img = NSImage(contentsOfFile: path)!
  var pb: CVPixelBuffer?
  CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32ARGB,
                      [kCVPixelBufferCGImageCompatibilityKey: true, kCVPixelBufferCGBitmapContextCompatibilityKey: true] as CFDictionary, &pb)
  CVPixelBufferLockBaseAddress(pb!, [])
  let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb!), width: w, height: h, bitsPerComponent: 8,
                      bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), space: CGColorSpaceCreateDeviceRGB(),
                      bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
  var rect = CGRect(x: 0, y: 0, width: w, height: h)
  ctx.draw(img.cgImage(forProposedRect: &rect, context: nil, hints: nil)!, in: rect)
  CVPixelBufferUnlockBaseAddress(pb!, [])
  return pb!
}

let sem = DispatchSemaphore(value: 0)
var failure: Error?
Task {
  do {
    let w = manifest.width, h = manifest.height
    var durations: [CMTime] = []
    for s in manifest.segments { durations.append(try await duration(s.audio)) }

    // 1) Silent video: one frame per slide, held for its narration length.
    let writer = try AVAssetWriter(outputURL: tmpVideo, fileType: .mov)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
      AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 600_000]])
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
    writer.add(input)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    var t = CMTime.zero
    let step = CMTime(value: 1, timescale: 2) // re-emit the slide every 0.5s so players can seek
    for (i, s) in manifest.segments.enumerated() {
      let pb = pixelBuffer(s.image, w, h)
      let end = CMTimeAdd(t, durations[i])
      var ft = t
      while CMTimeCompare(ft, end) < 0 {
        while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 2_000_000) }
        adaptor.append(pb, withPresentationTime: ft)
        ft = CMTimeAdd(ft, step)
      }
      t = end
    }
    input.markAsFinished()
    writer.endSession(atSourceTime: t)
    await writer.finishWriting()
    if writer.status != .completed { throw writer.error ?? NSError(domain: "writer", code: 1) }

    // 2) Mux the silent video with the narration clips laid end to end.
    let comp = AVMutableComposition()
    let vAsset = AVURLAsset(url: tmpVideo)
    let vTrack = try await vAsset.loadTracks(withMediaType: .video)[0]
    let cv = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    try cv.insertTimeRange(CMTimeRange(start: .zero, duration: t), of: vTrack, at: .zero)
    let ca = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
    var at = CMTime.zero
    for (i, s) in manifest.segments.enumerated() {
      let a = AVURLAsset(url: URL(fileURLWithPath: s.audio))
      let aTrack = try await a.loadTracks(withMediaType: .audio)[0]
      try ca.insertTimeRange(CMTimeRange(start: .zero, duration: durations[i]), of: aTrack, at: at)
      at = CMTimeAdd(at, durations[i])
    }
    let export = AVAssetExportSession(asset: comp, presetName: AVAssetExportPreset1280x720)!
    try await export.export(to: outURL, as: .mp4)
    try? FileManager.default.removeItem(at: tmpVideo)
    // Print segment boundaries (seconds) for exact transcripts.
    var acc = 0.0
    print(durations.map { d -> String in let s = acc; acc += d.seconds; return String(format: "%.2f-%.2f", s, acc) }.joined(separator: " "))
  } catch { failure = error }
  sem.signal()
}
sem.wait()
if let f = failure { print("ERROR: \(f)"); exit(1) }
