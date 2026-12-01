import ExpoModulesCore
import UIKit

/**
 * VOICEOVER IN THE ACCOUNT'S LANGUAGE (OSO-1339, WCAG 3.1.1). Theta's language
 * is the account's (`me.locale`), not the phone's, so VoiceOver read an English
 * Theta on a Danish phone in the Danish voice. Apple: setting
 * `accessibilityLanguage` on the app's UIApplication sets the language for the
 * whole app, every element that names none of its own. Greenlandic is spoken
 * with the Danish voice: iOS has none of its own.
 */
public class ThetaLanguageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ThetaLanguage")

    Function("setSpokenLanguage") { (tag: String) in
      DispatchQueue.main.async {
        UIApplication.shared.accessibilityLanguage = tag
      }
    }
  }
}
