import CallKit
import UIKit

/// The hub (main actor): CallKit before PushKit at launch, the one live `CallController`, and the
/// routing of CallKit's actions and audio activation to it by UUID. A late action or activation of a
/// call that has ended never reaches a newer one.
@MainActor
final class CallCenter {
    static let shared = CallCenter()

    private(set) var callKit: CallKitProvider!
    private var push: PushRegistry?
    private(set) var controller: CallController?
    /// The call whose answer or start action set up the audio session: only its activation counts.
    var audioOwner: UUID?

    private init() {}

    /// From the app delegate's `didFinishLaunching`: the provider first, so a VoIP push that woke the
    /// app can be reported (PushKit's rule).
    func bootstrap() {
        guard callKit == nil else { return }
        callKit = CallKitProvider()
        push = PushRegistry()
        if SessionStore.session() != nil { AudioSession.prepare() }
        let center = NotificationCenter.default
        _ = center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { CallCenter.shared.controller?.appActive(true) }
        }
        _ = center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { CallCenter.shared.controller?.appActive(false) }
        }
    }

    // MARK: - PushKit

    /// Every VoIP push reports a call to CallKit before `completion`: one that rings, or one ended at once
    /// (Review Focus 1 and 2).
    func handleVoipPush(_ payload: [AnyHashable: Any], completion: @escaping () -> Void) {
        let session = SessionStore.session()
        let uuid = UUID()
        switch RingPayload.decide(payload, now: Date(), hasSession: session != nil, hasActiveCall: controller != nil) {
        case let .ring(p):
            guard let session else { return completion() } // decide rings only with a session
            let c = CallController(uuid: uuid, machine: .incoming(p), session: session, title: p.callKitName)
            controller = c
            let update = CallKitProvider.update(handle: p.callKitHandle, name: p.callKitName, video: p.callKitVideo)
            callKit.reportIncoming(uuid, callId: p.callId, update: update) { [weak self] error in
                MainActor.assumeIsolated {
                    if let error {
                        // Do Not Disturb or a blocked handle: nothing rings here; the server's 60 s ends it.
                        NSLog("[ThetaCalls] incoming call not shown: \(error)")
                        self?.callKit.forget(uuid)
                        if self?.controller === c { self?.controller = nil }
                    } else {
                        c.handle(.incoming(p))
                    }
                    completion()
                }
            }
        case let .reportAndEnd(end):
            let update = CallKitProvider.update(handle: "theta", name: nil, video: false)
            callKit.reportIncoming(uuid, callId: nil, update: update) { [weak self] error in
                MainActor.assumeIsolated {
                    if error == nil { self?.callKit.reportEnded(uuid, end) }
                    completion()
                }
            }
        }
    }

    func voipTokenChanged(_ token: String?) {
        guard let token else { return JSBridge.shared.setVoipToken(nil) }
        let profile = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision").flatMap { try? Data(contentsOf: $0) }
        JSBridge.shared.setVoipToken(["token": token, "env": ApsEnvironment.parse(mobileprovision: profile)])
    }

    // MARK: - CallKit actions, by UUID

    private func current(_ uuid: UUID) -> CallController? {
        controller?.uuid == uuid ? controller : nil
    }

    func perform(answer action: CXAnswerCallAction) {
        guard let c = current(action.callUUID) else { return action.fail() }
        c.answer(action)
    }

    /// `CXEndCallAction` is a hang-up (a decline while it rings), never a separate decline.
    func perform(end action: CXEndCallAction) {
        guard let c = current(action.callUUID) else {
            callKit.forget(action.callUUID)
            return action.fulfill()
        }
        c.end(action)
    }

    func perform(start action: CXStartCallAction) {
        guard let c = current(action.callUUID) else { return action.fail() }
        AudioSession.configure(videoChat: action.isVideo)
        audioOwner = c.uuid
        action.fulfill()
    }

    func perform(mute action: CXSetMutedCallAction) {
        guard let c = current(action.callUUID) else { return action.fulfill() }
        c.mute(action)
    }

    func audioDidActivate() {
        AudioSession.activated()
        guard let c = controller, c.uuid == audioOwner else { return }
        c.handle(.audioActivated)
    }

    func audioDidDeactivate() {
        AudioSession.deactivated()
    }

    func callKitReset() {
        // Every call is gone from CallKit: a hang-up closes ours at once, whatever its phase.
        controller?.handle(.hangUpTapped)
    }

    // MARK: - The controller

    func controllerDidClose(_ c: CallController) {
        guard controller === c else { return }
        controller = nil
        if audioOwner == c.uuid { audioOwner = nil }
        JSBridge.shared.setCurrentCall(nil)
    }

    func emit(callId: Int, conversationId: Int, state: String) {
        let body: [String: Any] = ["callId": callId, "conversationId": conversationId, "state": state]
        JSBridge.shared.setCurrentCall(state == "ended" ? nil : body)
        JSBridge.shared.send("callState", body)
    }

    func openConversation(_ id: Int) {
        JSBridge.shared.send("openConversation", ["conversationId": id])
    }
}

/// What the JS side reads and hears. The module's functions run on the JS thread and the calls on the
/// main thread, so this is locked.
final class JSBridge: @unchecked Sendable {
    static let shared = JSBridge()
    private let lock = NSLock()
    private var call: [String: Any]?
    private var voip: [String: Any]?
    private var emitter: ((String, [String: Any]) -> Void)?

    var currentCall: [String: Any]? { lock.lock(); defer { lock.unlock() }; return call }
    var voipToken: [String: Any]? { lock.lock(); defer { lock.unlock() }; return voip }

    func setEmitter(_ e: ((String, [String: Any]) -> Void)?) { lock.lock(); emitter = e; lock.unlock() }
    func setCurrentCall(_ c: [String: Any]?) { lock.lock(); call = c; lock.unlock() }

    func setVoipToken(_ v: [String: Any]?) {
        lock.lock(); voip = v; lock.unlock()
        if let v { send("voipToken", v) }
    }

    /// Only while JS is up; `currentCall`/`currentVoipToken` cover a cold start.
    func send(_ name: String, _ body: [String: Any]) {
        lock.lock(); let e = emitter; lock.unlock()
        e?(name, body)
    }
}

/// The `ThetaCallsResources` bundle: sounds, the CallKit icon and the native strings (R4).
enum CallResources {
    private final class Token {}

    static let bundle: Bundle = {
        for b in [Bundle.main, Bundle(for: Token.self)] {
            if let url = b.url(forResource: "ThetaCallsResources", withExtension: "bundle"), let r = Bundle(url: url) { return r }
        }
        return Bundle.main
    }()

    static func url(_ name: String, _ ext: String, subdirectory: String? = nil) -> URL? {
        bundle.url(forResource: name, withExtension: ext)
            ?? subdirectory.flatMap { bundle.url(forResource: name, withExtension: ext, subdirectory: $0) }
    }

    private static let json: Data = url("CallStrings", "json").flatMap { try? Data(contentsOf: $0) } ?? Data("{}".utf8)

    static func strings(locale: String) -> CallStrings { CallStrings(json: json, locale: locale) }
}
