package dk.theta.calls.ui

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dk.theta.calls.CallCenter
import dk.theta.calls.CallController
import dk.theta.calls.core.Event
import dk.theta.calls.core.Phase

/**
 * The call screen: its own task, over the lock screen (manifest, A8). For now the ring only: who calls,
 * the status, Afvis and Besvar (Besvar is wired in Task 5). An intent for a call that is no longer
 * ringing here (it ended meanwhile, or the process was started again) closes it.
 */
class CallActivity : ComponentActivity() {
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
        // ACTION_ANSWER (the notification's Besvar) answers from Task 5; until then it shows the ring.
        setContent { CallScreen(c) }
    }

    companion object {
        const val ACTION_SHOW_INCOMING = "dk.theta.calls.SHOW_INCOMING"
        const val ACTION_ANSWER = "dk.theta.calls.ANSWER"
        const val EXTRA_CALL_ID = "callId"
        const val EXTRA_VIDEO = "video"
    }
}

@Composable
private fun CallScreen(c: CallController) {
    val s = c.state
    Box(Modifier.fillMaxSize().background(Color.Black).padding(24.dp)) {
        Column(
            Modifier.fillMaxWidth().padding(top = 96.dp).align(Alignment.TopCenter),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(c.peerName, color = Color.White, fontSize = 28.sp)
            Spacer(Modifier.height(8.dp))
            Text(s.status?.let { c.strings(it.key) } ?: "", color = Color.White.copy(alpha = 0.7f), fontSize = 17.sp)
        }
        if (s.phase == Phase.INCOMING) {
            Row(
                Modifier.fillMaxWidth().padding(bottom = 48.dp).align(Alignment.BottomCenter),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                Button(
                    onClick = { c.handle(Event.DeclineTapped) },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE53935)),
                ) { Text(c.strings("decline")) }
                Button(
                    onClick = { /* Task 5: the answer (permissions, CallService, POST /answer). */ },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF43A047)),
                ) { Text(c.strings("answer")) }
            }
        }
    }
}
