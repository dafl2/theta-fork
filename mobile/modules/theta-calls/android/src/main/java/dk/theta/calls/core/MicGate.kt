// Android's own (A2, RF3): no Swift twin.
package dk.theta.calls.core

/**
 * The mic while CallService is refused (A2): the call goes on, the mic stays unpublished, and it goes out
 * once the service starts (CallActivity.onResume retries). Kept out of the machine: the machine's
 * `PublishMic` is what the person chose, the gate what the OS lets out.
 */
class MicGate {
    var blocked = false

    /** The effect to run, or null: while blocked, `PublishMic(true)` is held back. */
    fun filter(e: Effect): Effect? = if (blocked && e == Effect.PublishMic(true)) null else e

    /** The service is up: the mic goes out if it is on and the call has published; once. */
    fun unblock(micOn: Boolean, published: Boolean): Effect? {
        val was = blocked
        blocked = false
        return if (was && micOn && published) Effect.PublishMic(true) else null
    }
}
