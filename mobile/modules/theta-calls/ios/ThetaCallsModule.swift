import ExpoModulesCore

/// The JS surface (index.ts). Functions run on the JS thread: the session goes to the keychain, and what
/// JS reads of the call comes from `JSBridge`, never from the main-actor `CallCenter`.
public class ThetaCallsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ThetaCalls")

    Events("callState", "voipToken", "openConversation")

    OnCreate {
      JSBridge.shared.setEmitter(self) { [weak self] name, body in self?.sendEvent(name, body) }
    }

    OnDestroy {
      JSBridge.shared.clearEmitter(self)
    }

    // R1: `{token, apiBase, locale, haptics}` while `calls` is on, null otherwise and at sign-out.
    Function("setSession") { (s: [String: Any]?) in
      SessionStore.save(s.flatMap { SessionStore.Session($0) })
    }

    Function("callCapabilities") { () -> [String] in ["calls"] }

    Function("currentCall") { () -> [String: Any]? in JSBridge.shared.currentCall }

    Function("currentVoipToken") { () -> [String: Any]? in JSBridge.shared.voipToken }
  }
}
