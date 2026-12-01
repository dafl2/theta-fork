package dk.theta.notify

import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.util.Log
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate
import expo.modules.notifications.service.interfaces.PresentationDelegate
import org.json.JSONObject

/** Faces and covers share the DM's budget: FCM gives the receiver about 10 s. */
private const val PICTURE_TIMEOUT_MS = 3000L

/** A BigPictureStyle bitmap travels through Binder; the shade shows no more than this anyway. */
private const val COVER_MAX_WIDTH = 1024

/**
 * expo-notifications' receiver with one change: the notification it draws
 * gets the person's face and the group's or event's cover (OSO-1028).
 *
 * Expo looks up the receiver for its own broadcasts by priority
 * (NotificationsService.findDesignatedBroadcastReceiver), and its own entry
 * has -1, so this one (0, this module's manifest) is the one that runs.
 * Everything else is Expo's, untouched: the foreground handler in src/push.ts
 * decides before anything is drawn, the tag is the notification's id, the tap
 * is Expo's response (→ data.url through the shell's route table), and badge,
 * sound and channel are what Expo's builder set.
 */
class ThetaNotificationsService : NotificationsService() {
  override fun getPresentationDelegate(context: Context): PresentationDelegate = ActivityPictures(context)
}

/**
 * Draws on top of Expo's own notification, never instead of it: no `comm`
 * of kind "activity" and no `media`, a picture that does not arrive within
 * 3 s, or anything that throws — and the notification is exactly Expo's.
 */
internal class ActivityPictures(context: Context) : ExpoPresentationDelegate(context) {
  override suspend fun createNotification(
    notification: Notification,
    notificationBehavior: NotificationBehaviorRecord?,
  ): android.app.Notification {
    val built = super.createNotification(notification, notificationBehavior)
    return try {
      decorate(built, notification.notificationRequest.content.body) ?: built
    } catch (e: Throwable) {
      // Throwable: an OutOfMemoryError here would otherwise escape into Expo's
      // handler-less coroutine and take the process down with the notification.
      Log.w(TAG, "Could not add the face or the cover; Expo's notification as it was", e)
      built
    }
  }

  private fun decorate(built: android.app.Notification, body: JSONObject?): android.app.Notification? {
    if (body == null) return null
    val face = body.optJSONObject("comm")
      ?.takeIf { it.optInt("v") == 1 && it.optString("kind") == "activity" }
      ?.optJSONObject("sender")?.let { webUrl(it, "avatar") }
    val cover = body.optJSONObject("media")
      ?.takeIf { it.optInt("v") == 1 }
      ?.optJSONObject("image")?.let { webUrl(it, "url") }
    if (face == null && cover == null) return null

    val pictures = Avatars.load(context, listOfNotNull(face, cover), PICTURE_TIMEOUT_MS, COVER_MAX_WIDTH)
    val faceBitmap = face?.let { pictures[it] }?.let(::circle)
    val coverBitmap = cover?.let { pictures[it] }?.let(::fitWidth)
    if (faceBitmap == null && coverBitmap == null) return null

    // Collapsed: the face, else the cover's middle square. Expanded: the whole cover.
    val builder = android.app.Notification.Builder.recoverBuilder(context, built)
    builder.setLargeIcon(faceBitmap ?: square(coverBitmap!!))
    if (coverBitmap != null) {
      val style = android.app.Notification.BigPictureStyle().bigPicture(coverBitmap)
      // With a picture, Android 13+ has room for one line under the title: make it the push's own text.
      built.extras.getCharSequence(android.app.Notification.EXTRA_TEXT)?.let { style.setSummaryText(it) }
      // A cover-only notification would otherwise show the cover twice when expanded.
      if (faceBitmap == null) style.bigLargeIcon(null as Icon?)
      builder.setStyle(style)
    }
    return builder.build()
  }

  private companion object {
    const val TAG = "ThetaActivityPictures"

    // optString would turn a JSON null into the text "null".
    fun webUrl(o: JSONObject, key: String): String? {
      if (o.isNull(key)) return null
      val url = o.optString(key)
      return url.takeIf { it.startsWith("https://") || it.startsWith("http://") }
    }

    fun fitWidth(src: Bitmap): Bitmap {
      if (src.width <= COVER_MAX_WIDTH) return src
      val height = src.height * COVER_MAX_WIDTH / src.width
      return Bitmap.createScaledBitmap(src, COVER_MAX_WIDTH, height.coerceAtLeast(1), true)
    }

    fun square(src: Bitmap): Bitmap {
      val side = minOf(src.width, src.height)
      return Bitmap.createBitmap(src, (src.width - side) / 2, (src.height - side) / 2, side, side)
    }
  }
}
