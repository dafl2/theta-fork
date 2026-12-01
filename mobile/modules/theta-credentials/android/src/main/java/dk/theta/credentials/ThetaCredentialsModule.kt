package dk.theta.credentials

import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPasswordOption
import androidx.credentials.PasswordCredential
import androidx.credentials.exceptions.GetCredentialException
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executor

/** Android's sheet of saved logins: see modules/theta-credentials/index.ts. */
class ThetaCredentialsModule : Module() {
  // The answer only resolves a promise: it runs on whichever thread brings it.
  private val direct = Executor { it.run() }
  // The sheet up now, to close it when the login screen goes. Touched on the
  // main thread only (the sheet starts there; cancelPick posts to it).
  private var pending: CancellationSignal? = null

  override fun definition() = ModuleDefinition {
    Name("ThetaCredentials")

    // Resolves { id, password } for the login picked, or null: none saved,
    // the sheet dismissed, or the phone without Credential Manager. On the
    // main thread: the sheet is an activity of its own.
    AsyncFunction("pickSavedLogin") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.resolve(null)
        return@AsyncFunction
      }
      val request = GetCredentialRequest.Builder()
        .addCredentialOption(GetPasswordOption())
        // No saved login: no sheet at all (not one offering to add an account).
        .setPreferImmediatelyAvailableCredentials(true)
        .build()
      pending?.cancel()
      val signal = CancellationSignal()
      pending = signal
      CredentialManager.create(activity).getCredentialAsync(
        activity,
        request,
        signal,
        direct,
        object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
          override fun onResult(result: GetCredentialResponse) {
            val credential = result.credential
            if (credential is PasswordCredential) {
              promise.resolve(mapOf("id" to credential.id, "password" to credential.password))
            } else {
              promise.resolve(null)
            }
          }

          override fun onError(e: GetCredentialException) {
            promise.resolve(null)
          }
        },
      )
    }.runOnQueue(Queues.MAIN)

    Function("cancelPick") {
      Handler(Looper.getMainLooper()).post {
        pending?.cancel()
        pending = null
      }
    }
  }
}
