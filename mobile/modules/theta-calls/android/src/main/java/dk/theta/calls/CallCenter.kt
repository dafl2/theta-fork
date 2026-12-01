package dk.theta.calls

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import dk.theta.calls.core.CallApi
import dk.theta.calls.core.CallConstants
import dk.theta.calls.core.CallMachine
import dk.theta.calls.core.CallPush
import dk.theta.calls.core.CallStrings
import dk.theta.calls.core.Directory
import dk.theta.calls.core.Endpoint
import dk.theta.calls.core.Event
import dk.theta.calls.core.Media
import dk.theta.calls.core.Request
import dk.theta.calls.core.RingDecision
import dk.theta.calls.core.RingPayload
import dk.theta.calls.core.callStateMap
import dk.theta.calls.ui.CallActivity
import java.lang.ref.WeakReference

/** Why `startCall`/`joinCall` said no; JS reads the `code` (`callRefusal` in src/experiments/calls/bridge.ts). */
class CallRefusal(val code: String) : Exception(code)

/**
 * The hub, process-wide and main-thread only: ring and cancel pushes (from theta-notify through
 * CallPushReceiver, in every app state, before React loads), the notification actions, the one live
 * `CallController`, the call screen, and what JS reads and hears of the call (thread-safe).
 */
object CallCenter {
    private const val TAG = "ThetaCalls"
    private val main = Handler(Looper.getMainLooper())

    var controller: CallController? = null
        private set
    private var screen: WeakReference<Activity>? = null
    private var observing = false

    /** Some Activity of this app is in front (the call screen counts). */
    val appResumed: Boolean
        get() = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)

    /** The machine hears when the app comes to the front and leaves it (iOS: didBecomeActive, didEnterBackground). */
    private fun observeApp() {
        if (observing) return
        observing = true
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onResume(owner: LifecycleOwner) {
                controller?.endIfRingExpired()
                controller?.handle(Event.AppActive(true))
                // A2: back in front (any screen of ours), a refused CallService may start now.
                controller?.retryService()
            }

            override fun onStop(owner: LifecycleOwner) {
                controller?.handle(Event.AppActive(false))
            }
        })
    }

    // Pushes

    /**
     * A `call_ring` or `call_cancel` push. [done] ends the receiver's `goAsync`: after the ring is posted (its
     * avatar fetched first, A20) or at once when nothing rings.
     */
    fun onPush(ctx: Context, body: String, done: () -> Unit) {
        observeApp()
        RingPayload.cancelId(body)?.let { id ->
            // Only the ring: the phone that answered gets the cancel too, and its call goes on. Also when this
            // process no longer has the ring (killed and started again for this push): it would ring on.
            CallNotifications.cancelRing(ctx, id)
            controller?.takeIf { it.machine.state.callId == id }?.ringCancelled()
            return done()
        }
        controller?.endIfRingExpired()
        val session = SessionStore.session(ctx)
        val busy = controller?.machine?.blocksRing ?: false
        val d = RingPayload.decide(body, System.currentTimeMillis(), session != null, busy)
        val notifications = NotificationManagerCompat.from(ctx).areNotificationsEnabled()
        val channel = CallNotifications.callsChannelEnabled(ctx)
        if (session == null || !CallPush.shouldPost(notifications, channel, d)) {
            // Ids and kinds only: never names or tokens.
            val why = when (d) {
                is RingDecision.Ignore -> d.why.name
                is RingDecision.Ring -> "call ${d.p.callId}: notifications=$notifications channel=$channel"
            }
            Log.i(TAG, "ring not shown: $why")
            return done()
        }
        val p = (d as RingDecision.Ring).p
        // R8: an idle lobby, or a call's end or busy hold, is not a call: it closes for the ring.
        controller?.let { idle ->
            idle.handle(Event.HangUpTapped)
            idle.discard()
        }
        val strings = CallResources.strings(ctx, session.locale)
        // A12: the first ring of a cold process makes the channels too.
        CallNotifications.ensureChannels(ctx, strings)
        val c = CallController(ctx.applicationContext, CallMachine.incoming(p), session, p.displayName)
        controller = c
        val path = if (p.isGroup) p.group?.avatar else p.caller.avatar
        val url = path?.takeIf { it.isNotEmpty() }?.let { Directory.avatarUrl(it, session.apiBase) }
        AvatarLoader.load(url, CallConstants.AVATAR_FETCH_CAP_MS) { avatar ->
            // A cancel push during the fetch: nothing was posted, nothing rings.
            if (c.cancelled) c.discard() else if (controller === c && !c.closed) c.ring(p, avatar)
            done()
        }
    }

    // Notification actions

    /** Afvis on the ring notification. [done] runs once the decline request settles, within [capMs] (A22). */
    fun decline(ctx: Context, callId: Long, capMs: Long, done: () -> Unit) {
        val c = controller?.takeIf { it.machine.state.callId == callId && !it.closed }
        if (c == null) {
            // A ring this process no longer runs (it was killed meanwhile): the notification goes, the server hears.
            CallNotifications.cancelRing(ctx, callId)
            val s = SessionStore.session(ctx) ?: return done()
            val api = CallApi(s.apiBase.trimEnd('/'), s.token, HttpClient.userAgent(ctx))
            finalRequest(api.request(Endpoint.Decline(callId, SessionStore.deviceId(ctx))))
            return afterFinalRequests(capMs, done)
        }
        // From the shade with no screen of ours in front: the ring closes at once, no "Afslutter…" (D3).
        if (!appResumed) c.handle(Event.AppActive(false))
        c.handle(Event.DeclineTapped)
        afterFinalRequests(capMs, done)
    }

    /** Læg på on the ongoing call's notification, which names its call by the service token. */
    fun hangUp(token: String, capMs: Long, done: () -> Unit) {
        controller?.takeIf { it.serviceToken == token }?.handle(Event.HangUpTapped)
        afterFinalRequests(capMs, done)
    }

    // Outgoing (JS `startCall`, `joinCall`)

    /**
     * A 1:1 call: the call screen, then Start (its permission check runs there, CallService starts when it is
     * granted, A2). The live call's own conversation brings it back; another one is refused.
     */
    fun startOutgoing(ctx: Context, conversationId: Long, media: Media, isGroup: Boolean) {
        observeApp()
        if (bringBack(ctx, conversationId)) return
        // Task 9: the group lobby.
        if (isGroup) throw CallRefusal("notYet")
        val session = SessionStore.session(ctx) ?: throw CallRefusal("signedOut")
        CallNotifications.ensureChannels(ctx, CallResources.strings(ctx, session.locale))
        val c = CallController(ctx.applicationContext, CallMachine.outgoing(conversationId, media, false), session, "")
        controller = c
        c.loadDirectory()
        showScreen(ctx)
        c.handle(Event.StartTapped(null))
    }

    /** "Tilbage" to the live call; the group lobby ("Deltag") comes in Task 9. */
    fun joinCall(ctx: Context, conversationId: Long) {
        if (bringBack(ctx, conversationId)) return
        throw CallRefusal("notYet")
    }

    /** true: the live call is this conversation's and its screen is in front again; refused for any other. */
    private fun bringBack(ctx: Context, conversationId: Long): Boolean {
        val c = controller?.takeIf { !it.closed } ?: return false
        if (c.state.conversationId != conversationId) throw CallRefusal("alreadyInCall")
        showScreen(ctx)
        return true
    }

    private fun showScreen(ctx: Context) {
        try {
            ctx.startActivity(CallNotifications.showCallIntent(ctx))
        } catch (e: Exception) {
            Log.w(TAG, "could not open the call screen", e)
        }
    }

    // CallService

    /** The service came up ([micAllowed]) or was refused, for the call [token] names; any other call's is ignored (RF3). */
    fun serviceStarted(token: String, micAllowed: Boolean, fgs: String, foreground: Boolean = true) {
        controller?.takeIf { it.serviceToken == token && !it.closed }?.serviceStarted(micAllowed, fgs, foreground)
    }

    // Final requests (A22): decline and cancel outlive the screen and the controller.

    private var inFlight = 0
    private val waiters = mutableListOf<() -> Unit>()

    fun finalRequest(request: Request) {
        inFlight++
        HttpClient.send(request, { }, urgent = true) {
            inFlight--
            if (inFlight == 0) {
                val w = waiters.toList()
                waiters.clear()
                w.forEach { it() }
            }
        }
    }

    /** [done] once no decline or cancel is on its way, or after [capMs], whichever is first; once. */
    fun afterFinalRequests(capMs: Long, done: () -> Unit) {
        if (inFlight == 0) return done()
        var ran = false
        val once = { if (!ran) { ran = true; done() } }
        waiters += once
        main.postDelayed({ waiters.remove(once); once() }, capMs)
    }

    // The screen

    fun attach(a: Activity) {
        screen = WeakReference(a)
    }

    fun detach(a: Activity) {
        if (screen?.get() === a) screen = null
    }

    /** The call screen, if it is resumed (it asks for permissions). */
    fun resumedScreen(): CallActivity? =
        (screen?.get() as? CallActivity)?.takeIf { it.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) }

    fun finishScreen() {
        screen?.get()?.finishAndRemoveTask()
        screen = null
    }

    // The controller

    fun controllerDidClose(c: CallController) {
        if (controller !== c) return
        controller = null
        setCurrentCall(null)
    }

    // JS: what it reads (`currentCall`) and hears. Module functions run on the JS thread: locked.

    private val lock = Any()
    private var call: Map<String, Any?>? = null
    private var emitter: ((String, Map<String, Any?>) -> Unit)? = null
    private var owner: Any? = null

    fun currentCall(): Map<String, Any?>? = synchronized(lock) { call }

    private fun setCurrentCall(c: Map<String, Any?>?) = synchronized(lock) { call = c }

    fun setEmitter(owner: Any, e: (String, Map<String, Any?>) -> Unit) = synchronized(lock) {
        this.owner = owner
        emitter = e
    }

    /** A module going away clears only its own. */
    fun clearEmitter(owner: Any) = synchronized(lock) {
        if (this.owner === owner) {
            this.owner = null
            emitter = null
        }
    }

    /** Only while JS is up; `currentCall` covers a cold start. */
    private fun send(name: String, body: Map<String, Any?>) {
        val e = synchronized(lock) { emitter }
        try {
            e?.invoke(name, body)
        } catch (x: Exception) {
            Log.w(TAG, "could not send $name", x)
        }
    }

    /** `answeredOutside`: answered from the notification or the lock screen; JS opens its thread once. */
    fun emit(callId: Long, conversationId: Long, state: String, answeredOutside: Boolean) {
        val body = callStateMap(callId, conversationId, state, answeredOutside)
        setCurrentCall(if (state == "ended") null else body)
        send("callState", body)
    }

    fun openConversation(id: Long) {
        send("openConversation", mapOf("conversationId" to id))
    }
}

/** The native strings (A5): `assets/CallStrings.json`, read once. */
object CallResources {
    @Volatile private var json: String? = null

    fun strings(ctx: Context, locale: String): CallStrings {
        val j = json ?: try {
            ctx.assets.open("CallStrings.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (_: Exception) {
            "{}"
        }.also { json = it }
        return CallStrings(j, locale)
    }
}
