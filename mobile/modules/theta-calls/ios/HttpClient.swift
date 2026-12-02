import Foundation

/// Sends `CallApi` requests: 10 s, then it counts as a transport failure.
enum HttpClient {
    private static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 10
        c.timeoutIntervalForResource = 10
        return URLSession(configuration: c)
    }()

    static func send<T: Decodable>(_ request: URLRequest) async -> CallApi.Outcome<T> {
        var r = request
        r.timeoutInterval = 10
        do {
            let (data, response) = try await session.data(for: r)
            return CallApi.decode((response as? HTTPURLResponse)?.statusCode ?? 0, data)
        } catch {
            return .transport
        }
    }

    /// `Theta-app/<version> (ios <version>)`, as the JS side names itself in "Mine aktive logins".
    static let userAgent: String = {
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
        let os = ProcessInfo.processInfo.operatingSystemVersion
        return "Theta-app/\(version) (ios \(os.majorVersion).\(os.minorVersion))"
    }()
}
