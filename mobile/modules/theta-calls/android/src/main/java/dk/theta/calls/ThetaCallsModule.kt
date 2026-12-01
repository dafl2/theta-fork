package dk.theta.calls

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ThetaCallsModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("ThetaCalls")

        // Capabilities.forSdk(Build.VERSION.SDK_INT) from Task 5 on.
        Function("callCapabilities") { emptyList<String>() }

        Constant("debugTools") { BuildConfig.DEBUG }
    }
}
