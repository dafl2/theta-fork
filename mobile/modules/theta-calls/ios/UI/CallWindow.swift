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

    /// The app's own root, which decides its status bar while the call is minimised.
    var appRootViewController: UIViewController? { previousKey?.rootViewController }

    /// Minimised (F8): the window shrinks to the floating window's frame, so touches outside it reach the
    /// app, and the app's window is key again (its composer and keyboard).
    func releaseKey() {
        previousKey?.makeKey()
    }

    /// Back to the full call: key again, and the app's keyboard goes down.
    func takeKey() {
        guard let w = window else { return }
        previousKey?.endEditing(true)
        w.makeKey()
    }

    func hide() {
        guard let w = window else { return }
        w.isHidden = true
        w.rootViewController = nil
        window = nil
        previousKey?.makeKey()
    }
}
