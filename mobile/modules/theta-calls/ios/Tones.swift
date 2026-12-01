import AVFoundation

/// The call's own sounds (R11), one at a time. The machine asks for one only once CallKit has activated
/// the audio session; ringback and busy loop until replaced or stopped.
@MainActor
enum Tones {
    private static var player: AVAudioPlayer?

    static func play(_ tone: Tone?) {
        player?.stop()
        player = nil
        guard let tone else { return }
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
