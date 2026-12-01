package dk.theta.calls.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import dk.theta.calls.CallCenter
import dk.theta.calls.CallController
import dk.theta.calls.DebugLine
import dk.theta.calls.core.Device
import dk.theta.calls.core.Event
import dk.theta.calls.core.Media
import dk.theta.calls.core.Phase
import dk.theta.calls.core.callDuration
import kotlinx.coroutines.delay

/**
 * The call screen: its own task, over the lock screen (manifest, A8). Build A's minimal one (Task 6 replaces
 * it): the ring with Afvis and Besvar, then the name, the status or the timer, mute and Læg på; in debug
 * builds the spike's debug line and T8's restart. An answer (the notification's Besvar, the full-screen
 * screen's or the in-app one) starts CallService before anything else (A2). An intent for a call that is no
 * longer here (it ended meanwhile, or the process was started again) closes it.
 */
class CallActivity : ComponentActivity() {
    private var controller: CallController? = null
    /** The answer waiting for the mic prompt: with video, and its spike path. */
    private var pendingAnswer: Pair<Boolean, String>? = null
    private var asking: Device? = null

    private val answerPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r ->
        val (video, path) = pendingAnswer ?: return@registerForActivityResult
        pendingAnswer = null
        val c = controller ?: return@registerForActivityResult
        if (r[Manifest.permission.RECORD_AUDIO] != true && !granted(Manifest.permission.RECORD_AUDIO)) return@registerForActivityResult c.micDeniedOnAnswer()
        c.answer(video && granted(Manifest.permission.CAMERA), path)
    }

    private val effectPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { _ ->
        val d = asking ?: return@registerForActivityResult
        asking = null
        controller?.permissionResult(d, granted(permission(d)))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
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
        CallCenter.detach(this)
        super.onDestroy()
    }

    private fun show(i: Intent) {
        val id = i.getLongExtra(EXTRA_CALL_ID, -1L)
        val c = CallCenter.controller?.takeIf { !it.closed && (id == -1L || it.state.callId == id) }
        if (c == null) {
            finishAndRemoveTask()
            return
        }
        controller = c
        setContent { CallScreen(c, ::answerTapped) }
        if (i.action == ACTION_ANSWER) {
            // Once: a recreated Activity must not answer again.
            i.setAction(ACTION_SHOW_INCOMING)
            answerTapped(i.getBooleanExtra(EXTRA_VIDEO, false), "notif-action")
        }
    }

    private fun answerTapped(withVideo: Boolean, path: String) {
        val c = controller ?: return
        if (c.state.phase != Phase.INCOMING || pendingAnswer != null) return
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE)) {
            // No mic at all: listen-only, as iOS (A16).
            c.handle(Event.MicrophoneMissing)
            return c.answer(withVideo && granted(Manifest.permission.CAMERA), path)
        }
        val missing = buildList {
            if (!granted(Manifest.permission.RECORD_AUDIO)) add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= 31 && !granted(Manifest.permission.BLUETOOTH_CONNECT)) add(Manifest.permission.BLUETOOTH_CONNECT)
            if (withVideo && !granted(Manifest.permission.CAMERA) && packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                add(Manifest.permission.CAMERA)
            }
        }
        if (!granted(Manifest.permission.RECORD_AUDIO)) {
            pendingAnswer = withVideo to path
            answerPermissions.launch(missing.toTypedArray())
            return
        }
        // Granted: CallService now, synchronously, in the tap (A2).
        c.answer(withVideo && granted(Manifest.permission.CAMERA), path)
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

@Composable
private fun CallScreen(c: CallController, answer: (withVideo: Boolean, path: String) -> Unit) {
    val s = c.state
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(s.connectedAt) {
        while (s.connectedAt != null) {
            now = System.currentTimeMillis()
            delay(1_000)
        }
    }
    val connectedAt = s.connectedAt
    val status = s.status?.let { c.strings(it.key) }
        ?: if (connectedAt != null) callDuration(((now - connectedAt) / 1000).toInt()) else ""
    Box(Modifier.fillMaxSize().background(Color.Black).padding(24.dp)) {
        Column(
            Modifier.fillMaxWidth().padding(top = 96.dp).align(Alignment.TopCenter),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(c.peerName, color = Color.White, fontSize = 28.sp)
            Spacer(Modifier.height(8.dp))
            Text(status, color = Color.White.copy(alpha = 0.7f), fontSize = 17.sp)
            if (DebugLine.enabled) {
                Spacer(Modifier.height(24.dp))
                Text(c.debugLines ?: "", color = Color(0xFF8BC34A), fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                if (s.phase == Phase.ACTIVE) {
                    Spacer(Modifier.height(8.dp))
                    Button(onClick = { c.debugRestartService() }) { Text("Restart mic FGS in 5 s") }
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(bottom = 48.dp).align(Alignment.BottomCenter),
            horizontalArrangement = Arrangement.SpaceEvenly,
        ) {
            if (s.phase == Phase.INCOMING) {
                Button(
                    onClick = { c.handle(Event.DeclineTapped) },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE53935)),
                ) { Text(c.strings("decline")) }
                Button(
                    onClick = { answer(s.media == Media.VIDEO || s.isGroup, if (c.openedInApp) "inapp" else "fsi") },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF43A047)),
                ) { Text(c.strings("answer")) }
            } else if (s.phase != Phase.ENDING && s.phase != Phase.ENDED) {
                Button(onClick = { c.handle(Event.MicTapped) }) { Text(c.strings(if (s.micOn) "micOn" else "micOff")) }
                Button(
                    onClick = { c.handle(Event.HangUpTapped) },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE53935)),
                ) { Text(c.strings("hangUp")) }
            }
        }
    }
}
