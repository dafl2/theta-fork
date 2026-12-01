import AudioToolbox
import CallKit
import UIKit

/// Runs one `CallMachine`: feeds it events, performs its effects, owns its timers, its room and its
/// CallKit UUID (a new one per call). Main actor only.
@MainActor
final class CallController {
    let uuid: UUID
    private var machine: CallMachine
    private let session: SessionStore.Session
    private let api: CallApi
    private let deviceId = SessionStore.deviceId
    /// The caller or the group, as CallKit shows it.
    let title: String
    private var room: LiveKitRoom?
    private var timers: [CallTimer: DispatchWorkItem] = [:]
    /// The poll's `meta.state`, sent back as `ifChanged`.
    private var pollState: String?
    /// The person's CallKit actions, answered by the machine's `.callKit` effects.
    private var answerAction: CXAnswerCallAction?
    private var endAction: CXEndCallAction?
    /// Answered on the lock screen or in CallKit's banner, not in the app.
    private var answeredOutside = false
    private(set) var closed = false
    private let window: CallWindow
    private var screen: MinimalCallViewController?

    var state: CallState { machine.state }
    private(set) lazy var strings = CallResources.strings(locale: session.locale)

    init(uuid: UUID, machine: CallMachine, session: SessionStore.Session, title: String) {
        self.uuid = uuid
        self.machine = machine
        self.session = session
        self.title = title
        window = CallWindow()
        api = CallApi(base: session.apiBase, token: session.token, userAgent: HttpClient.userAgent)
        // A push wakes the app in the background: a remote end there closes at once, without a tone.
        _ = self.machine.handle(.appActive(UIApplication.shared.applicationState == .active), now: Date())
    }

    // MARK: - Events

    func handle(_ e: Event) {
        let fx = machine.handle(e, now: Date())
        for f in fx { perform(f) }
        render()
    }

    /// CallKit's answer: fulfilled or failed by the machine (R9).
    func answer(_ action: CXAnswerCallAction) {
        answerAction?.fail()
        answerAction = action
        answeredOutside = UIApplication.shared.applicationState != .active
        handle(.answerTapped(withVideo: false))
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

    /// The minimal screen's buttons go through CallKit, so it stays the one source of the call's state.
    func hangUpTapped() {
        CallCenter.shared.callKit.request(CXEndCallAction(call: uuid)) { [weak self] in self?.handle(.hangUpTapped) }
    }

    func muteTapped() {
        CallCenter.shared.callKit.request(CXSetMutedCallAction(call: uuid, muted: state.micOn)) { [weak self] in self?.handle(.micTapped) }
    }

    // MARK: - Effects

    private func perform(_ f: Effect) {
        switch f {
        case let .api(call): send(call)
        case let .connect(url, token):
            let r = LiveKitRoom(controller: self)
            room = r
            r.connect(url: url, token: token)
        case .disconnect:
            room?.leave()
            room = nil
        case let .publishMic(on): room?.setMicrophone(on)
        case let .publishCamera(on): room?.setCamera(on)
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
        case .requestPermission, .permissionSheet:
            break // Task 5: an incoming call asks for nothing.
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

    private func report(_ r: CallKitReport) {
        let callKit = CallCenter.shared.callKit
        switch r {
        case .startOutgoing:
            // Task 5 starts calls; the handle is the conversation until it knows the callee.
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

    // MARK: - Screen

    /// Shown once the call is answered or started and the app is in front; Task 5 replaces it.
    func render() {
        guard !closed else { return }
        let shows = ![.incoming, .ended, .lobby, .preflight].contains(state.phase)
        if shows && UIApplication.shared.applicationState == .active {
            if screen == nil {
                let s = MinimalCallViewController(controller: self)
                screen = s
                window.show(s)
            }
        }
        screen?.render()
    }

    func appActive(_ active: Bool) {
        handle(.appActive(active))
    }

    private func close() {
        guard !closed else { return }
        closed = true
        for (_, item) in timers { item.cancel() }
        timers = [:]
        Tones.play(nil)
        answerAction?.fail()
        answerAction = nil
        screen = nil
        window.hide()
        CallCenter.shared.controllerDidClose(self)
    }
}
