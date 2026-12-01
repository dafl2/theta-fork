package dk.theta.notify

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The app's half of message notifications with faces (OSO-951): see modules/theta-notify/index.ts. */
class ThetaNotifyModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ThetaNotify")

    // Registered with the push token (src/auth/AuthProvider.tsx): this build
    // draws `comm.kind` "activity" and `media` (ActivityPictures), so the
    // server may send them to it (OSO-1028); and it takes a `traySync` push
    // before Expo can draw it (TraySync, OSO-1443).
    Constant("pushCapabilities") { listOf("activity-push", "tray-sync") }

    Function("dismissConversation") { id: String ->
      DmNotifier.dismiss(context(), id)
    }

    Function("clearAll") {
      DmNotifier.clearAll(context())
    }
  }

  private fun context() = requireNotNull(appContext.reactContext) { "No React context" }.applicationContext
}
