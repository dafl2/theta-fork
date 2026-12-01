import UIKit

/// The call's own window over the app (React Native stays underneath): made from the foreground-active
/// scene, key while shown, hidden and released on `.close`.
@MainActor
final class CallWindow {
    private var window: UIWindow?
    private weak var previousKey: UIWindow?
    /// Over the app: the call at +2, the permission sheet at +3.
    private let level: CGFloat

    init(level: CGFloat = 2) { self.level = level }

    var isShown: Bool { window != nil }

    func show(_ root: UIViewController) {
        guard window == nil,
              let scene = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive }) else { return }
        previousKey = scene.windows.first(where: { $0.isKeyWindow })
        let w = UIWindow(windowScene: scene)
        w.windowLevel = UIWindow.Level(rawValue: UIWindow.Level.normal.rawValue + level)
        w.rootViewController = root
        w.makeKeyAndVisible()
        window = w
    }

    func hide() {
        guard let w = window else { return }
        w.isHidden = true
        w.rootViewController = nil
        window = nil
        previousKey?.makeKey()
    }
}
