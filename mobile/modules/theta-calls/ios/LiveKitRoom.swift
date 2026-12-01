import Foundation
// The pod's module is LiveKitClient; SwiftPM's (R5's fallback) is LiveKit.
#if canImport(LiveKitClient)
import LiveKitClient
#else
import LiveKit
#endif

/// One LiveKit room for one call, turned into machine `Event`s. LiveKit calls its delegate on any thread;
/// every event hops to the main queue, in order, and none arrives once we leave.
final class LiveKitRoom: NSObject, RoomDelegate, @unchecked Sendable {
    /// Read by `StatsSampler`. Adaptive stream: a remote video plays only while a `VideoView` shows it
    /// (the SFU pauses one nobody sees); dynacast: our layers nobody receives are not sent.
    let room = Room(roomOptions: RoomOptions(adaptiveStream: true, dynacast: true))
    /// Main queue only.
    private weak var controller: CallController?
    private var leaving = false

    @MainActor
    init(controller: CallController) {
        self.controller = controller
        super.init()
        room.add(delegate: self)
    }

    /// Remotes already in the room join first, then `.roomConnected`; a failure is a lost connection.
    @MainActor
    func connect(url: String, token: String) {
        AudioSession.prepare()
        Task { @MainActor in
            do {
                try await room.connect(url: url, token: token)
                guard !leaving else { return }
                for p in room.remoteParticipants.values {
                    if let id = Self.userId(p) { controller?.handle(.remoteJoined(userId: id)) }
                }
                controller?.handle(.roomConnected)
                videoChanged()
            } catch {
                NSLog("[ThetaCalls] connect: \(error)")
                guard !leaving else { return }
                controller?.handle(.disconnected(byUser: false))
            }
        }
    }

    @MainActor
    func setMicrophone(_ on: Bool) {
        Task { @MainActor in
            do { try await room.localParticipant.setMicrophone(enabled: on) } catch { NSLog("[ThetaCalls] mic: \(error)") }
        }
    }

    /// On for the first time with a `preview`: that running capture is published, not a second one.
    @MainActor
    func setCamera(_ on: Bool, preview: LocalVideoTrack? = nil) {
        Task { @MainActor in
            do {
                if on, let preview, room.localParticipant.firstCameraPublication == nil {
                    _ = try await room.localParticipant.publish(videoTrack: preview)
                } else {
                    if let preview { try? await preview.stop() }
                    try await room.localParticipant.setCamera(enabled: on)
                }
            } catch {
                NSLog("[ThetaCalls] camera: \(error)")
                // Not published: its camera must not stay on.
                if let preview, room.localParticipant.firstCameraPublication?.track !== preview { try? await preview.stop() }
            }
            if preview != nil, !leaving { controller?.cameraSettled() }
            videoChanged()
        }
    }

    /// Front and back camera, before connect (the control row's flip).
    @MainActor
    func flipCamera() {
        Task { @MainActor in
            guard let track = room.localParticipant.firstCameraPublication?.track as? LocalVideoTrack,
                  let camera = track.capturer as? CameraCapturer else { return }
            do { _ = try await camera.switchCameraPosition() } catch { NSLog("[ThetaCalls] flip: \(error)") }
        }
    }

    @MainActor
    func leave() {
        leaving = true
        // The leave goes out as CallKit ends the call: the app may be suspended next.
        BackgroundTask.run("theta.call.leave") { [room] in await room.disconnect() }
    }

    /// The server's identity is the user's public id.
    private static func userId(_ p: RemoteParticipant) -> Int? {
        p.identity.flatMap { Int($0.stringValue) }
    }

    private func forward(_ event: @escaping () -> Event?) {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated {
                guard let self, !self.leaving, let e = event() else { return }
                self.controller?.handle(e)
            }
        }
    }

    /// The videos to show, read again on the main queue after anything that may change them: the other
    /// person's camera while it is subscribed and on, and ours while it is published and on.
    private func videoChanged() {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated {
                guard let self, !self.leaving else { return }
                let remote = self.room.remoteParticipants.values.lazy.compactMap(\.firstCameraVideoTrack).first
                let local = self.room.localParticipant.firstCameraPublication.flatMap { $0.isMuted ? nil : $0.track as? VideoTrack }
                self.controller?.videoChanged(remote: remote, local: local)
            }
        }
    }

    // MARK: - RoomDelegate (any thread)

    func room(_ room: Room, participantDidConnect participant: RemoteParticipant) {
        forward { Self.userId(participant).map { .remoteJoined(userId: $0) } }
    }

    func room(_ room: Room, participantDidDisconnect participant: RemoteParticipant) {
        forward { Self.userId(participant).map { .remoteLeft(userId: $0) } }
        videoChanged()
    }

    func room(_ room: Room, participant: RemoteParticipant, didSubscribeTrack publication: RemoteTrackPublication) {
        videoChanged()
    }

    func room(_ room: Room, participant: RemoteParticipant, didUnsubscribeTrack publication: RemoteTrackPublication) {
        videoChanged()
    }

    func room(_ room: Room, participant: RemoteParticipant, didUnpublishTrack publication: RemoteTrackPublication) {
        videoChanged()
    }

    func room(_ room: Room, participant: LocalParticipant, didPublishTrack publication: LocalTrackPublication) {
        videoChanged()
    }

    func room(_ room: Room, participant: LocalParticipant, didUnpublishTrack publication: LocalTrackPublication) {
        videoChanged()
    }

    /// A camera turned off mutes its track rather than unpublishing it.
    func room(_ room: Room, participant: Participant, trackPublication: TrackPublication, didUpdateIsMuted isMuted: Bool) {
        videoChanged()
    }

    func roomIsReconnecting(_ room: Room) {
        forward { .reconnecting }
    }

    func roomDidReconnect(_ room: Room) {
        forward { .reconnected }
        videoChanged()
    }

    func room(_ room: Room, didDisconnectWithError error: LiveKitError?) {
        forward { .disconnected(byUser: false) }
    }

    /// A signal on `theta.call`: `{"type": "busy" | "declined" | "expired" | "cancelled"}`.
    func room(_ room: Room, participant: RemoteParticipant?, didReceiveData data: Data, forTopic topic: String, encryptionType: EncryptionType) {
        guard topic == CallConstants.signalTopic,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = json["type"] as? String else { return }
        forward { .signal(type) }
    }
}
