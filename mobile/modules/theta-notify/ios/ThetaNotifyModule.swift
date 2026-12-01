import ExpoModulesCore
import Intents
import UserNotifications

/**
 * The app's half of message notifications with faces (OSO-951); the
 * extension in targets/notification-service draws them. Every DM
 * notification is threaded "dm-<conversation id>" (the extension sets it, and
 * the server's `threadId` says the same).
 */
public class ThetaNotifyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ThetaNotify")

    // The conversation was opened: its banners in Notification Center go.
    Function("dismissConversation") { (id: String) -> Void in
      removeDelivered { $0 == "dm-\(id)" }
    }

    // Signed out: the people this account wrote with leave the share sheet
    // and Siri's suggestions, and their banners leave Notification Center.
    Function("clearAll") { () -> Void in
      INInteraction.deleteAll(completion: nil)
      removeDelivered { $0.hasPrefix("dm-") }
    }
  }
}

private func removeDelivered(where matches: @escaping (String) -> Bool) {
  let center = UNUserNotificationCenter.current()
  center.getDeliveredNotifications { delivered in
    let ids = delivered
      .filter { matches($0.request.content.threadIdentifier) }
      .map { $0.request.identifier }
    if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
  }
}
