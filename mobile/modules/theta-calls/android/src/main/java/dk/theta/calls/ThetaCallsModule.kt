package dk.theta.calls

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The JS surface (index.ts), as on iOS (A3). Functions run on the JS thread: the session goes to
 * SessionStore, and what JS reads of the call comes from CallCenter's locked copy.
 */
class ThetaCallsModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("ThetaCalls")

        Events("callState", "voipToken", "openConversation")

        OnCreate {
            CallCenter.setEmitter(this@ThetaCallsModule) { name, body -> sendEvent(name, body) }
        }

        OnDestroy {
            CallCenter.clearEmitter(this@ThetaCallsModule)
        }

        // A4: `{token, apiBase, locale, haptics}` while `calls` is on, null otherwise and at sign-out. A12: the
        // channels again, so their names follow the account's locale.
        Function("setSession") { s: Map<String, Any?>? ->
            val ctx = appContext.reactContext?.applicationContext
            if (ctx != null) {
                val session = SessionStore.Session.from(s)
                SessionStore.save(ctx, session)
                if (session != null) CallNotifications.ensureChannels(ctx, CallResources.strings(ctx, session.locale))
            }
        }

        // Capabilities.forSdk(Build.VERSION.SDK_INT) from Task 5 on: until then the server rings no Android build.
        Function("callCapabilities") { emptyList<String>() }

        Function("currentCall") { CallCenter.currentCall() }

        // No PushKit on Android (A3): the ring comes through FCM, so there is no VoIP token.
        Function("currentVoipToken") { null as Map<String, Any?>? }

        Constant("debugTools") { BuildConfig.DEBUG }
    }
}
