package dk.theta.calls

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import dk.theta.calls.core.CallConstants
import dk.theta.calls.core.CallStrings
import dk.theta.calls.core.RingPayload
import dk.theta.calls.ui.CallActivity

/** The call channels (A1, A12) and the ring notification. Ids are fixed, the tag is `call-<callId>`. */
object CallNotifications {
    const val RING_ID = 4201
    const val ONGOING_ID = 4202
    const val NOTICE_ID = 4203
    /** A1: the ring is this channel's own sound, looped by FLAG_INSISTENT. Its sound cannot change after creation: a new sound is a new id. */
    const val CHANNEL_CALLS = "calls"
    const val CHANNEL_STATUS = "call_status"
    private const val TAG = "ThetaCalls"

    fun tag(callId: Long) = "call-$callId"

    /**
     * Every PendingIntent is this call's own: its id in the Intent's data and in the request code. A ring
     * still showing from a killed process never declines, answers or opens a newer call.
     */
    private fun callUri(callId: Long): Uri = Uri.parse("theta-call:$callId")

    private fun requestCode(action: String, callId: Long) = 31 * callId.hashCode() + action.hashCode()

    /** The `calls` channel is not switched off (none yet counts as on: the ring makes it). */
    fun callsChannelEnabled(ctx: Context): Boolean {
        if (Build.VERSION.SDK_INT < 26) return true
        val ch = NotificationManagerCompat.from(ctx).getNotificationChannel(CHANNEL_CALLS) ?: return true
        return ch.importance != NotificationManager.IMPORTANCE_NONE
    }

    /** A12: both channels, (re)made on every non-null `setSession` and before every ring, so their names follow the locale. */
    fun ensureChannels(ctx: Context, strings: CallStrings) {
        if (Build.VERSION.SDK_INT < 26) return
        val calls = NotificationChannel(CHANNEL_CALLS, strings("channelCalls"), NotificationManager.IMPORTANCE_HIGH).apply {
            setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            enableVibration(true)
            vibrationPattern = CallConstants.RING_VIBRATION
            setShowBadge(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        val status = NotificationChannel(CHANNEL_STATUS, strings("channelCallStatus"), NotificationManager.IMPORTANCE_LOW).apply {
            setShowBadge(false)
        }
        NotificationManagerCompat.from(ctx).createNotificationChannels(listOf(calls, status))
    }

    /** The app's own notification icon (expo-notifications' `notification_icon`), else the module's. */
    @SuppressLint("DiscouragedApi")
    fun smallIcon(ctx: Context): Int =
        ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName).takeIf { it != 0 }
            ?: R.drawable.ic_call_notification

    fun activityIntent(ctx: Context, action: String, callId: Long, video: Boolean = false): Intent =
        Intent(ctx, CallActivity::class.java)
            .setAction(action)
            .setData(callUri(callId))
            .putExtra(CallActivity.EXTRA_CALL_ID, callId)
            .putExtra(CallActivity.EXTRA_VIDEO, video)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    private fun activityPI(ctx: Context, action: String, callId: Long, video: Boolean = false): PendingIntent =
        PendingIntent.getActivity(
            ctx, requestCode(action, callId), activityIntent(ctx, action, callId, video),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    /** A8: decline and hang-up are broadcasts, so they work without an unlock. */
    fun actionPI(ctx: Context, action: String, callId: Long): PendingIntent =
        PendingIntent.getBroadcast(
            ctx, requestCode(action, callId),
            Intent(ctx, CallActionReceiver::class.java).setAction(action).setData(callUri(callId))
                .putExtra(CallActivity.EXTRA_CALL_ID, callId),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    private fun ringText(p: RingPayload, strings: CallStrings) = strings(
        when {
            p.isGroup -> "notifIncomingGroup"
            p.isVideo -> "notifIncomingVideo"
            else -> "notifIncomingVoice"
        },
    )

    /**
     * The ring: `CATEGORY_CALL`, full-screen intent to the call screen, `CallStyle` with Afvis and Besvar,
     * gone by itself at `expires_at` (A7) and looping the channel's ringtone until then (A1). [silent] is
     * A21's re-post after the power button: the same notification, quiet, not insistent.
     */
    fun ring(ctx: Context, p: RingPayload, avatar: Bitmap?, timeoutMs: Long, strings: CallStrings, silent: Boolean = false): Notification {
        val person = Person.Builder().setName(p.displayName).apply {
            if (avatar != null) setIcon(IconCompat.createWithBitmap(avatar))
        }.build()
        val n = base(ctx, p, timeoutMs, strings, silent)
            .setStyle(
                NotificationCompat.CallStyle.forIncomingCall(person, actionPI(ctx, CallActionReceiver.ACTION_DECLINE, p.callId), answerPI(ctx, p))
                    .setIsVideo(p.isVideo),
            )
            .build()
        if (!silent) n.flags = n.flags or Notification.FLAG_INSISTENT
        return n
    }

    /** Where `CallStyle` is refused: the same ring with plain Afvis and Besvar actions. */
    private fun plainRing(ctx: Context, p: RingPayload, avatar: Bitmap?, timeoutMs: Long, strings: CallStrings, silent: Boolean): Notification {
        val n = base(ctx, p, timeoutMs, strings, silent)
            .setLargeIcon(avatar)
            .addAction(0, strings("decline"), actionPI(ctx, CallActionReceiver.ACTION_DECLINE, p.callId))
            .addAction(0, strings("answer"), answerPI(ctx, p))
            .build()
        if (!silent) n.flags = n.flags or Notification.FLAG_INSISTENT
        return n
    }

    private fun answerPI(ctx: Context, p: RingPayload) = activityPI(ctx, CallActivity.ACTION_ANSWER, p.callId, p.isVideo)

    private fun base(ctx: Context, p: RingPayload, timeoutMs: Long, strings: CallStrings, silent: Boolean): NotificationCompat.Builder {
        val show = activityPI(ctx, CallActivity.ACTION_SHOW_INCOMING, p.callId)
        return NotificationCompat.Builder(ctx, CHANNEL_CALLS)
            .setSmallIcon(smallIcon(ctx))
            .setContentTitle(p.displayName)
            .setContentText(ringText(p, strings))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setFullScreenIntent(show, true)
            .setContentIntent(show)
            .setOngoing(true)
            .setAutoCancel(false)
            .setShowWhen(false)
            .setTimeoutAfter(timeoutMs)
            .apply {
                // A21: an update must not alert (nor launch the full-screen intent) again.
                if (silent) setSilent(true).setOnlyAlertOnce(true)
            }
    }

    /** Posts the ring; when `CallStyle` is refused (IllegalArgumentException), a plain one with the two actions. */
    @SuppressLint("MissingPermission")
    fun postRing(ctx: Context, p: RingPayload, avatar: Bitmap?, timeoutMs: Long, strings: CallStrings, silent: Boolean = false): Boolean {
        val nm = NotificationManagerCompat.from(ctx)
        val tag = tag(p.callId)
        return try {
            try {
                nm.notify(tag, RING_ID, ring(ctx, p, avatar, timeoutMs, strings, silent))
            } catch (e: IllegalArgumentException) {
                Log.w(TAG, "CallStyle refused; a plain ring instead", e)
                nm.notify(tag, RING_ID, plainRing(ctx, p, avatar, timeoutMs, strings, silent))
            }
            true
        } catch (e: Exception) {
            // POST_NOTIFICATIONS revoked between the check and the post.
            Log.w(TAG, "could not post the ring", e)
            false
        }
    }

    /** Only the ring: never the ongoing call's notification (a `call_cancel` also reaches the phone that answered). */
    fun cancelRing(ctx: Context, callId: Long) {
        NotificationManagerCompat.from(ctx).cancel(tag(callId), RING_ID)
    }
}
