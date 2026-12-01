import AVFoundation
import AudioToolbox
import CallKit
import UIKit
#if canImport(LiveKitClient)
import LiveKitClient
#else
import LiveKit
#endif

/// Who the call is with, as the screen and CallKit show them.
struct Peer: Equatable {
    var name: String
    var avatar: URL?
}

/// Runs one `CallMachine`: feeds it events, performs its effects, owns its timers, its room, its screen
/// and its CallKit UUID (a new one per call). Main actor only.
@MainActor
final class CallController {
    let uuid: UUID
    private var machine: CallMachine
    private let session: SessionStore.Session
    private let api: CallApi
    private let deviceId = SessionStore.deviceId
    private(set) var peer: Peer
    private var room: LiveKitRoom?
    private let sampler = StatsSampler()
    private var timers: [CallTimer: DispatchWorkItem] = [:]
    /// The poll's `meta.state`, sent back as `ifChanged`.
    private var pollState: String?
    /// The person's CallKit actions, answered by the machine's `.callKit` effects.
    private var answerAction: CXAnswerCallAction?
    private var endAction: CXEndCallAction?
    /// Answered on the lock screen or in CallKit's banner, not in the app.
    private var answeredOutside = false
    /// What the in-app Besvar chose; CallKit's own answer is without video.
    private var answerWithVideo = false
    /// The in-app answer is asking for permissions or waiting on CallKit.
    private var answering = false
    private(set) var closed = false
    private let window = CallWindow(lightStatusBar: true)
    private var screen: CallViewController?
    /// The back chevron shrank the call to its floating window (F8).
    private(set) var minimised = false
    private var noMicNoticed = false
    /// The speaker is on: from the start for video (`.videoChat`), else when tapped or the camera went off.
    private(set) var speaker: Bool
    /// The other person's video is showing: the controls may auto-hide.
    private(set) var remoteVideoOn = false {
        didSet { if remoteVideoOn != oldValue { screen?.remoteVideoChanged(remoteVideoOn); render() } }
    }
    /// Their camera and ours, as LiveKit has them; drawn only through LiveKit's `VideoView`.
    private(set) var remoteVideo: VideoTrack?
    private(set) var localVideo: VideoTrack?
    /// Our camera before it is published (spec §6.1's vanity view): started once the camera may be used,
    /// published as it is when the machine says `.publishCamera(true)`, stopped on every other way out.
    private var preview: LocalVideoTrack?
    private var previewStarting = false
    /// A `.publishCamera` went out: from then on the room owns the camera.
    private var cameraHandedOver = false
    /// The preview on its way to being published: still shown, so the picture does not blink.
    private var handedPreview: LocalVideoTrack?
    /// Ours as the screen shows it: the published camera, else the preview.
    var shownLocalVideo: VideoTrack? { localVideo ?? preview ?? (state.cameraOn ? handedPreview : nil) }

    var state: CallState { machine.state }
    var haptics: Bool { session.haptics }
    private(set) lazy var strings = CallResources.strings(locale: session.locale)

    init(uuid: UUID, machine: CallMachine, session: SessionStore.Session, peer: Peer) {
        self.uuid = uuid
        self.machine = machine
        self.session = session
        self.peer = peer
        speaker = machine.state.isGroup || machine.state.media == .video
        api = CallApi(base: session.apiBase, token: session.token, userAgent: HttpClient.userAgent)
        // A push wakes the app in the background: a remote end there closes at once, without a tone.
        _ = self.machine.handle(.appActive(UIApplication.shared.applicationState == .active), now: Date())
    }

    /// The site's origin (`apiBase` without `/api/v1`), which avatar paths are relative to.
    static func avatarURL(_ path: String?, session: SessionStore.Session) -> URL? {
        guard let path, !path.isEmpty else { return nil }
        var base = session.apiBase.absoluteString
        if base.hasSuffix("/") { base.removeLast() }
        if base.hasSuffix("/api/v1") { base.removeLast("/api/v1".count) }
        return URL(string: path, relativeTo: URL(string: base))?.absoluteURL
    }

    // MARK: - Events

    func handle(_ e: Event) {
        let fx = machine.handle(e, now: Date())
        for f in fx { perform(f) }
        syncPreview()
        render()
    }

    /// An event fed back after the current one's effects, never inside them.
    private func later(_ e: Event) {
        DispatchQueue.main.async { [weak self] in MainActor.assumeIsolated { self?.handle(e) } }
    }

    /// An outgoing 1:1 call: the name and picture come from the conversation (R15); the machine asks
    /// for the microphone (and the camera for video) before it dials through CallKit.
    func start() {
        loadPeer()
        handle(.startTapped(ring: nil))
    }

    private func loadPeer() {
        let request = api.request(.conversation(id: state.conversationId))
        Task { @MainActor in
            let o: CallApi.Outcome<Directory> = await HttpClient.send(request)
            guard case let .ok(d, _) = o, !closed else { return }
            let other = d.participants.first { !$0.isSelf }
            peer = Peer(
                name: d.title(strings: strings) { $0.user.name ?? "" },
                avatar: other.flatMap { Self.avatarURL($0.user.avatar.large, session: session) })
            reportName()
            render()
        }
    }

    /// CallKit's name for our outgoing call (Recents stay off, R3; the banner and the lock screen use it).
    func reportName() {
        guard !peer.name.isEmpty, state.role == .caller else { return }
        let u = CXCallUpdate()
        u.localizedCallerName = peer.name
        CallCenter.shared.callKit.reportUpdate(uuid, u)
    }

    /// CallKit's answer: fulfilled or failed by the machine (R9).
    func answer(_ action: CXAnswerCallAction) {
        answerAction?.fail()
        answerAction = action
        answeredOutside = UIApplication.shared.applicationState != .active
        handle(.answerTapped(withVideo: answerWithVideo))
        // Not answerable any more (ended meanwhile): CallKit must not wait for it.
        if state.phase != .accepting, let a = answerAction { answerAction = nil; a.fail() }
    }

    /// CallKit's end: a decline while ringing, else a hang-up; fulfilled when the machine tells CallKit
    /// of the end, or at once when CallKit had already heard of it.
    func end(_ action: CXEndCallAction) {
        endAction?.fulfill()
        endAction = action
        handle(.hangUpTapped)
        if let a = endAction { endAction = nil; a.fulfill() }
    }

    /// CallKit's mute button, or ours through CallKit.
    func mute(_ action: CXSetMutedCallAction) {
        if action.isMuted == state.micOn { handle(.micTapped) }
        action.fulfill()
    }

    /// CallKit activated the audio session. A lock-screen answer never asked for the microphone. What is
    /// already known (no mic, denied) goes in first, so the mic is never published on; a mic never asked
    /// for is asked for now, so the call does not go out silent. The route chosen before (the speaker) applies.
    func audioActivated() {
        let status = Permission.status(.microphone)
        if !Permission.microphonePresent {
            handle(.microphoneMissing)
        } else if status == .denied || status == .restricted {
            handle(.permissionResult(.microphone, granted: false))
        }
        handle(.audioActivated)
        guard !closed else { return }
        applyRoute()
        if Permission.microphonePresent && status == .notDetermined {
            Permission.ask(.microphone) { [weak self] granted in self?.handle(.permissionResult(.microphone, granted: granted)) }
        }
    }

    // MARK: - The screen's buttons (through CallKit where CallKit keeps the state)

    func hangUpTapped() {
        CallCenter.shared.callKit.request(CXEndCallAction(call: uuid)) { [weak self] in self?.handle(.hangUpTapped) }
    }

    func muteTapped() {
        CallCenter.shared.callKit.request(CXSetMutedCallAction(call: uuid, muted: state.micOn)) { [weak self] in self?.handle(.micTapped) }
    }

    /// In-app Besvar: the microphone first (denied: the sheet, the ring goes on), then the camera for
    /// video (denied: answered without video, no sheet), then CallKit's answer action.
    func answerInApp(withVideo: Bool) {
        guard state.phase == .incoming, !answering else { return }
        answering = true
        let go: (Bool) -> Void = { [weak self] video in
            guard let self else { return }
            guard self.state.phase == .incoming else { self.answering = false; return }
            self.answerWithVideo = video
            CallCenter.shared.callKit.request(CXAnswerCallAction(call: self.uuid)) { [weak self] in self?.answering = false }
        }
        guard Permission.microphonePresent else {
            handle(.microphoneMissing)
            return cameraForAnswer(withVideo, go)
        }
        Permission.ask(.microphone) { [weak self] granted in
            guard let self else { return }
            guard granted else {
                self.answering = false
                return self.showSheet(.microphone) { [weak self] in self?.answerInApp(withVideo: withVideo) }
            }
            self.cameraForAnswer(withVideo, go)
        }
    }

    /// A denied camera answers without video, with the camera sheet over the call; no camera, without video.
    private func cameraForAnswer(_ wanted: Bool, _ done: @escaping (Bool) -> Void) {
        guard wanted, Permission.cameraPresent else { return done(false) }
        Permission.ask(.camera) { [weak self] granted in
            done(granted)
            if !granted { self?.showSheet(.camera) { [weak self] in self?.cameraButtonTapped() } }
        }
    }

    /// No microphone: the notice. Turning it on asks again; denied: the sheet, and it stays off.
    func micButtonTapped() {
        guard state.micAvailable else { screen?.showNotice(strings("noMicNotice")); return }
        guard !state.micOn else { return muteTapped() }
        Permission.ask(.microphone) { [weak self] granted in
            guard let self else { return }
            if granted { self.muteTapped() } else { self.showSheet(.microphone) { [weak self] in self?.micButtonTapped() } }
        }
    }

    /// Turning the camera on asks for it; denied: the sheet, and it stays off. No camera: it stays off.
    func cameraButtonTapped() {
        guard !state.cameraOn else { return toggleCamera() }
        guard Permission.cameraPresent else { return }
        Permission.ask(.camera) { [weak self] granted in
            guard let self else { return }
            if granted { self.toggleCamera() } else { self.showSheet(.camera) { [weak self] in self?.cameraButtonTapped() } }
        }
    }

    /// The camera going off with nothing external connected moves the sound to the speaker.
    private func toggleCamera() {
        handle(.cameraTapped)
        if !state.cameraOn && AudioPolicy.speakerOnCameraOff(external: AudioSession.hasExternalRoute) { speaker = true }
        applyRoute()
    }

    /// Without an external route the audio button toggles the speaker, with a pill.
    func speakerTapped() {
        speaker.toggle()
        applyRoute()
        screen?.showPill(strings(speaker ? "speakerOn" : "speakerOff"))
    }

    /// The preview's camera before it is published, the room's after.
    func flipTapped() {
        if let p = preview, let camera = p.capturer as? CameraCapturer {
            Task { @MainActor in
                do { _ = try await camera.switchCameraPosition() } catch { NSLog("[ThetaCalls] flip: \(error)") }
            }
        } else {
            room?.flipCamera()
        }
    }

    /// The preview runs while the camera is on, may be used, and is not yet the room's.
    private var previewWanted: Bool {
        !closed && state.cameraOn && !cameraHandedOver
            && ![.incoming, .ending, .ended].contains(state.phase)
            && Permission.cameraPresent && Permission.status(.camera) == .authorized
    }

    private func syncPreview() {
        if previewWanted {
            guard preview == nil, !previewStarting else { return }
            previewStarting = true
            Task { @MainActor [weak self] in
                let track = await LocalVideoTrack.createCameraTrack()
                // A capture that will not start shows a black vanity view: stop it and show none.
                do { try await track.start() } catch {
                    NSLog("[ThetaCalls] preview: \(error)")
                    self?.previewStarting = false
                    return CallController.stop(track)
                }
                guard let self else { return CallController.stop(track) }
                self.previewStarting = false
                // Turned off, ended or published meanwhile: this capture is not needed.
                guard self.previewWanted, self.preview == nil else { return CallController.stop(track) }
                self.preview = track
                self.screen?.videoChanged()
            }
        } else if let p = preview {
            preview = nil
            Self.stop(p)
            screen?.videoChanged()
        }
    }

    private static func stop(_ track: LocalVideoTrack) {
        Task { try? await track.stop() }
    }

    /// Only once CallKit has activated the session; before that `AudioSession.configure` set it.
    private func applyRoute() {
        if state.audioActive {
            AudioSession.route(mode: AudioPolicy.mode(media: state.cameraOn ? .video : .audio, speaker: speaker), speaker: speaker)
        }
        render()
    }

    /// The back chevron: the call shrinks to its floating window over the app (F8). A tap on it, or
    /// `startCall`/`joinCall` for its conversation, bring it back.
    func minimise() {
        guard !minimised, let s = screen else { return }
        minimised = s.minimise()
    }

    /// The app navigated (a notification tap, a link, `openPath`): a full-screen call shrinks (§6.7).
    func minimiseForNavigation() {
        guard !minimised, window.isShown, state.phase.minimisesOnNavigation else { return }
        minimise()
    }

    func unminimise() {
        guard minimised else {
            render()
            screen?.showControls()
            return
        }
        minimised = false
        render()
        screen?.restore()
    }

    /// The room published the handed preview, or gave up on it.
    func cameraSettled() {
        handedPreview = nil
        screen?.videoChanged()
    }

    /// From `LiveKitRoom`, on the main queue.
    func videoChanged(remote: VideoTrack?, local: VideoTrack?) {
        remoteVideo = remote
        localVideo = local
        if local != nil { handedPreview = nil }
        screen?.videoChanged()
        remoteVideoOn = remote != nil
    }

    // MARK: - Effects

    private func perform(_ f: Effect) {
        switch f {
        case .api(.stats): sendStats()
        case let .api(call): send(call)
        case let .connect(url, token):
            let r = LiveKitRoom(controller: self)
            room = r
            r.connect(url: url, token: token)
            sampler.start(r.room)
        case .disconnect:
            sampler.stop()
            room?.leave()
            room = nil
            handedPreview = nil
            videoChanged(remote: nil, local: nil)
        case let .publishMic(on): room?.setMicrophone(on)
        case let .publishCamera(on):
            // The preview is published as it is (one capture); off, `syncPreview` stops it.
            cameraHandedOver = true
            let handed = on ? preview : nil
            if handed != nil { preview = nil; handedPreview = handed }
            if let room { room.setCamera(on, preview: handed) } else if let handed { Self.stop(handed) }
        case let .tone(t): Tones.play(t)
        case let .callKit(r): report(r)
        case let .start(t, seconds):
            timers[t]?.cancel()
            let item = DispatchWorkItem { [weak self] in
                MainActor.assumeIsolated { self?.handle(.timerFired(t)) }
            }
            timers[t] = item
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
        case let .cancel(t):
            timers.removeValue(forKey: t)?.cancel()
        case let .requestPermission(d):
            if d == .microphone && !Permission.microphonePresent { return later(.microphoneMissing) }
            if d == .camera && !Permission.cameraPresent { return later(.cameraMissing) }
            Permission.ask(d) { [weak self] granted in self?.handle(.permissionResult(d, granted: granted)) }
        case let .permissionSheet(d):
            if state.phase == .ended {
                // The call could not start: "Prøv igen" starts it again.
                let (id, media) = (state.conversationId, state.media)
                showSheet(d) { _ = try? CallCenter.shared.startCall(conversationId: id, media: media, isGroup: false) }
            } else if d == .camera {
                // Only the group lobby stays up after a denied camera (camera off): "Prøv igen" turns it on.
                showSheet(d) { [weak self] in self?.cameraButtonTapped() }
            } else {
                showSheet(d) { [weak self] in
                    Permission.ask(d) { granted in self?.handle(.permissionResult(d, granted: granted)) }
                }
            }
        case .close:
            close()
        case .vibrate:
            if session.haptics { AudioServicesPlaySystemSound(kSystemSoundID_Vibrate) }
        case let .emit(s):
            guard let callId = state.callId else { return }
            CallCenter.shared.emit(callId: callId, conversationId: state.conversationId, state: s, answeredOutside: answeredOutside)
            if s == "active" && answeredOutside {
                CallCenter.shared.openConversation(state.conversationId)
            }
        }
    }

    /// The sheet goes with this call, except for a call that could not start (`state.phase == .ended`):
    /// that one's sheet outlives it.
    private func showSheet(_ d: Device, retry: @escaping () -> Void) {
        CallCenter.shared.showPermissionSheet(d, strings: strings, owner: state.phase == .ended ? nil : uuid, retry: retry)
    }

    private func report(_ r: CallKitReport) {
        let callKit = CallCenter.shared.callKit
        switch r {
        case .startOutgoing:
            // The handle is the conversation: R15 gives the name, not a callee id, until the directory loads.
            let handle = state.isGroup ? "group-\(state.conversationId)" : "conversation-\(state.conversationId)"
            let start = CXStartCallAction(call: uuid, handle: CXHandle(type: .generic, value: handle))
            start.isVideo = state.isGroup || state.media == .video
            callKit.request(start) { [weak self] in self?.handle(.hangUpTapped) }
        case .outgoingConnecting: callKit.reportOutgoingConnecting(uuid)
        case .outgoingConnected: callKit.reportOutgoingConnected(uuid)
        case .answerFulfilled:
            guard let a = answerAction else { return }
            answerAction = nil
            AudioSession.configure(videoChat: state.isGroup || state.media == .video)
            CallCenter.shared.audioOwner = uuid
            a.fulfill()
        case .answerFailed:
            answerAction?.fail()
            answerAction = nil
        case let .ended(reason):
            if let a = endAction {
                endAction = nil
                callKit.forget(uuid)
                a.fulfill()
            } else {
                callKit.reportEnded(uuid, reason)
            }
        }
    }

    /// Sends an `.api` effect and feeds the answer back; a hang-up while it was on its way still hears
    /// of it (a created call is then cancelled).
    private func send(_ call: ApiCall) {
        guard let endpoint = machine.endpoint(for: call, deviceId: deviceId, ifChanged: pollState, idempotencyKey: UUID().uuidString) else { return }
        let request = api.request(endpoint)
        switch call {
        case .create, .join, .answer:
            Task { @MainActor in
                let o: CallApi.Outcome<CallJoin> = await HttpClient.send(request)
                handle(call.event(o))
            }
        case .get:
            Task { @MainActor in
                let o: CallApi.Outcome<Call> = await HttpClient.send(request)
                if case let .ok(_, s) = o { pollState = s }
                handle(ApiCall.polled(o))
            }
        case .decline, .cancel, .stats:
            // Sent as CallKit ends the call, maybe from the lock screen: the app may be suspended next.
            BackgroundTask.run("theta.call.api") {
                let _: CallApi.Outcome<Empty> = await HttpClient.send(request)
            }
        }
    }

    /// The call's quality, after the leave: best-effort, never awaited by the screen.
    private func sendStats() {
        guard let id = state.callId else { return }
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        let request = api.request(.stats(callId: id, stats: sampler.summary.stats(appVersion: version)))
        BackgroundTask.run("theta.call.stats") {
            let _: CallApi.Outcome<Empty> = await HttpClient.send(request)
        }
    }

    // MARK: - Screen

    /// In the call window while the app is in front: the ring (CallKit shows it too), then the call.
    func render() {
        guard !closed else { return }
        let shows = ![.ended, .lobby, .preflight].contains(state.phase)
        if shows && !minimised && UIApplication.shared.applicationState == .active {
            let s = screen ?? CallViewController(controller: self, window: window)
            screen = s
            if !window.isShown { window.show(s) }
        }
        screen?.render()
        if state.phase == .active && !state.micAvailable && !noMicNoticed, let s = screen {
            noMicNoticed = true
            s.showNotice(strings("noMicNotice"))
        }
    }

    func appActive(_ active: Bool) {
        handle(.appActive(active))
        if active { screen?.showControls() }
    }

    private func close() {
        guard !closed else { return }
        closed = true
        for (_, item) in timers { item.cancel() }
        timers = [:]
        Tones.play(nil)
        sampler.stop()
        if let p = preview { preview = nil; Self.stop(p) }
        handedPreview = nil
        answerAction?.fail()
        answerAction = nil
        screen = nil
        window.hide()
        CallCenter.shared.controllerDidClose(self)
    }
}

/// The microphone and the camera (F13). Answers on the main actor, never synchronously.
@MainActor
enum Permission {
    private static func type(_ d: Device) -> AVMediaType { d == .microphone ? .audio : .video }

    /// iPhones always have one; the web's `noMic` rule is kept for any device that does not.
    static var microphonePresent: Bool { AVAudioSession.sharedInstance().isInputAvailable }
    static var cameraPresent: Bool { AVCaptureDevice.default(for: .video) != nil }

    static func status(_ d: Device) -> AVAuthorizationStatus { AVCaptureDevice.authorizationStatus(for: type(d)) }

    /// Granted or not; the system prompt only when never asked.
    static func ask(_ d: Device, _ done: @escaping @MainActor (Bool) -> Void) {
        switch status(d) {
        case .authorized:
            Task { @MainActor in done(true) }
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: type(d)) { granted in
                Task { @MainActor in done(granted) }
            }
        default:
            Task { @MainActor in done(false) }
        }
    }
}
