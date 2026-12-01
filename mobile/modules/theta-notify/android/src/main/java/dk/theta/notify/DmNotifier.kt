package dk.theta.notify

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import androidx.core.content.LocusIdCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** The channel a conversation notification goes to — also created by the app (src/push.ts). */
internal const val CHANNEL_ID = "messages"
private const val CHANNEL_NAME = "Beskeder"

/** Every conversation notification is tag "dm-<id>", id 0 — the id Expo uses for its own. */
internal const val NOTIFICATION_ID = 0
internal const val TAG_PREFIX = "dm-"

/** The whole wait for faces; FCM gives the service about 10 s, and Expo's fallback needs some. */
private const val AVATAR_TIMEOUT_MS = 3000L

/**
 * The push's `comm` block — the contract in backend OSO-950. Expo puts our
 * `data` in the FCM data as a JSON string under "body" (expo-notifications'
 * NotificationData.body). Anything off — no block, an unknown `v`, a missing
 * field, bad JSON — is null, and the push is Expo's.
 */
internal class Comm(
  val conversationId: String,
  val isGroup: Boolean,
  val title: String,
  val text: String,
  val sentAt: Long,
  val senderId: String,
  val senderName: String,
  val senderAvatar: String?,
  val conversationAvatar: String?,
) {
  val tag: String get() = TAG_PREFIX + conversationId

  /** The thread, through the app's route table (app/+native-intent.tsx). */
  val link: Uri get() = Uri.parse("theta://beskeder/$conversationId")

  companion object {
    private val DM_KINDS = setOf("message", "reaction", "added")

    fun from(data: Map<String, String>): Comm? {
      return try {
        val body = data["body"] ?: return null
        val comm = JSONObject(body).optJSONObject("comm") ?: return null
        if (comm.optInt("v") != 1) return null
        // Only a direct message is a conversation. "activity" (OSO-1027) and
        // any kind a later server invents are Expo's to draw (ActivityPictures).
        if (comm.optString("kind") !in DM_KINDS) return null
        val sender = comm.getJSONObject("sender")
        Comm(
          conversationId = comm.getLong("conversationId").toString(),
          isGroup = comm.getBoolean("isGroup"),
          title = comm.getString("title").takeIf { it.isNotBlank() } ?: return null,
          text = comm.getString("text"),
          sentAt = instant(comm.optString("sentAt")) ?: System.currentTimeMillis(),
          senderId = sender.getLong("id").toString(),
          senderName = sender.getString("name").takeIf { it.isNotBlank() } ?: return null,
          senderAvatar = webUrl(sender, "avatar"),
          conversationAvatar = webUrl(comm, "conversationAvatar"),
        )
      } catch (e: Exception) {
        null
      }
    }

    // optString would turn a JSON null into the text "null".
    private fun webUrl(o: JSONObject, key: String): String? {
      if (o.isNull(key)) return null
      val url = o.optString(key)
      return url.takeIf { it.startsWith("https://") || it.startsWith("http://") }
    }

    private fun instant(iso: String): Long? {
      if (iso.isEmpty() || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
      return try {
        java.time.Instant.parse(iso).toEpochMilli()
      } catch (e: Exception) {
        null
      }
    }
  }
}

/**
 * Draws a conversation notification the way Android wants a messenger's
 * ("About notifications and conversations"): MessagingStyle with the sender as
 * a Person with a face, appended to the conversation's notification already in
 * the shade, and a long-lived shortcut per conversation — which is what puts
 * it in the shade's conversation section with its picture.
 */
internal class DmNotifier(private val context: Context) {
  fun show(comm: Comm) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      return
    }
    ensureChannel(manager)

    val faces = Avatars.load(context, listOfNotNull(comm.senderAvatar, comm.conversationAvatar), AVATAR_TIMEOUT_MS)
    val senderFace = comm.senderAvatar?.let { faces[it] }
    val sender = Person.Builder()
      .setKey("user-${comm.senderId}")
      .setName(comm.senderName)
      .setIcon(senderFace?.let { IconCompat.createWithBitmap(circle(it)) })
      .build()
    val shortcut = pushShortcut(comm, sender, comm.conversationAvatar?.let { faces[it] } ?: senderFace)

    // Appended to what the shade already shows for this conversation, so a
    // burst of messages reads as a conversation, not as the last line.
    val style = activeStyle(comm.tag)
      ?: NotificationCompat.MessagingStyle(Person.Builder().setName("Mig").build())
    style.setGroupConversation(comm.isGroup)
    // No title on a 1:1: Android reads a title as "this is a group".
    style.setConversationTitle(if (comm.isGroup) comm.title else null)
    style.addMessage(comm.text, comm.sentAt, sender)

    val open = PendingIntent.getActivity(
      context,
      comm.tag.hashCode(),
      Intent(Intent.ACTION_VIEW, comm.link).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(smallIcon())
      .setContentTitle(comm.title)
      .setContentText(comm.text)
      .setStyle(style)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setWhen(comm.sentAt)
      .setShowWhen(true)
      .setContentIntent(open)
      .setAutoCancel(true)
      .addPerson(sender)
    color()?.let { builder.setColor(it) }
    if (shortcut) builder.setShortcutId(comm.tag).setLocusId(LocusIdCompat(comm.tag))
    manager.notify(comm.tag, NOTIFICATION_ID, builder.build())
  }

  private fun ensureChannel(manager: NotificationManagerCompat) {
    if (manager.getNotificationChannelCompat(CHANNEL_ID) != null) return
    manager.createNotificationChannel(
      NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_HIGH)
        .setName(CHANNEL_NAME)
        .build(),
    )
  }

  /** A face that fails only costs the shortcut (and the conversation section); the notification still shows. */
  private fun pushShortcut(comm: Comm, sender: Person, face: Bitmap?): Boolean {
    return try {
      val builder = ShortcutInfoCompat.Builder(context, comm.tag)
        .setLongLived(true)
        .setShortLabel(comm.title)
        .setIntent(Intent(Intent.ACTION_VIEW, comm.link).setPackage(context.packageName))
        .setLocusId(LocusIdCompat(comm.tag))
      if (!comm.isGroup) builder.setPerson(sender)
      if (face != null) builder.setIcon(IconCompat.createWithAdaptiveBitmap(adaptive(face)))
      ShortcutManagerCompat.pushDynamicShortcut(context, builder.build())
    } catch (e: Exception) {
      false
    }
  }

  private fun activeStyle(tag: String): NotificationCompat.MessagingStyle? {
    val system = context.getSystemService(NotificationManager::class.java) ?: return null
    val active = system.activeNotifications.firstOrNull { it.tag == tag && it.id == NOTIFICATION_ID } ?: return null
    return NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(active.notification)
  }

  // The icon and colour the expo-notifications config plugin set up from
  // app.json (`./assets/notification-icon.png`, #4f46e5), read as Expo reads them.
  private val metaData: Bundle? by lazy {
    try {
      @Suppress("DEPRECATION")
      context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
    } catch (e: Exception) {
      null
    }
  }

  private fun smallIcon(): Int =
    metaData?.getInt("expo.modules.notifications.default_notification_icon", 0)?.takeIf { it != 0 }
      ?: context.applicationInfo.icon

  private fun color(): Int? =
    metaData?.getInt("expo.modules.notifications.default_notification_color", 0)?.takeIf { it != 0 }
      ?.let { ContextCompat.getColor(context, it) }

  companion object {
    /** The conversation was opened (ThreadScreen, through ../index.ts). */
    fun dismiss(context: Context, conversationId: String) {
      NotificationManagerCompat.from(context).cancel(TAG_PREFIX + conversationId, NOTIFICATION_ID)
    }

    /**
     * Signed out: no face of this account's conversations is left in the share
     * sheet, the launcher or the shade for whoever uses the phone next.
     */
    fun clearAll(context: Context) {
      val ids = ShortcutManagerCompat
        .getShortcuts(context, ShortcutManagerCompat.FLAG_MATCH_DYNAMIC or ShortcutManagerCompat.FLAG_MATCH_CACHED)
        .map { it.id }
        .filter { it.startsWith(TAG_PREFIX) }
      if (ids.isNotEmpty()) {
        ShortcutManagerCompat.removeDynamicShortcuts(context, ids)
        ShortcutManagerCompat.removeLongLivedShortcuts(context, ids)
      }
      val system = context.getSystemService(NotificationManager::class.java) ?: return
      system.activeNotifications
        .filter { it.tag?.startsWith(TAG_PREFIX) == true }
        .forEach { system.cancel(it.tag, it.id) }
    }
  }
}

/** The face as a circle — how a Person is drawn in the shade. */
internal fun circle(src: Bitmap): Bitmap {
  val size = minOf(src.width, src.height)
  val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
  val shader = BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
  shader.setLocalMatrix(Matrix().apply { setTranslate(-(src.width - size) / 2f, -(src.height - size) / 2f) })
  val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.shader = shader }
  Canvas(out).drawCircle(size / 2f, size / 2f, size / 2f, paint)
  return out
}

/**
 * The face inside an adaptive icon's safe zone: the launcher masks the inner
 * 72 of 108 dp, so the picture fills the middle two thirds of the canvas.
 */
private fun adaptive(src: Bitmap): Bitmap {
  val side = minOf(src.width, src.height)
  val canvasSide = side * 3 / 2
  val out = Bitmap.createBitmap(canvasSide, canvasSide, Bitmap.Config.ARGB_8888)
  val left = (canvasSide - src.width) / 2f
  val top = (canvasSide - src.height) / 2f
  Canvas(out).drawBitmap(src, left, top, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
  return out
}

/**
 * Avatar bitmaps — and covers (ActivityPictures) — by URL: from the app's
 * cache directory, else fetched, all within one deadline. An avatar URL
 * changes when the photo does (the PNGs are immutable), so a cached file is
 * never stale. Only what the server marks immutable is kept (see `fetch`).
 */
internal object Avatars {
  private const val MAX_BYTES = 2 * 1024 * 1024
  private val pool = Executors.newCachedThreadPool { r -> Thread(r, "theta-avatar").apply { isDaemon = true } }

  /** `maxWidth`: decoded at the smallest power-of-two sample still at least that wide (a 2048 px cover is never allocated whole). */
  fun load(context: Context, urls: List<String>, timeoutMs: Long, maxWidth: Int = Int.MAX_VALUE): Map<String, Bitmap> {
    val pending = urls.distinct().associateWith { url -> pool.submit(Callable { fetch(context, url, timeoutMs.toInt(), maxWidth) }) }
    val deadline = SystemClock.elapsedRealtime() + timeoutMs
    val found = HashMap<String, Bitmap>()
    for ((url, future) in pending) {
      try {
        val left = (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
        future.get(left, TimeUnit.MILLISECONDS)?.let { found[url] = it }
      } catch (e: Exception) {
        future.cancel(true)
      }
    }
    return found
  }

  private fun fetch(context: Context, url: String, timeoutMs: Int, maxWidth: Int): Bitmap? {
    val file = File(File(context.cacheDir, "dm-avatars"), sha1(url))
    if (file.isFile) decode(file.readBytes(), maxWidth)?.let { return it }
    val connection = URL(url).openConnection() as? HttpURLConnection ?: return null
    try {
      connection.connectTimeout = timeoutMs
      connection.readTimeout = timeoutMs
      if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
      if (connection.contentType?.startsWith("image/") != true) return null
      val bytes = connection.inputStream.use { readCapped(it) } ?: return null
      val bitmap = decode(bytes, maxWidth) ?: return null
      // Only what the server calls immutable is kept: a group picture drawn
      // with a stand-in face is `no-store`, and its URL can come back.
      if (connection.getHeaderField("Cache-Control")?.contains("immutable") != true) return bitmap
      file.parentFile?.mkdirs()
      val partial = File(file.path + ".part")
      partial.writeBytes(bytes)
      partial.renameTo(file)
      return bitmap
    } finally {
      connection.disconnect()
    }
  }

  private fun decode(bytes: ByteArray, maxWidth: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= maxWidth) sample *= 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
  }

  private fun readCapped(input: InputStream): ByteArray? {
    val out = ByteArrayOutputStream()
    val chunk = ByteArray(16 * 1024)
    var total = 0
    while (true) {
      val n = input.read(chunk)
      if (n < 0) break
      total += n
      if (total > MAX_BYTES) return null
      out.write(chunk, 0, n)
    }
    return out.toByteArray()
  }

  private fun sha1(text: String): String =
    MessageDigest.getInstance("SHA-1").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
}
