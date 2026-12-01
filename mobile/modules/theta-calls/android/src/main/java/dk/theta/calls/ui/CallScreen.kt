package dk.theta.calls.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import dk.theta.calls.CallController
import dk.theta.calls.core.Event
import dk.theta.calls.core.Media
import dk.theta.calls.core.Phase
import dk.theta.calls.core.StatusKey
import dk.theta.calls.core.callDuration
import kotlinx.coroutines.delay

/** What the screens ask of the Activity. */
interface CallActions {
    /** Back, or the back arrow: the ring and the call go on behind (Task 7 turns a live call's into PiP). */
    fun back()

    fun answer(withVideo: Boolean, path: String)

    /** The video button: the camera permission first when it is turning on. */
    fun toggleCamera()

    /** The system bars hide over full-bleed video (AutoHide.immersive). */
    fun immersive(on: Boolean)

    /** The keyguard is up: no camera preview behind the ring. */
    val locked: Boolean
}

/** The mode switch (appendix §3.1): the ring while it rings here, else the 1:1 screen. */
@Composable
fun CallScreen(c: CallController, actions: CallActions) {
    val s = c.state
    if (s.phase == Phase.INCOMING) {
        val video = s.media == Media.VIDEO || s.isGroup
        val status = c.callerName?.takeIf { s.isGroup }?.let { c.strings("groupCalling", it) } ?: statusText(c)
        IncomingScreen(
            IncomingModel(c.peerName, c.avatar, video, status),
            c.strings,
            onBack = actions::back,
            onDecline = { c.handle(Event.DeclineTapped) },
            onAnswer = { v -> actions.answer(v, if (c.openedInApp) "inapp" else "fsi") },
        )
    } else {
        OneToOneScreen(c, actions)
    }
}

/**
 * The status line: the machine's key, "Netværksfejl" for a failure (A17); once connected the timer,
 * "Theta 03:21", ticking each second.
 */
@Composable
fun statusText(c: CallController): String {
    val s = c.state
    val connectedAt = s.connectedAt
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(connectedAt, s.status) {
        while (connectedAt != null && s.status == null) {
            now = System.currentTimeMillis()
            delay(1_000 - (now - connectedAt) % 1_000)
        }
    }
    return when (val k = s.status) {
        null -> connectedAt?.let { c.strings("timer", callDuration(((now - it) / 1000).toInt())) } ?: ""
        StatusKey.FAILED -> c.strings("networkFailed")
        else -> c.strings(k.key)
    }
}
