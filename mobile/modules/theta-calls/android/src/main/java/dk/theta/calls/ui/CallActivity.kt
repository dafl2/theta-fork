package dk.theta.calls.ui

import android.Manifest
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color as AndroidColor
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import dk.theta.calls.CallActionReceiver
import dk.theta.calls.CallCenter
import dk.theta.calls.CallController
import dk.theta.calls.CallNotifications
import dk.theta.calls.CallResources
import dk.theta.calls.SessionStore
import dk.theta.calls.core.CallStrings
import dk.theta.calls.core.Device
import dk.theta.calls.core.Event
import dk.theta.calls.core.Phase
import dk.theta.calls.core.PhoneState

/**
 * The call screen: its own task, over the lock screen (manifest, A8), always dark, edge to edge. The ring
 * (IncomingScreen), the 1:1 call (OneToOneScreen) and, over either, the permission sheet (F13), which outlives
 * a call that could not start. An answer (the notification's Besvar, the full-screen screen's or the in-app one)
 * starts CallService before anything else (A2). An intent for a call that is no longer here (it ended
 * meanwhile, or the process was started again) closes it; a ring whose process died gets Task 5's recovery.
 */
class CallActivity : ComponentActivity() {
    private var controller: CallController? = null
    /** The answer waiting for the permission prompt: with video, its spike path, and whether the camera was asked. */
    private var pendingAnswer: PendingAnswer? = null
    private var asking: Device? = null
    /** A ring this process does not hold (it died after the ring; spike §2): its id, until Besvar rebuilds it. */
    private var lostCallId: Long? = null
    private var recovering by mutableStateOf(false)

    private class PendingAnswer(val video: Boolean, val path: String, val askedCamera: Boolean)

    private val answerPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r ->
        val a = pendingAnswer ?: return@registerForActivityResult
        pendingAnswer = null
        if (r[Manifest.permission.RECORD_AUDIO] != true && !granted(Manifest.permission.RECORD_AUDIO)) {
            // A16: no mic, no answer; the sheet says why (and keeps this screen until it is closed).
            val c = controller
            if (c != null) return@registerForActivityResult c.micDeniedOnAnswer()
            lostCallId?.let { CallCenter.micDeniedWithoutCall(this, it) } ?: finishAndRemoveTask()
            return@registerForActivityResult
        }
        // Answered without the camera it was asked for: the call goes on without video, the sheet says why (also
        // for a ring rebuilt after the process died, once its controller exists).
        proceed(a.video, a.path, cameraDenied = a.askedCamera && !granted(Manifest.permission.CAMERA))
    }

    private val effectPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { _ ->
        val d = asking ?: return@registerForActivityResult
        asking = null
        controller?.permissionResult(d, granted(permission(d)))
    }

    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        controller?.cameraTapped(ok)
    }

    private val actions = object : CallActions {
        override fun back() = minimise()

        override fun answer(withVideo: Boolean, path: String) = answerTapped(withVideo, path)

        override fun toggleCamera() = this@CallActivity.toggleCamera()

        override fun immersive(on: Boolean) {
            val w = WindowCompat.getInsetsController(window, window.decorView)
            if (on) {
                w.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                w.hide(WindowInsetsCompat.Type.systemBars())
            } else {
                w.show(WindowInsetsCompat.Type.systemBars())
            }
        }

        override val locked: Boolean
            get() = getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(AndroidColor.TRANSPARENT), SystemBarStyle.dark(AndroidColor.TRANSPARENT))
        super.onCreate(savedInstanceState)
        // Light icons on black, whatever the app's theme says.
        WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = false
        // The volume keys set the call's volume (appendix §6.6).
        volumeControlStream = AudioManager.STREAM_VOICE_CALL
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = minimise()
        })
        CallCenter.attach(this)
        show(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        show(intent)
    }

    override fun onResume() {
        super.onResume()
        askPendingPermission()
        // A2: the service was refused; in front, it may start now.
        controller?.retryService()
    }

    override fun onDestroy() {
        // A sheet that outlived its call goes with the screen that showed it.
        if (isFinishing) CallCenter.dropOwnerlessSheet()
        CallCenter.detach(this)
        super.onDestroy()
    }

    /**
     * Back and the back arrow: the ring rings on and the call goes on behind (its notification leads back).
     * Task 7 makes a live call's system picture-in-picture.
     */
    private fun minimise() {
        moveTaskToBack(true)
    }

    private fun show(i: Intent) {
        // The singleTask screen is reused: a new call starts without the last one's window flags.
        @Suppress("DEPRECATION")
        window.clearFlags(WindowManager.LayoutParams.FLAG_IGNORE_CHEEK_PRESSES or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val id = i.getLongExtra(EXTRA_CALL_ID, -1L)
        val c = CallCenter.controller?.takeIf { !it.closed && (id == -1L || it.state.callId == id) }
        val ring = i.action == ACTION_ANSWER || i.action == ACTION_SHOW_INCOMING
        if (c == null && (id == -1L || !ring || CallCenter.controller?.closed == false)) {
            finishAndRemoveTask()
            return
        }
        controller = c
        if (c != null) {
            setCall(c)
        } else {
            // Spike §2, killed app: the ring outlived its process. Besvar asks the server (CallCenter.recoverAnswer).
            lostCallId = id
            val video = i.getBooleanExtra(EXTRA_VIDEO, false)
            val strings = CallResources.strings(this, SessionStore.session(this)?.locale ?: "da")
            setContent {
                Root {
                    LostRingScreen(strings, video, recovering, back = ::minimise, decline = {
                        CallCenter.decline(applicationContext, id, CallActionReceiver.CAP_MS) { }
                        finishAndRemoveTask()
                    }, answer = { v -> answerTapped(v, "fsi") })
                }
            }
        }
        if (i.action == ACTION_ANSWER) {
            // Once: a recreated Activity must not answer again.
            i.setAction(ACTION_SHOW_INCOMING)
            answerTapped(i.getBooleanExtra(EXTRA_VIDEO, false), "notif-action")
        }
    }

    private fun setCall(c: CallController) {
        setContent {
            Root {
                WindowFlags(c)
                CallScreen(c, actions)
            }
        }
    }

    /** The theme, black behind everything, and the permission sheet over it all. */
    @Composable
    private fun Root(content: @Composable () -> Unit) {
        CallTheme {
            Box(Modifier.fillMaxSize().background(Color.Black)) {
                content()
                CallCenter.sheet?.let { r ->
                    PermissionSheet(r, openSettings = ::openSettings, close = { retry -> CallCenter.sheetClosed(retry) })
                }
            }
        }
    }

    /** Appendix §3.14: video keeps the screen on; once connected, a cheek on the glass presses nothing. */
    @Composable
    private fun WindowFlags(c: CallController) {
        val keepOn = c.lock == PhoneState.Lock.IN_VIDEO
        LaunchedEffect(keepOn) {
            if (keepOn) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        val connected = c.state.connectedAt != null
        LaunchedEffect(connected) {
            @Suppress("DEPRECATION")
            if (connected) {
                window.addFlags(WindowManager.LayoutParams.FLAG_IGNORE_CHEEK_PRESSES)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_IGNORE_CHEEK_PRESSES)
            }
        }
    }

    /** "Åbn Indstillinger": the app's own settings page, where Tilladelser is. */
    private fun openSettings() {
        try {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
        } catch (_: Exception) {
        }
    }

    /** The video button, and the camera sheet's "Prøv igen": turning on asks for the camera first. */
    fun toggleCamera() {
        val c = controller ?: return
        if (c.state.cameraOn) return c.cameraTapped(true)
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) return
        if (granted(Manifest.permission.CAMERA)) c.cameraTapped(true) else cameraPermission.launch(Manifest.permission.CAMERA)
    }

    private fun answerTapped(withVideo: Boolean, path: String) {
        val c = controller
        if (pendingAnswer != null || recovering) return
        if (c == null) {
            // The ring stops at the tap, whatever the server says next.
            CallNotifications.cancelRing(this, lostCallId ?: return)
        } else if (c.state.phase != Phase.INCOMING) {
            return
        }
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE)) {
            // No mic at all: listen-only, as iOS (A16).
            c?.handle(Event.MicrophoneMissing)
            return proceed(withVideo, path)
        }
        val missing = buildList {
            if (!granted(Manifest.permission.RECORD_AUDIO)) add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= 31 && !granted(Manifest.permission.BLUETOOTH_CONNECT)) add(Manifest.permission.BLUETOOTH_CONNECT)
            if (withVideo && !granted(Manifest.permission.CAMERA) && packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                add(Manifest.permission.CAMERA)
            }
        }
        // Asked when the mic is missing, or the camera for a video answer; Bluetooth only rides along with them (A9).
        val askCamera = Manifest.permission.CAMERA in missing
        if (!granted(Manifest.permission.RECORD_AUDIO) || askCamera) {
            pendingAnswer = PendingAnswer(withVideo, path, askCamera)
            answerPermissions.launch(missing.toTypedArray())
            return
        }
        proceed(withVideo, path)
    }

    /** Granted: CallService now, synchronously, in the tap (A2); for a lost ring, then the server is asked. */
    private fun proceed(withVideo: Boolean, path: String, cameraDenied: Boolean = false) {
        if (gone) return
        val c = controller
        if (c != null) {
            c.answer(withVideo && granted(Manifest.permission.CAMERA), path)
            if (cameraDenied) c.cameraDeniedOnAnswer()
            return
        }
        val id = lostCallId ?: return
        recovering = true
        CallCenter.recoverAnswer(this, id, withVideo, path) { answered ->
            recovering = false
            // The server answered after this screen went (closed, or the system destroyed it): nothing to draw on.
            if (gone) return@recoverAnswer
            val rebuilt = CallCenter.controller?.takeIf { answered && !it.closed && it.state.callId == id }
            if (rebuilt == null) return@recoverAnswer finishAndRemoveTask()
            lostCallId = null
            controller = rebuilt
            setCall(rebuilt)
            if (cameraDenied) rebuilt.cameraDeniedOnAnswer()
        }
    }

    /** A `RequestPermission` the machine made while this screen was not resumed (or now, when it is). */
    fun askPendingPermission() {
        if (asking != null) return
        val d = controller?.takePendingPermission() ?: return
        asking = d
        val list = if (d == Device.MICROPHONE && Build.VERSION.SDK_INT >= 31) {
            arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(permission(d))
        }
        effectPermissions.launch(list)
    }

    /** Finishing or destroyed: a late callback draws and finishes nothing. */
    private val gone: Boolean get() = isFinishing || isDestroyed

    private fun permission(d: Device) = if (d == Device.MICROPHONE) Manifest.permission.RECORD_AUDIO else Manifest.permission.CAMERA

    private fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    companion object {
        const val ACTION_SHOW_INCOMING = "dk.theta.calls.SHOW_INCOMING"
        const val ACTION_SHOW_CALL = "dk.theta.calls.SHOW_CALL"
        const val ACTION_ANSWER = "dk.theta.calls.ANSWER"
        const val EXTRA_CALL_ID = "callId"
        const val EXTRA_VIDEO = "video"
    }
}

/** A ring whose process died (spike §2): no name until the server is asked; Afvis and Besvar as any ring. */
@Composable
private fun LostRingScreen(
    strings: CallStrings,
    video: Boolean,
    recovering: Boolean,
    back: () -> Unit,
    decline: () -> Unit,
    answer: (withVideo: Boolean) -> Unit,
) {
    val status = if (recovering) strings("connecting") else if (video) strings("videoCallIncoming") else strings("voiceCallIncoming")
    IncomingScreen(
        IncomingModel(name = "", avatar = null, video = video, status = status, buttons = !recovering),
        strings,
        onBack = back,
        onDecline = decline,
        onAnswer = answer,
    )
}
