@file:OptIn(ExperimentalMaterial3Api::class)

package dk.theta.calls.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dk.theta.calls.CallController
import dk.theta.calls.DebugLine
import dk.theta.calls.R
import dk.theta.calls.core.AudioRoute
import dk.theta.calls.core.AutoHide
import dk.theta.calls.core.CallConstants
import dk.theta.calls.core.CallLayout
import dk.theta.calls.core.Event
import dk.theta.calls.core.Phase
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The 1:1 call from dialling (or answering) to its end. Before it connects: the picture blurred, a 96 dp
 * avatar, the name and the status (appendix §3.10; with the camera on, Task 7's mirrored preview). Connected:
 * the picture blurred 15 dp with a 112 dp avatar (appendix §3.9) under the top bar. The controls sheet hides
 * after `AUTO_HIDE` only while `AutoHide.runs`; a tap on the call toggles it (spec §6.4 Android).
 */
@Composable
fun OneToOneScreen(c: CallController, actions: CallActions) {
    val s = c.state
    val strings = c.strings
    val over = s.phase == Phase.ENDING || s.phase == Phase.ENDED
    val connected = s.connectedAt != null
    var picker by remember { mutableStateOf(false) }
    val runs = AutoHide.runs(c.remoteVideoOn, s.phase, controlsForced = picker)
    val mayHide by rememberUpdatedState(runs || over)
    // Hidden only when auto-hide may run (or the call is over); Expanded is the group's (Task 9).
    val sheet = rememberControlsSheetState(hidden = over) { v ->
        when (v) {
            SheetValue.Hidden -> mayHide
            SheetValue.Expanded -> false
            SheetValue.PartiallyExpanded -> true
        }
    }
    val scope = rememberCoroutineScope()
    var poke by remember { mutableIntStateOf(0) }

    // Auto-hide: AUTO_HIDE after the controls settle, restarted by a poke.
    LaunchedEffect(runs, sheet.currentValue, poke) {
        if (!runs || sheet.currentValue != SheetValue.PartiallyExpanded) return@LaunchedEffect
        delay((CallConstants.AUTO_HIDE * 1000).toLong())
        sheet.hide()
    }
    // Over: the controls go. Auto-hide may no longer run (reconnecting, the picker): they come back.
    LaunchedEffect(over, runs) {
        if (over) sheet.hide() else if (!runs && sheet.currentValue == SheetValue.Hidden) sheet.partialExpand()
    }
    // The other person's camera came on: they show (to hide again after AUTO_HIDE).
    LaunchedEffect(c.remoteVideoOn) {
        if (c.remoteVideoOn && !over) sheet.partialExpand()
    }
    // Back in front: they show.
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val o = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_START) scope.launch { if (!over) sheet.partialExpand() }
        }
        owner.lifecycle.addObserver(o)
        onDispose { owner.lifecycle.removeObserver(o) }
    }

    val hidden = sheet.targetValue == SheetValue.Hidden
    val compact = LocalConfiguration.current.screenWidthDp < 600
    val immersive = AutoHide.immersive(s.remotes.size, c.remoteVideoOn, compact, hidden && !over)
    LaunchedEffect(immersive) { actions.immersive(immersive) }

    val size = CallLayout.buttonSize(LocalConfiguration.current.smallestScreenWidthDp).dp
    val controls = CallLayout.controls(AudioRoute.buttonVisible(s.cameraOn, c.audio.known), lobby = false, ringToggle = false)
    val status = statusText(c)

    ControlsSheet(
        sheet,
        row = {
            for (control in controls) {
                when (control) {
                    CallLayout.Control.AUDIO -> AudioButton(c.audio, strings, size, onCycle = c::cycleOutput, onPicker = { picker = true })
                    CallLayout.Control.VIDEO -> Toggle(
                        on = s.cameraOn, onIcon = R.drawable.ic_call_video, offIcon = R.drawable.ic_call_video_off,
                        label = strings("camera"), state = if (s.cameraOn) strings("stateOn") else strings("stateOff"), size = size,
                    ) { if (!over) actions.toggleCamera() }
                    CallLayout.Control.MIC -> Toggle(
                        on = s.micOn, onIcon = R.drawable.ic_call_mic, offIcon = R.drawable.ic_call_mic_off,
                        label = strings("microphone"), state = if (s.micOn) strings("stateOn") else strings("stateOff"), size = size,
                    ) { if (!over) c.micTapped() }
                    CallLayout.Control.HANG_UP -> CallButton(
                        R.drawable.ic_call_hang_up, strings("hangUp"), size, 24.dp, CallColors.HangUp, Color.White,
                    ) { c.handle(Event.HangUpTapped) }
                    // The lobby's (Task 9).
                    CallLayout.Control.RING -> Unit
                }
            }
        },
    ) { bottom ->
        Box(
            Modifier
                .fillMaxSize()
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {
                    scope.launch {
                        if (sheet.currentValue == SheetValue.Hidden) {
                            if (!over) sheet.partialExpand()
                        } else if (runs) {
                            sheet.hide()
                        }
                    }
                },
        ) {
            BlurredAvatar(c.avatar, if (connected) 15.dp else 25.dp, dim = 0.4f)
            if (connected) {
                Column(
                    Modifier.fillMaxSize().padding(bottom = bottom).statusBarsPadding(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Avatar(c.avatar, c.peerName, 112.dp)
                    Debug(c)
                }
                // The end status holds with it, also over video whose bar had auto-hidden.
                AnimatedVisibility(!hidden || over, enter = fadeIn(), exit = fadeOut()) {
                    TopBar(c.peerName, status, strings("minimise"), actions::back)
                }
            } else {
                Column(Modifier.fillMaxSize().statusBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Row(Modifier.fillMaxWidth().height(64.dp), verticalAlignment = Alignment.CenterVertically) {
                        BackArrow(strings("minimise"), actions::back)
                    }
                    Avatar(c.avatar, c.peerName, 96.dp)
                    Text(
                        c.peerName, style = MaterialTheme.typography.headlineMedium.onVideo(), textAlign = TextAlign.Center,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 16.dp, start = 24.dp, end = 24.dp),
                    )
                    Text(status, style = MaterialTheme.typography.bodyMedium.onVideo(), modifier = Modifier.padding(top = 8.dp))
                    Debug(c)
                }
            }
            TogglePill(
                c.pill, c::clearPill,
                Modifier.fillMaxWidth().statusBarsPadding().padding(top = 72.dp),
            )
        }
    }
    if (picker) {
        AudioPickerSheet(c.audio, strings, onPick = c::selectOutput, onDismiss = { picker = false; poke++ })
    }
}

/** A toggle (appendix §3.4): 28 dp icon; dark while on, light while off. */
@Composable
private fun Toggle(on: Boolean, onIcon: Int, offIcon: Int, label: String, state: String, size: Dp, onClick: () -> Unit) {
    CallButton(
        if (on) onIcon else offIcon, label, size, 28.dp,
        state = state,
        container = if (on) CallColors.ToggleOn else CallColors.ToggleOff,
        tint = if (on) Color.White else Color.Black,
        onClick = onClick,
    )
}

/** The spike's debug line and T8's restart, in debug builds only. */
@Composable
private fun Debug(c: CallController) {
    if (!DebugLine.enabled) return
    Spacer(Modifier.height(24.dp))
    Text(c.debugLines ?: "", color = Color(0xFF8BC34A), fontSize = 12.sp, fontFamily = FontFamily.Monospace, modifier = Modifier.padding(horizontal = 16.dp))
    if (c.state.phase == Phase.ACTIVE) {
        Spacer(Modifier.height(8.dp))
        Button(onClick = { c.debugRestartService() }) { Text("Restart mic FGS in 5 s") }
    }
}
