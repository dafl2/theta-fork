package dk.theta.calls

import com.twilio.audioswitch.AudioDevice
import dk.theta.calls.core.Media
import io.livekit.android.room.Room

/**
 * The call's audio route through LiveKit's own `AudioSwitchHandler` (A9): it owns focus, the
 * communication mode and routing, and starts when the room goes CONNECTING (after CallService, A2).
 * This task sets only the default; the picker and the camera rule come with the controls.
 */
object CallAudio {
    /**
     * A9's default: Bluetooth, then a wired headset, then the speaker for video and the earpiece for a voice
     * call. Set as the handler's preference before connect, so it applies from the first sound, and a headset
     * plugged in mid-call still wins (a `selectDevice` would stick to the earpiece).
     */
    fun applyDefault(room: Room, media: Media) {
        val h = room.audioSwitchHandler ?: return
        h.preferredDeviceList = if (media == Media.VIDEO) {
            listOf(AudioDevice.BluetoothHeadset::class.java, AudioDevice.WiredHeadset::class.java, AudioDevice.Speakerphone::class.java, AudioDevice.Earpiece::class.java)
        } else {
            listOf(AudioDevice.BluetoothHeadset::class.java, AudioDevice.WiredHeadset::class.java, AudioDevice.Earpiece::class.java, AudioDevice.Speakerphone::class.java)
        }
    }
}
