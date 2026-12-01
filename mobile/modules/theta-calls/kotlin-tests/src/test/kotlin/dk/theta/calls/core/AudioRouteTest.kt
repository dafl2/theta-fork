package dk.theta.calls.core

import dk.theta.calls.core.AudioRoute.Output.BLUETOOTH
import dk.theta.calls.core.AudioRoute.Output.EARPIECE
import dk.theta.calls.core.AudioRoute.Output.SPEAKER
import dk.theta.calls.core.AudioRoute.Output.WIRED
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** A9: the audio button, picker or cycle, the defaults and the camera rule (appendix §6). */
class AudioRouteTest {
    @Test
    fun cameraOffShowsButton() {
        assertTrue(AudioRoute.buttonVisible(cameraOn = false, outputs = setOf(EARPIECE, SPEAKER)))
        assertFalse(AudioRoute.buttonVisible(cameraOn = true, outputs = setOf(EARPIECE, SPEAKER)), "camera on, no headset")
    }

    @Test
    fun bluetoothShowsButtonWithCamera() {
        assertTrue(AudioRoute.buttonVisible(cameraOn = true, outputs = setOf(EARPIECE, SPEAKER, BLUETOOTH)))
        assertTrue(AudioRoute.buttonVisible(cameraOn = true, outputs = setOf(SPEAKER, WIRED)))
    }

    @Test
    fun threeOutputsUsePicker() {
        assertTrue(AudioRoute.usesPicker(setOf(EARPIECE, SPEAKER, BLUETOOTH)))
        assertFalse(AudioRoute.usesPicker(setOf(EARPIECE, SPEAKER)))
    }

    @Test
    fun noEarpieceUsesPicker() {
        // A tablet: no earpiece, so the sheet even with two outputs.
        assertTrue(AudioRoute.usesPicker(setOf(SPEAKER, WIRED)))
        assertTrue(AudioRoute.usesPicker(setOf(SPEAKER)))
    }

    @Test
    fun twoOutputsCycle() {
        val two = setOf(EARPIECE, SPEAKER)
        assertEquals(SPEAKER, AudioRoute.next(EARPIECE, two))
        assertEquals(EARPIECE, AudioRoute.next(SPEAKER, two))
        // The order is EARPIECE, SPEAKER, WIRED, BLUETOOTH over the ones present.
        assertEquals(BLUETOOTH, AudioRoute.next(SPEAKER, setOf(EARPIECE, SPEAKER, BLUETOOTH)))
        assertEquals(EARPIECE, AudioRoute.next(BLUETOOTH, setOf(EARPIECE, SPEAKER, BLUETOOTH)))
        // A current output that went away starts the cycle again.
        assertEquals(EARPIECE, AudioRoute.next(WIRED, two))
    }

    @Test
    fun videoDefaultsToSpeaker() {
        assertEquals(SPEAKER, AudioRoute.default(video = true, outputs = setOf(EARPIECE, SPEAKER)))
        assertEquals(EARPIECE, AudioRoute.default(video = false, outputs = setOf(EARPIECE, SPEAKER)))
        assertEquals(SPEAKER, AudioRoute.default(video = false, outputs = setOf(SPEAKER)), "no earpiece")
    }

    @Test
    fun bluetoothWinsDefault() {
        assertEquals(BLUETOOTH, AudioRoute.default(video = true, outputs = setOf(EARPIECE, SPEAKER, WIRED, BLUETOOTH)))
        assertEquals(WIRED, AudioRoute.default(video = false, outputs = setOf(EARPIECE, SPEAKER, WIRED)))
    }

    @Test
    fun cameraOnLeavesEarpiece() {
        assertEquals(SPEAKER, AudioRoute.onCameraOn(EARPIECE))
        assertNull(AudioRoute.onCameraOn(BLUETOOTH))
        assertNull(AudioRoute.onCameraOn(WIRED))
        assertNull(AudioRoute.onCameraOn(SPEAKER))
    }

    @Test
    fun cameraOffDoesNotSwitchBack() {
        // There is no onCameraOff: on the speaker after the camera, the speaker stays (Signal §6.2).
        val afterOn = AudioRoute.onCameraOn(EARPIECE) ?: EARPIECE
        assertEquals(SPEAKER, afterOn)
        assertNull(AudioRoute.onCameraOn(afterOn), "a second camera-on changes nothing")
    }
}
