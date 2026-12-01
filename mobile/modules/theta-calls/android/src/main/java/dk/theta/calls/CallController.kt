package dk.theta.calls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import dk.theta.calls.core.ApiCall
import dk.theta.calls.core.Call
import dk.theta.calls.core.CallApi
import dk.theta.calls.core.CallJoin
import dk.theta.calls.core.CallMachine
import dk.theta.calls.core.CallState
import dk.theta.calls.core.CallTimer
import dk.theta.calls.core.Effect
import dk.theta.calls.core.Event
import dk.theta.calls.core.OsReport
import dk.theta.calls.core.Outcome
import dk.theta.calls.core.RingPayload
import dk.theta.calls.core.endpoint
import dk.theta.calls.core.event
import dk.theta.calls.core.polled
import dk.theta.calls.core.ringTimeoutMs
import dk.theta.calls.ui.CallActivity
import java.util.UUID

/**
 * Runs one `CallMachine` (main thread only): feeds it events, performs its effects, owns its timers and, while
 * it rings, the ring notification, the screen wake-up and the power-button receiver. The media effects
 * (LiveKit, CallService, tones, permissions) come in Task 5.
 */
class CallController(
    private val ctx: Context,
    val machine: CallMachine,
    val session: SessionStore.Session,
    name: String,
) {
    private val main = Handler(Looper.getMainLooper())
    private val api = CallApi(session.apiBase.trimEnd('/'), session.token, HttpClient.userAgent(ctx))
    private val deviceId = SessionStore.deviceId(ctx)
    val strings = CallResources.strings(ctx, session.locale)
    private val timers = mutableMapOf<CallTimer, Runnable>()
    /** The poll's `meta.state`, sent back as `ifChanged`. */
    private var pollState: String? = null
    /** Answered from the notification or over the lock screen (Task 5): JS opens its thread. */
    var answeredOutside = false
    var closed = false
        private set
    /** The server's `call_cancel` came for this ring (also before it was posted). */
    var cancelled = false
        private set

    /** What the screen draws; Compose recomposes on every change. */
    var state: CallState by mutableStateOf(machine.state)
        private set
    var peerName: String by mutableStateOf(name)
        private set
    var avatar: Bitmap? by mutableStateOf(null)
        private set

    // The ring, while it rings
    private var ringing: RingPayload? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var powerButton: BroadcastReceiver? = null

    init {
        // A push wakes the app in the background: a remote end there closes at once, without a hold.
        handle(Event.AppActive(CallCenter.appResumed))
    }

    fun handle(e: Event) {
        if (closed) return
        val fx = machine.handle(e, System.currentTimeMillis())
        for (f in fx) perform(f)
        state = machine.state
    }

    // The ring

    /** D5 (A7): the cancel push; before the ring is posted it stops the post (CallCenter). */
    fun ringCancelled() {
        cancelled = true
        handle(Event.RingCancelled)
    }

    /**
     * Posts the ring (its avatar already fetched, A20) and starts the machine's ring. A ring the system
     * refuses leaves nothing that could answer it (RF2).
     */
    fun ring(p: RingPayload, picture: Bitmap?) {
        avatar = picture
        val timeout = maxOf(1L, ringTimeoutMs(p.expiresAt, System.currentTimeMillis()))
        if (!CallNotifications.postRing(ctx, p, picture, timeout, strings)) return discard()
        ringing = p
        wake(timeout)
        listenForPowerButton(picture)
        handle(Event.Incoming(p))
        // In front, the system shows a heads-up instead of the full-screen intent: the screen opens itself.
        if (CallCenter.appResumed) {
            try {
                ctx.startActivity(CallNotifications.activityIntent(ctx, CallActivity.ACTION_SHOW_INCOMING, p.callId))
            } catch (e: Exception) {
                Log.w(TAG, "could not open the call screen", e)
            }
        }
    }

    /**
     * The machine's timers run on uptime, which stops while the phone sleeps (and a frozen process runs
     * none): a ring past its `expires_at` ends now, so it neither rings on nor turns the next ring away.
     */
    fun endIfRingExpired() {
        val p = ringing ?: return
        if (System.currentTimeMillis() < p.expiresAt) return
        timers.remove(CallTimer.RING)?.let(main::removeCallbacks)
        handle(Event.TimerFired(CallTimer.RING))
    }

    /** The screen comes on for the ring (the channel's sound rings, A1), for as long as it may ring. */
    @Suppress("DEPRECATION")
    private fun wake(timeoutMs: Long) {
        val pm = ctx.getSystemService(PowerManager::class.java) ?: return
        wakeLock = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "theta:ring").apply {
            setReferenceCounted(false)
            acquire(timeoutMs)
        }
    }

    /**
     * A21: the power button silences the ring: the same notification again, quiet and not insistent.
     * SCREEN_OFF is a system broadcast that cannot be declared in the manifest; not exported, only the system reaches it.
     */
    private fun listenForPowerButton(picture: Bitmap?) {
        val r = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                val p = ringing ?: return
                releaseWakeLock()
                val left = ringTimeoutMs(p.expiresAt, System.currentTimeMillis())
                if (left > 0) CallNotifications.postRing(ctx, p, picture, left, strings, silent = true)
            }
        }
        try {
            ContextCompat.registerReceiver(ctx, r, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED)
            powerButton = r
        } catch (e: Exception) {
            Log.w(TAG, "no power-button silencing", e)
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    /** The ring is over: its notification (never the ongoing call's), the wake lock and the receiver go. */
    private fun stopRinging() {
        ringing?.let { CallNotifications.cancelRing(ctx, it.callId) }
        ringing = null
        releaseWakeLock()
        powerButton?.let { r ->
            try {
                ctx.unregisterReceiver(r)
            } catch (_: Exception) {
            }
        }
        powerButton = null
    }

    // Effects

    private fun perform(f: Effect) {
        when (f) {
            is Effect.Api -> send(f.call)
            is Effect.Start -> {
                timers.remove(f.timer)?.let(main::removeCallbacks)
                val r = Runnable {
                    timers.remove(f.timer)
                    handle(Event.TimerFired(f.timer))
                }
                timers[f.timer] = r
                main.postDelayed(r, (f.seconds * 1000).toLong())
            }
            is Effect.Cancel -> timers.remove(f.timer)?.let(main::removeCallbacks)
            is Effect.Os -> os(f.report)
            is Effect.Close -> close()
            is Effect.Emit -> machine.state.callId?.let { id ->
                CallCenter.emit(id, machine.state.conversationId, f.state, answeredOutside)
                if (f.state == "active" && answeredOutside) CallCenter.openConversation(machine.state.conversationId)
            }
            is Effect.Vibrate -> if (session.haptics) vibrate(f.ms)
            // Task 5 on: LiveKit, CallService, tones, permissions and the lobby.
            is Effect.Connect, Effect.Disconnect, is Effect.PublishMic, is Effect.PublishCamera, is Effect.PlayTone,
            is Effect.RequestPermission, is Effect.PermissionSheet, is Effect.LobbyFailed -> Unit
        }
    }

    private fun os(r: OsReport) {
        when (r) {
            is OsReport.Ended -> stopRinging()
            // Task 5: CallService and its notification.
            OsReport.StartOutgoing, OsReport.OutgoingConnecting, OsReport.OutgoingConnected,
            OsReport.AnswerFulfilled, OsReport.AnswerFailed -> Unit
        }
    }

    /** Sends an `Api` effect; create, join, answer and poll feed their answer back. Decline and cancel outlive us (A22). */
    private fun send(call: ApiCall) {
        val ep = machine.endpoint(call, deviceId, pollState, UUID.randomUUID().toString()) ?: return
        val request = api.request(ep)
        when (call) {
            is ApiCall.Create, ApiCall.Join, ApiCall.Answer ->
                HttpClient.send(request, { CallJoin.from(it) }, urgent = call == ApiCall.Answer) { o -> handle(call.event(o)) }
            ApiCall.Get -> HttpClient.send(request, { Call.from(it) }) { o ->
                if (o is Outcome.Ok) pollState = o.state
                handle(polled(o))
            }
            ApiCall.Decline, ApiCall.Cancel -> CallCenter.finalRequest(request)
            ApiCall.Stats -> Unit // Task 6: the sampler's summary.
        }
    }

    @Suppress("DEPRECATION")
    private fun vibrate(ms: Long) {
        val v = if (Build.VERSION.SDK_INT >= 31) {
            ctx.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            ctx.getSystemService(Vibrator::class.java)
        } ?: return
        if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE)) else v.vibrate(ms)
    }

    private fun close() {
        if (closed) return
        closed = true
        timers.values.forEach(main::removeCallbacks)
        timers.clear()
        stopRinging()
        CallCenter.finishScreen()
        CallCenter.controllerDidClose(this)
    }

    /** Gone without a word to the machine: a ring the system refused, or an idle lobby a ring replaces. */
    fun discard() = close()

    private companion object {
        const val TAG = "ThetaCalls"
    }
}
