package dk.theta.appearance

import android.app.UiModeManager
import android.content.Context
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Tells Android the app's own Lys / Mørk choice: see modules/theta-appearance/index.ts. */
class ThetaAppearanceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ThetaAppearance")

    // Android 12+ keeps this per app and draws the opening screen with it.
    // Older versions draw it from the phone's setting: nothing to tell them.
    Function("setNightMode") { scheme: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return@Function
      val context = appContext.reactContext ?: return@Function
      val mode = when (scheme) {
        "dark" -> UiModeManager.MODE_NIGHT_YES
        "light" -> UiModeManager.MODE_NIGHT_NO
        else -> UiModeManager.MODE_NIGHT_AUTO
      }
      val uiMode = context.getSystemService(Context.UI_MODE_SERVICE) as UiModeManager
      uiMode.setApplicationNightMode(mode)
    }
  }
}
