package dk.theta.calls

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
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
import dk.theta.calls.core.AudioRoute
import dk.theta.calls.core.Call
import dk.theta.calls.core.CallApi
import dk.theta.calls.core.CallConstants
import dk.theta.calls.core.CallJoin
import dk.theta.calls.core.CallMachine
import dk.theta.calls.core.CallState
import dk.theta.calls.core.CallTimer
import dk.theta.calls.core.Device
import dk.theta.calls.core.Directory
import dk.theta.calls.core.Effect
import dk.theta.calls.core.Endpoint
import dk.theta.calls.core.Event
import dk.theta.calls.core.Media
import dk.theta.calls.core.MicGate
import dk.theta.calls.core.OsReport
import dk.theta.calls.core.Outcome
import dk.theta.calls.core.Phase
import dk.theta.calls.core.PhoneState
import dk.theta.calls.core.RingPayload
import dk.theta.calls.core.Role
import dk.theta.calls.core.endpoint
import dk.theta.calls.core.event
import dk.theta.calls.core.polled
import dk.theta.calls.core.ringTimeoutMs
import dk.theta.calls.ui.CallActivity
import java.util.UUID

/**
 * Runs one `CallMachine` (main thread only): feeds it events, performs its effects, owns its timers, its
 * LiveKit room, its CallService (by a fresh token per dial or answer, A2/RF3) and, while it rings, the ring
 * notification, the screen wake-up and the power-button receiver.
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
    /** Answered from the notification or over the lock screen: JS opens its thread. */
    var answeredOutside = false
    /** The ring screen was opened by us with the app in front (in-app answer, spike path `inapp`). */
    var openedInApp = false
    /** The token of this call's CallService start; a "service started" with another token is not ours. */
    var serviceToken: String? = null
        private set
    /** CallService is in the foreground for this call: its notification may be updated. */
    private var serviceUp = false
    private var room: LiveKitRoom? = null
    /** A2: the mic waits while the service is refused. `published` is ours: a Publish effect ran. */
    val micGate = MicGate()
    private var published = false
    private var noticeTag: String? = null
    /** A `RequestPermission` waiting for the call screen to be resumed. */
    private var pendingPermission: Device? = null
    private val locks = Locks(ctx)
    private val sampler = StatsSampler()

    // The spike's debug line (debug builds)
    private var answerInfo: DebugLine.Answer? = null
    private var fgs: String? = null
    var debugLines: String? by mutableStateOf(null)
        private set
    /** The ongoing notification's text in debug builds. */
    var debugCompact: String? = null
        private set
    private val debugTick = object : Runnable {
        override fun run() {
            refreshDebug()
            if (!closed) main.postDelayed(this, 2_000)
        }
    }
    private var ongoingKey: List<Any?>? = null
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
    /** Who rings (a group ring names the caller: "%@ ringer til gruppen"). */
    var callerName: String? = null
        private set
    /** Some remote camera is on (auto-hide, the locks). */
    var remoteVideoOn: Boolean by mutableStateOf(false)
        private set
    /** The outputs and the one in use, once the room's audio handler has started (A9). */
    var audio: AudioOutputs by mutableStateOf(AudioOutputs(emptyList(), null))
        private set
    /** The toggle pill: a new one replaces the shown one (the screen clears it after `TOGGLE_PILL`). */
    var pill: Pill? by mutableStateOf(null)
        private set
    /** The lock the call holds now, null when none; the screen keeps itself on for `IN_VIDEO`. */
    var lock: PhoneState.Lock? by mutableStateOf(null)
        private set

    // The ring, while it rings
    private var ringing: RingPayload? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var powerButton: BroadcastReceiver? = null

    init {
        // A push wakes the app in the background: a remote end there closes at once, without a hold.
        handle(Event.AppActive(CallCenter.appResumed))
        if (DebugLine.enabled) main.postDelayed(debugTick, 2_000)
    }

    fun handle(e: Event) {
        if (closed) return
        val fx = machine.handle(e, System.currentTimeMillis())
        for (f in fx) perform(f)
        state = machine.state
        updateOngoing()
        updateLocks()
    }

    /** Fed on the next main-loop turn: an effect's answer never re-enters the machine mid-effect. */
    private fun later(e: Event) {
        main.post { handle(e) }
    }

    // Answer and the service

    /**
     * The answer tap, with the mic granted (A2, A16): CallService first, synchronously, then the machine's
     * answer (POST /answer, then LiveKit). [path] is the spike's: inapp, fsi or notif-action. A call no longer
     * ringing ignores it (Signal §2.7).
     */
    fun answer(withVideo: Boolean, path: String) {
        if (closed || state.phase != Phase.INCOMING) return
        answerInfo = DebugLine.Answer(path, DebugLine.locked(ctx))
        answeredOutside = path != "inapp"
        startService(withVideo)
        handle(Event.AnswerTapped(withVideo))
        // Answered: the ring stops now, not once the server has said yes.
        stopRinging()
    }

    /**
     * Spike §2, killed app: a Besvar tap rebuilt this ring after the process died; its service started in the
     * tap with [token]. The answer goes on as any other; the names come with the conversation.
     */
    fun answerRecovered(token: String, withVideo: Boolean, path: String, locked: Boolean, hasMic: Boolean) {
        answerInfo = DebugLine.Answer(path, locked)
        answeredOutside = path != "inapp"
        serviceToken = token
        if (!hasMic) handle(Event.MicrophoneMissing)
        handle(Event.AnswerTapped(withVideo))
        if (!closed) loadDirectory()
    }

    private fun startService(video: Boolean) {
        val t = UUID.randomUUID().toString()
        serviceToken = t
        CallService.start(ctx, t, video, mic = machine.state.micAvailable)
    }

    /**
     * CallService is up for this call ([micAllowed]), or was refused (A2): the call goes on, the mic waits,
     * and the notice says so until the call screen starts the service again.
     */
    fun serviceStarted(micAllowed: Boolean, result: String, foreground: Boolean = true) {
        if (closed) return
        fgs = result
        // No service at all (no mic, no camera): no notification of its own to update.
        serviceUp = micAllowed && foreground
        ongoingKey = null
        if (micAllowed) {
            noticeTag?.let { CallNotifications.cancelNotice(ctx, it) }
            noticeTag = null
            micGate.unblock(state.micOn, published)?.let(::perform)
        } else if (!micGate.blocked && state.micAvailable) {
            // (A phone with no mic is listen-only by the machine's choice: nothing to hold back, no notice.)
            micGate.blocked = true
            // Published already (spike T8): the track goes quiet until the service is back.
            if (published && state.micOn) room?.setMicrophone(false)
            val tag = CallNotifications.tag(state.callId ?: 0L)
            noticeTag = tag
            CallNotifications.postCantHearYou(ctx, tag, peerName, strings, if (DebugLine.enabled) "fgs=$result" else null)
        }
        if (!state.audioActive) handle(Event.AudioActivated) else updateOngoing()
        refreshDebug()
    }

    /** The call screen (or the app) is in front: a refused service may start now (A2). */
    fun retryService() {
        if (closed || !micGate.blocked || serviceUp) return
        val t = serviceToken ?: return
        CallService.start(ctx, t, video = false, mic = state.micAvailable)
    }

    /** Spike T8 (debug builds): CallService goes now and starts again in 5 s, from the background if Home was pressed. */
    fun debugRestartService() {
        val t = serviceToken ?: return
        serviceUp = false
        CallService.debugRestart(ctx, t, video = false, mic = state.micAvailable)
        refreshDebug()
    }

    // The call screen

    /** The screen is resumed: a permission the machine asked for while it was not is asked for now. */
    fun takePendingPermission(): Device? = pendingPermission.also { pendingPermission = null }

    /** The answer of a `RequestPermission` the screen asked the system for. */
    fun permissionResult(d: Device, granted: Boolean) = handle(Event.PermissionResult(d, granted))

    /** A16: a mic denied on answer declines; the sheet says why, and outlives the call (nothing to try again). */
    fun micDeniedOnAnswer() {
        // First: a decline that closes at once then finds the sheet, and leaves the screen up for it.
        CallCenter.showPermissionSheet(PermissionRequest(Device.MICROPHONE, strings, owner = null, retry = null))
        handle(Event.DeclineTapped)
    }

    // The controls

    fun micTapped() {
        if (!state.micAvailable) return
        handle(Event.MicTapped)
        showPill(strings(if (state.micOn) "micOn" else "micOff"))
    }

    /**
     * The video button. Off is always allowed; on needs the camera permission, which the screen asked for
     * ([granted]): a denial shows the sheet, whose "Prøv igen" is the video button again.
     */
    fun cameraTapped(granted: Boolean) {
        if (state.cameraOn) return handle(Event.CameraTapped)
        if (!granted) return CallCenter.showPermissionSheet(cameraSheet())
        handle(Event.CameraTapped)
        // A9: the camera on while on the earpiece moves the call to the speaker.
        room?.let { CallAudio.cameraOn(it.room, audio) }
    }

    /** Answered with video and the camera denied (A16): the call goes on without it, and the sheet says why. */
    fun cameraDeniedOnAnswer() {
        CallCenter.showPermissionSheet(cameraSheet())
    }

    /**
     * "Prøv igen" is the video button of the screen that is live when it is tapped, never a screen held from
     * now: the sheet is process-wide and the screen may be recreated meanwhile.
     */
    private fun cameraSheet() =
        PermissionRequest(Device.CAMERA, strings, owner = this, retry = { CallCenter.resumedScreen()?.toggleCamera() })

    /** A tap on the audio button without the picker: the next output, and the pill says where the sound went. */
    fun cycleOutput() {
        val current = audio.current ?: return
        val next = AudioRoute.next(current, audio.outputs)
        if (next == current) return
        selectOutput(audio.devices.firstOrNull { it.output == next } ?: return)
        showPill(strings(if (next == AudioRoute.Output.SPEAKER) "speakerOn" else "speakerOff"))
    }

    /** The person's own pick ("Lydudgang" or the cycle): sticky (A9). */
    fun selectOutput(d: OutputDevice) {
        val r = room ?: return
        CallAudio.select(r.room, d)
        // Shown at once; the handler's own report follows.
        audio = audio.copy(current = d.output)
        updateLocks()
    }

    private var pills = 0

    private fun showPill(text: String) {
        pill = Pill(text, ++pills)
    }

    fun clearPill(p: Pill) {
        if (pill == p) pill = null
    }

    /** The conversation's name and picture for an outgoing call (R15). */
    fun loadDirectory() {
        val request = api.request(Endpoint.Conversation(state.conversationId))
        HttpClient.send(request, { Directory.from(it) }) { o ->
            if (closed || o !is Outcome.Ok) return@send
            val d = o.value
            val other = d.participants.firstOrNull { !it.isSelf }
            peerName = d.title(strings) { it.user.name ?: "" }
            val path = if (d.isGroup) d.avatar.large else other?.user?.avatar?.large
            path?.takeIf { it.isNotEmpty() }?.let { p ->
                AvatarLoader.load(Directory.avatarUrl(p, session.apiBase), CallConstants.AVATAR_FETCH_CAP_MS) { b ->
                    if (!closed && b != null) {
                        avatar = b
                        ongoingKey = null
                        updateOngoing()
                    }
                }
            }
            ongoingKey = null
            updateOngoing()
        }
    }

    /** The ongoing notification follows the call while CallService has it (only on a change). */
    private fun updateOngoing() {
        if (!serviceUp || closed) return
        val s = state
        val key = listOf(s.phase, s.status, s.connectedAt, peerName, debugCompact)
        if (key == ongoingKey) return
        ongoingKey = key
        CallNotifications.updateOngoing(ctx, this)
    }

    private fun refreshDebug() {
        if (!DebugLine.enabled || closed) return
        val f = DebugLine.fields(ctx, answerInfo, fgs, room?.localLevel)
        debugLines = f.lines
        debugCompact = f.compact
        updateOngoing()
    }

    /**
     * Appendix §10: while the call is ours (its audio active, not ringing here, not over) it holds the lock
     * `PhoneState` picks from the video and the output in use (before the room reports one, the default).
     */
    private fun updateLocks() {
        val s = state
        val live = !closed && s.audioActive && (
            s.phase == Phase.CONNECTING || s.phase == Phase.RINGING || s.phase == Phase.ACCEPTING ||
                s.phase == Phase.ACTIVE || s.phase == Phase.RECONNECTING
            )
        val video = s.cameraOn || remoteVideoOn
        val output = audio.current ?: AudioRoute.default(s.media == Media.VIDEO, audio.known)
        val l = if (live) PhoneState.of(video, output) else null
        locks.apply(l)
        lock = l
    }

    private fun releaseLocks() {
        releaseWakeLock()
        locks.apply(null)
        lock = null
    }

    // The ring

    /** D5 (A7): the cancel push; before the ring is posted it stops the post (CallCenter). Its poll asks without `ifChanged`. */
    fun ringCancelled() {
        cancelled = true
        pollState = null
        handle(Event.RingCancelled)
    }

    /**
     * Posts the ring (its avatar already fetched, A20) and starts the machine's ring. A ring the system
     * refuses leaves nothing that could answer it (RF2).
     */
    fun ring(p: RingPayload, picture: Bitmap?) {
        avatar = picture
        callerName = p.caller.name
        val timeout = maxOf(1L, ringTimeoutMs(p.expiresAt, System.currentTimeMillis()))
        if (!CallNotifications.postRing(ctx, p, picture, timeout, strings)) return discard()
        ringing = p
        wake(timeout)
        listenForPowerButton(picture)
        handle(Event.Incoming(p))
        // In front, the system shows a heads-up instead of the full-screen intent: the screen opens itself.
        if (CallCenter.appResumed) {
            openedInApp = true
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
            // Never logged: the token.
            is Effect.Connect -> {
                room?.leave()
                // A9: the default route follows the camera as it is now, not the call's kind.
                val r = LiveKitRoom(ctx, video = machine.state.cameraOn, sink = { e -> handle(e) }, remoteVideo = ::remoteVideoChanged) { a ->
                    if (closed) return@LiveKitRoom
                    audio = a
                    updateLocks()
                }
                room = r
                sampler.start(r.room)
                r.connect(f.url, f.token)
            }
            Effect.Disconnect -> {
                sampler.stop()
                room?.leave()
                room = null
                published = false
                remoteVideoOn = false
            }
            is Effect.PublishMic -> {
                published = true
                (micGate.filter(f) as? Effect.PublishMic)?.let { room?.setMicrophone(it.on) }
            }
            is Effect.PublishCamera -> {
                published = true
                room?.setCamera(f.on)
            }
            is Effect.PlayTone -> Tones.play(ctx, f.tone)
            is Effect.RequestPermission -> requestPermission(f.device)
            is Effect.PermissionSheet -> permissionSheet(f.device)
            // Task 9: the lobby.
            is Effect.LobbyFailed -> Unit
        }
    }

    /** Asked for by the call screen once it is resumed; known answers and missing hardware come back at once. */
    private fun requestPermission(d: Device) {
        val pm = ctx.packageManager
        if (d == Device.MICROPHONE && !pm.hasSystemFeature(PackageManager.FEATURE_MICROPHONE)) return later(Event.MicrophoneMissing)
        if (d == Device.CAMERA && !pm.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) return later(Event.CameraMissing)
        val permission = if (d == Device.MICROPHONE) Manifest.permission.RECORD_AUDIO else Manifest.permission.CAMERA
        if (CallService.granted(ctx, permission)) return later(Event.PermissionResult(d, true))
        pendingPermission = d
        CallCenter.resumedScreen()?.askPendingPermission()
    }

    /**
     * F13, as iOS: a call that could not start (it is over) gets a sheet that outlives it, whose "Prøv igen"
     * starts it again; in a call, "Prøv igen" asks for the permission again.
     */
    private fun permissionSheet(d: Device) {
        val s = machine.state
        val request = if (s.phase == Phase.ENDED) {
            val (id, media) = s.conversationId to s.media
            val retry: (() -> Unit)? = if (s.role == Role.CALLER && !s.isGroup) {
                {
                    try {
                        CallCenter.startOutgoing(ctx, id, media, isGroup = false)
                    } catch (e: CallRefusal) {
                        Log.i(TAG, "retry refused: ${e.code}")
                    }
                }
            } else {
                null
            }
            PermissionRequest(d, strings, owner = null, retry = retry)
        } else if (d == Device.CAMERA) {
            // The group lobby (Task 9), camera off: "Prøv igen" is the video button again.
            cameraSheet()
        } else {
            PermissionRequest(d, strings, owner = this, retry = { requestPermission(d) })
        }
        CallCenter.showPermissionSheet(request)
    }

    private fun remoteVideoChanged(on: Boolean) {
        if (closed) return
        remoteVideoOn = on
        updateLocks()
    }

    private fun os(r: OsReport) {
        when (r) {
            // Synchronously: the call screen is in front (the permission check ran there).
            OsReport.StartOutgoing -> {
                if (answerInfo == null) answerInfo = DebugLine.Answer("out", DebugLine.locked(ctx))
                startService(machine.state.cameraOn && CallService.granted(ctx, Manifest.permission.CAMERA))
            }
            OsReport.OutgoingConnecting, OsReport.AnswerFailed -> Unit
            OsReport.OutgoingConnected, OsReport.AnswerFulfilled -> stopRinging()
            is OsReport.Ended -> {
                stopRinging()
                endService()
            }
        }
    }

    /** The service, its notifications and the locks go; final requests may keep the service up to 5 s (A22). */
    private fun endService() {
        serviceUp = false
        noticeTag?.let { CallNotifications.cancelNotice(ctx, it) }
        noticeTag = null
        CallService.stop(serviceToken, CallConstants.FINAL_REQUESTS_CAP_MS)
        releaseLocks()
    }

    /** Sends an `Api` effect; create, join, answer and poll feed their answer back. Decline and cancel outlive us (A22). */
    private fun send(call: ApiCall) {
        if (call == ApiCall.Stats) return sendStats()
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
            // Built above: `endpoint` has none for Stats.
            ApiCall.Stats -> Unit
        }
    }

    /** The sampler's summary, best-effort, outliving the screen like a decline (A22). */
    private fun sendStats() {
        val id = machine.state.callId ?: return
        val summary = sampler.summary.stats(HttpClient.appVersion(ctx))
        CallCenter.finalRequest(api.request(Endpoint.Stats(id, summary)))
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
        main.removeCallbacks(debugTick)
        sampler.stop()
        Tones.play(ctx, null)
        room?.leave()
        room = null
        stopRinging()
        endService()
        CallCenter.finishScreen()
        CallCenter.controllerDidClose(this)
    }

    /** Gone without a word to the machine: a ring the system refused, or an idle lobby a ring replaces. */
    fun discard() = close()

    companion object {
        private const val TAG = "ThetaCalls"
    }
}

/** One toggle pill; [seq] tells two equal texts apart, so a second tap shows (and holds) it again. */
data class Pill(val text: String, val seq: Int)
