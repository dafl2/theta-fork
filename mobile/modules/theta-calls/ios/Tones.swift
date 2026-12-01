import AVFoundation

/// The call's own sounds, one at a time. The machine asks for one only once CallKit has activated the
/// audio session (Review Focus 4). The ringback is the web's rendered tune (Ruling D, `Ringback`); busy
/// loops and end plays once (R11). Without the tune, the 425 Hz ringback, as on the web.
@MainActor
enum Tones {
    private static var player: AVAudioPlayer?
    private static var ringback: Ringback?

    static func play(_ tone: Tone?) {
        player?.stop()
        player = nil
        ringback?.stop()
        ringback = nil
        guard let tone else { return }
        if tone == .ringback, let r = Ringback() {
            ringback = r
            return
        }
        let name: String
        switch tone {
        case .ringback: name = "ringback"
        case .busy: name = "busy"
        case .end: name = "end"
        }
        guard let url = CallResources.url(name, "wav", subdirectory: "Sounds"),
              let p = try? AVAudioPlayer(contentsOf: url) else { return }
        p.numberOfLoops = tone == .end ? 0 : -1
        p.prepareToPlay()
        p.play()
        player = p
    }
}

/// `Sounds/ringback.caf` (next-app/public/sounds/ringback.flac as ALAC, `scripts/gen-call-tones.cjs`):
/// the intro once, then the verse looped sample-exact by an `AVAudioPlayerNode` (`.loops`), at the file's
/// own level as on the web. 10 ms fade-in, 20 ms fade-out. It goes where the session sends it: the
/// earpiece in `.voiceChat`, the speaker in `.videoChat`.
@MainActor
final class Ringback {
    private static let fadeIn = 0.01
    private static let fadeOut = 0.02
    /// Decoded once: the intro (faded in) and the verse.
    private static var buffers: (intro: AVAudioPCMBuffer, verse: AVAudioPCMBuffer)?

    private let engine = AVAudioEngine()
    private let node = AVAudioPlayerNode()
    private var observer: NSObjectProtocol?
    private var stopped = false

    /// nil when the file cannot be read or the engine will not start: the caller falls back.
    init?() {
        guard let b = Self.load() else { return nil }
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: b.intro.format)
        node.scheduleBuffer(b.intro, at: nil, options: [], completionHandler: nil)
        node.scheduleBuffer(b.verse, at: nil, options: .loops, completionHandler: nil)
        do {
            try engine.start()
        } catch {
            NSLog("[ThetaCalls] ringback engine: \(error)")
            return nil
        }
        node.play()
        // A new output (the speaker, a headset) can stop the engine: start it again where it was.
        observer = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, !self.stopped, !self.engine.isRunning else { return }
                try? self.engine.start()
                self.node.play()
            }
        }
    }

    /// Fades out over 20 ms, then stops.
    func stop() {
        guard !stopped else { return }
        stopped = true
        if let observer { NotificationCenter.default.removeObserver(observer) }
        let steps = 5
        for i in 1...steps {
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.fadeOut * Double(i) / Double(steps)) { [node, engine] in
                node.volume = Float(steps - i) / Float(steps)
                if i == steps {
                    node.stop()
                    engine.stop()
                }
            }
        }
    }

    private static func load() -> (intro: AVAudioPCMBuffer, verse: AVAudioPCMBuffer)? {
        if let b = buffers { return b }
        guard let url = CallResources.url("ringback", "caf", subdirectory: "Sounds"),
              let json = CallResources.url("ringback", "json", subdirectory: "Sounds"),
              let data = try? Data(contentsOf: json),
              let loop = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let loopStart = loop["loopStart"] as? Double, let loopEnd = loop["loopEnd"] as? Double,
              let file = try? AVAudioFile(forReading: url),
              let all = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))
        else { return nil }
        do { try file.read(into: all) } catch { return nil }
        let rate = file.processingFormat.sampleRate
        let start = AVAudioFrameCount((loopStart * rate).rounded())
        let end = min(AVAudioFrameCount((loopEnd * rate).rounded()), all.frameLength)
        guard let intro = slice(all, 0, start), let verse = slice(all, start, end) else { return nil }
        // The fade-in, in the samples: sample-exact.
        if let ch = intro.floatChannelData {
            let n = min(Int(intro.frameLength), Int(fadeIn * rate))
            for c in 0..<Int(intro.format.channelCount) {
                for i in 0..<n { ch[c][i] *= Float(i) / Float(n) }
            }
        }
        buffers = (intro, verse)
        return buffers
    }

    /// Frames `from..<to` of `b`, as their own buffer (the processing format is deinterleaved float).
    private static func slice(_ b: AVAudioPCMBuffer, _ from: AVAudioFrameCount, _ to: AVAudioFrameCount) -> AVAudioPCMBuffer? {
        guard to > from, let src = b.floatChannelData,
              let out = AVAudioPCMBuffer(pcmFormat: b.format, frameCapacity: to - from),
              let dst = out.floatChannelData else { return nil }
        let n = Int(to - from)
        for c in 0..<Int(b.format.channelCount) {
            dst[c].update(from: src[c].advanced(by: Int(from)), count: n)
        }
        out.frameLength = to - from
        return out
    }
}
