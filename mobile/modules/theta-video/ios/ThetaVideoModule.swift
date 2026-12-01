import AVFoundation
import ExpoModulesCore
import Photos
import UIKit

/**
 * An iPhone HDR clip (HEVC 10-bit HLG, often with Dolby Vision) becomes SDR
 * BT.709 before it is uploaded (OSO-1157). Bunny squashes HDR to 8-bit H.264
 * but keeps the HLG/BT.2020 tags, so players either show it washed out or
 * stretch 8 bits across an HDR range. Apple's own tone-mapping does it right:
 * an export through a video composition whose colour properties are BT.709
 * (the recipe in Mux's Swift upload SDK, and what Meta did for Reels).
 *
 * `toSdrIfHdr` answers nil for anything that is not HDR — most videos — and
 * the path of a temporary MP4 otherwise; the caller deletes it after upload.
 *
 * `copyFromLibrary` takes a Photos library video by its id (the DM's recent
 * strip, OSO-1444) and answers the path of a temporary copy the app owns: the
 * library's own file path, handed to JS and reopened, is refused ("you don't
 * have permission to view it"). The clip is fetched from iCloud when need be,
 * and an HDR one is tone-mapped in the same export, so it is not converted
 * again. The caller deletes the copy.
 */
public class ThetaVideoModule: Module {
  /** How to stop each running job: its iCloud fetch, then its export. */
  private var running: [String: () -> Void] = [:]
  /** Cancelled jobs, so a step that has not begun yet does not begin. */
  private var cancelled: Set<String> = []
  private let lock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("ThetaVideo")

    Events("onProgress")

    AsyncFunction("toSdrIfHdr") { (uri: URL, id: String) async throws -> String? in
      try await self.toSdrIfHdr(uri, id: id)
    }

    // From 1.0.8 (OSO-1444); the JS side feature-detects it for older builds.
    AsyncFunction("copyFromLibrary") { (assetId: String, id: String) async throws -> String in
      try await self.copyFromLibrary(assetId, id: id)
    }

    // The draft was removed while converting.
    Function("cancel") { (id: String) in
      self.cancel(id)
    }
  }

  private func toSdrIfHdr(_ uri: URL, id: String) async throws -> String? {
    defer { forget(id) }
    let asset = AVURLAsset(url: uri)
    guard try await isHdr(asset) else { return nil }
    let background = BackgroundTask()
    await background.begin()
    defer { Task { await background.end() } }
    return try await export(asset, id: id, sdr: true, from: 0)
  }

  private func copyFromLibrary(_ assetId: String, id: String) async throws -> String {
    defer { forget(id) }
    let localId = assetId.hasPrefix("ph://") ? String(assetId.dropFirst("ph://".count)) : assetId
    guard let video = PHAsset.fetchAssets(withLocalIdentifiers: [localId], options: nil).firstObject,
          video.mediaType == .video else {
      throw ExportFailedException("no video in the library for \(localId)")
    }
    let background = BackgroundTask()
    await background.begin()
    defer { Task { await background.end() } }
    let fetched = Flag()
    let (asset, audioMix) = try await requestVideo(video, id: id, fetched: fetched)
    let sdr = try await isHdr(asset)
    // A clip fetched from iCloud has already shown the first half of the bar.
    return try await export(asset, id: id, sdr: sdr, from: fetched.on ? 0.5 : 0, audioMix: audioMix)
  }

  /**
   * The video as an AVAsset this process may read: the edited version, as the
   * system picker hands it over, at full quality, and from iCloud when it is
   * not on the phone (that download is progress 0 to 0.5). With it the audio
   * mix PhotoKit plays it with: a slow-motion clip's slowed section is quieted
   * by it, and an export without it would sound different from Photos.
   */
  private func requestVideo(_ video: PHAsset, id: String, fetched: Flag) async throws -> (AVAsset, AVAudioMix?) {
    let options = PHVideoRequestOptions()
    options.version = .current
    options.deliveryMode = .highQualityFormat
    options.isNetworkAccessAllowed = true
    options.progressHandler = { [weak self] progress, _, _, _ in
      fetched.on = true
      self?.sendEvent("onProgress", ["id": id, "fraction": progress * 0.5])
    }
    let manager = PHImageManager.default()
    return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<(AVAsset, AVAudioMix?), Error>) in
      let once = Once(continuation)
      let request = manager.requestAVAsset(forVideo: video, options: options) { asset, audioMix, info in
        if let asset {
          once.resume(.success((asset, audioMix)))
        } else if (info?[PHImageCancelledKey] as? Bool) == true {
          once.resume(.failure(ExportCancelledException()))
        } else {
          let error = (info?[PHImageErrorKey] as? Error)?.localizedDescription ?? "no asset"
          once.resume(.failure(ExportFailedException(error)))
        }
      }
      // A cancel does not wait for PhotoKit to answer the cancelled request.
      let stop = {
        manager.cancelImageRequest(request)
        once.resume(.failure(ExportCancelledException()))
      }
      if !self.remember(id, stop) { stop() }
    }
  }

  /**
   * One export into the app's temporary directory, reporting progress from
   * `from` to 1: tone-mapped to SDR when `sdr`; else the tracks as they are
   * (a QuickTime remux, nothing re-encoded), except a slow-motion clip, which
   * PhotoKit hands over as a composition that has to be rendered.
   */
  private func export(_ asset: AVAsset, id: String, sdr: Bool, from: Double, audioMix: AVAudioMix? = nil) async throws -> String {
    // HEVC, as Mux keeps it when it tone-maps: the composition's BT.709
    // properties make the frames 8-bit SDR, and the copy stays about the size
    // of the original (an H.264 one is roughly twice it, and over the cap).
    let encode = sdr || !(asset is AVURLAsset)
    let preset = encode ? AVAssetExportPresetHEVCHighestQuality : AVAssetExportPresetPassthrough
    guard let session = AVAssetExportSession(asset: asset, presetName: preset) else {
      throw ExportFailedException("no export session")
    }
    if sdr {
      let composition = try await AVMutableVideoComposition.videoComposition(withPropertiesOf: asset)
      composition.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
      composition.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
      composition.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
      session.videoComposition = composition
    }
    // Only when rendering: a passthrough copy carries the audio untouched.
    if encode, let audioMix { session.audioMix = audioMix }
    let output = FileManager.default.temporaryDirectory.appendingPathComponent("\(sdr ? "sdr" : "video")-\(id).\(encode ? "mp4" : "mov")")
    try? FileManager.default.removeItem(at: output)
    session.outputURL = output
    session.outputFileType = encode ? .mp4 : .mov
    session.shouldOptimizeForNetworkUse = true

    guard remember(id, { session.cancelExport() }) else { throw ExportCancelledException() }
    let ticker = Task { [weak self] in
      while !Task.isCancelled {
        self?.sendEvent("onProgress", ["id": id, "fraction": from + (1 - from) * Double(session.progress)])
        try? await Task.sleep(nanoseconds: 250_000_000)
      }
    }
    defer { ticker.cancel() }
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      session.exportAsynchronously { done.resume() }
    }

    switch session.status {
    case .completed:
      return output.absoluteString
    case .cancelled:
      try? FileManager.default.removeItem(at: output)
      throw ExportCancelledException()
    default:
      try? FileManager.default.removeItem(at: output)
      throw ExportFailedException(session.error?.localizedDescription ?? "status \(session.status.rawValue)")
    }
  }

  /** HLG (iPhone) or PQ (HDR10, Dolby Vision profile 5). */
  private func isHdr(_ asset: AVAsset) async throws -> Bool {
    guard let track = try await asset.loadTracks(withMediaType: .video).first else { return false }
    if try await track.load(.mediaCharacteristics).contains(.containsHDRVideo) { return true }
    let hdr: Set<String> = [
      kCMFormatDescriptionTransferFunction_ITU_R_2100_HLG as String,
      kCMFormatDescriptionTransferFunction_SMPTE_ST_2084_PQ as String,
    ]
    return try await track.load(.formatDescriptions).contains { description in
      let transfer = CMFormatDescriptionGetExtension(description, extensionKey: kCMFormatDescriptionExtension_TransferFunction)
      return (transfer as? String).map(hdr.contains) ?? false
    }
  }

  /** False when the job was cancelled before this step began. */
  private func remember(_ id: String, _ stop: @escaping () -> Void) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if cancelled.contains(id) { return false }
    running[id] = stop
    return true
  }

  private func forget(_ id: String) {
    lock.lock()
    defer { lock.unlock() }
    running[id] = nil
    cancelled.remove(id)
  }

  private func cancel(_ id: String) {
    lock.lock()
    cancelled.insert(id)
    let stop = running[id]
    lock.unlock()
    stop?()
  }
}

/** One background-time grant, ended by us or — when iOS runs out — by its expiry. */
private final class BackgroundTask: @unchecked Sendable {
  private var id = UIBackgroundTaskIdentifier.invalid

  // iOS stops an export when the app leaves the foreground; this buys the
  // ~30 s it grants, enough for a short clip sent just before switching away.
  @MainActor func begin() {
    id = UIApplication.shared.beginBackgroundTask(withName: "theta-video-export") { [weak self] in
      self?.end()
    }
  }

  @MainActor func end() {
    guard id != .invalid else { return }
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
}

/** Set once PhotoKit reports download progress: the clip came from iCloud. */
private final class Flag: @unchecked Sendable {
  var on = false
}

/** A continuation resumed once: by PhotoKit's answer, or by a cancel that does not wait for it. */
private final class Once<T>: @unchecked Sendable {
  private var continuation: CheckedContinuation<T, Error>?
  private let lock = NSLock()

  init(_ continuation: CheckedContinuation<T, Error>) {
    self.continuation = continuation
  }

  func resume(_ result: Result<T, Error>) {
    lock.lock()
    let continuation = self.continuation
    self.continuation = nil
    lock.unlock()
    continuation?.resume(with: result)
  }
}

internal final class ExportFailedException: GenericException<String>, @unchecked Sendable {
  override var reason: String { "Video export failed: \(param)" }
}

internal final class ExportCancelledException: Exception, @unchecked Sendable {
  override var reason: String { "Video export cancelled" }
}
