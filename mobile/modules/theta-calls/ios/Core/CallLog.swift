import Foundation

/// One call's event log, sent with `POST /calls/{id}/stats` (`log`) and, through `sink`, as Sentry
/// breadcrumbs. Codes only: event names, enum values, HTTP statuses, error type names and SDK reasons.
/// Never a name, a user id, message text, a token, a URL or an address. The newest `cap` entries are
/// kept. Written from the main actor and from `HttpClient`'s completions, so it is locked.
final class CallLog: @unchecked Sendable {
    /// `t`: whole ms since the log (the controller) opened. Key names are the stats route's.
    struct Entry: Codable, Equatable {
        let t: Int
        let ev: String
        let d: String?
    }

    static let cap = 300
    static let evMax = 48
    static let dMax = 160

    private let lock = NSLock()
    private let opened: Date
    private var buffer: [Entry] = []
    private let sink: ((Entry) -> Void)?

    init(opened: Date = Date(), sink: ((Entry) -> Void)? = nil) {
        self.opened = opened
        self.sink = sink
    }

    func add(_ ev: String, _ d: String? = nil, now: Date = Date()) {
        let e = Entry(
            t: max(0, Int((now.timeIntervalSince(opened) * 1000).rounded())),
            ev: Self.code(ev),
            d: d.map { String($0.prefix(Self.dMax)) })
        lock.lock()
        buffer.append(e)
        if buffer.count > Self.cap { buffer.removeFirst(buffer.count - Self.cap) }
        lock.unlock()
        sink?(e)
    }

    var entries: [Entry] {
        lock.lock(); defer { lock.unlock() }
        return buffer
    }

    /// The entries as the route's JSON array.
    func toJson() -> Data {
        (try? JSONEncoder().encode(entries)) ?? Data("[]".utf8)
    }

    /// The route's `^[a-z][a-z0-9_.:-]{0,47}$`: lower case, anything else `_`, at most 48 characters.
    static func code(_ ev: String) -> String {
        let allowed = Set("abcdefghijklmnopqrstuvwxyz0123456789_.:-")
        var s = String(ev.lowercased().map { allowed.contains($0) ? $0 : "_" }.prefix(evMax))
        if let f = s.first, !("a"..."z").contains(f) { s = String(("x" + s).prefix(evMax)) }
        return s.isEmpty ? "x" : s
    }

    /// `connect:fail`'s and `fgs:refused`'s detail: the error's type and the start of its message.
    static func describe(_ error: Error) -> String {
        "\(type(of: error)): \(String(String(describing: error).prefix(120)))"
    }
}

/// How a call ended, as the stats route's `endCause`.
enum EndCause: String, Equatable {
    case remoteEnded, unanswered, answeredElsewhere, declinedElsewhere, failed, hungUp

    init(_ e: CallKitEnd) {
        switch e {
        case .remoteEnded: self = .remoteEnded
        case .unanswered: self = .unanswered
        case .answeredElsewhere: self = .answeredElsewhere
        case .declinedElsewhere: self = .declinedElsewhere
        case .failed: self = .failed
        }
    }
}

/// The last call that reached `active` and ended: the post-call feedback prompt's call (`takeEndedCall`),
/// kept in UserDefaults so it outlives a process that ended before JS started.
struct EndedCall: Equatable {
    let callId: Int
    let media: Media
    let seconds: Int
    let endedAt: Date

    static let key = "theta.calls.endedCall"
    /// Older than this, the prompt is not worth showing.
    static let window: TimeInterval = 30 * 60

    /// The JS shape: `{callId, media, seconds, endedAt}`, `endedAt` in epoch ms.
    var body: [String: Any] {
        ["callId": callId, "media": media.rawValue, "seconds": seconds, "endedAt": (endedAt.timeIntervalSince1970 * 1000).rounded()]
    }

    init(callId: Int, media: Media, seconds: Int, endedAt: Date) {
        self.callId = callId; self.media = media; self.seconds = seconds; self.endedAt = endedAt
    }

    init?(body: [String: Any]) {
        guard let id = (body["callId"] as? NSNumber)?.intValue,
              let media = (body["media"] as? String).flatMap(Media.init(rawValue:)),
              let seconds = (body["seconds"] as? NSNumber)?.intValue,
              let ms = (body["endedAt"] as? NSNumber)?.doubleValue else { return nil }
        self.init(callId: id, media: media, seconds: seconds, endedAt: Date(timeIntervalSince1970: ms / 1000))
    }

    func save(_ defaults: UserDefaults) {
        defaults.set(body, forKey: Self.key)
    }

    /// The saved call if it ended within `window`; cleared either way.
    static func take(_ defaults: UserDefaults, now: Date) -> EndedCall? {
        let saved = (defaults.dictionary(forKey: key)).flatMap(EndedCall.init(body:))
        defaults.removeObject(forKey: key)
        guard let saved, now.timeIntervalSince(saved.endedAt) < window else { return nil }
        return saved
    }
}
