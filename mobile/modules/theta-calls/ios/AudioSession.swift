import AVFoundation
// The pod's module is LiveKitClient; SwiftPM's (R5's fallback) is LiveKit.
#if canImport(LiveKitClient)
import LiveKitClient
#else
import LiveKit
#endif

/// The audio session belongs to CallKit, never to LiveKit (Review Focus 4): we set the category before
/// an answer or start action is fulfilled, CallKit activates it, and only then may LiveKit's engine run.
@MainActor
enum AudioSession {
    /// CallKit has activated the session and not deactivated it since.
    private(set) static var isActive = false
    private static var prepared = false

    /// LiveKit leaves `AVAudioSession` alone, and its engine stays off until CallKit activates the session.
    static func prepare() {
        if !prepared {
            prepared = true
            AudioManager.shared.audioSession.isAutomaticConfigurationEnabled = false
        }
        setEngine(on: isActive)
    }

    /// Before fulfilling a `CXAnswerCallAction` or `CXStartCallAction`.
    static func configure(videoChat: Bool) {
        // Renamed in the iOS 26 SDK (Xcode 26, Swift 6.2); the same option.
        #if compiler(>=6.2)
        let hfp: AVAudioSession.CategoryOptions = .allowBluetoothHFP
        #else
        let hfp: AVAudioSession.CategoryOptions = .allowBluetooth
        #endif
        do {
            try AVAudioSession.sharedInstance().setCategory(
                .playAndRecord, mode: videoChat ? .videoChat : .voiceChat, options: [hfp, .allowBluetoothA2DP])
        } catch {
            NSLog("[ThetaCalls] audio session category: \(error)")
        }
    }

    /// `provider(_:didActivate:)`.
    static func activated() {
        isActive = true
        setEngine(on: true)
    }

    /// `provider(_:didDeactivate:)`.
    static func deactivated() {
        isActive = false
        Tones.play(nil)
        setEngine(on: false)
    }

    private static func setEngine(on: Bool) {
        guard prepared else { return }
        do {
            try AudioManager.shared.setEngineAvailability(on ? .default : .none)
        } catch {
            NSLog("[ThetaCalls] engine availability: \(error)")
        }
    }
}
