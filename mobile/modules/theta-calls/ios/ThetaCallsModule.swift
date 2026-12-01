import ExpoModulesCore

public class ThetaCallsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ThetaCalls")

    // Empty until the native call flow lands (Task 4): JS shows no call UI.
    Function("callCapabilities") { () -> [String] in [] }
  }
}
