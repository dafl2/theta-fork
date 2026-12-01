package dk.theta.notify

import android.app.NotificationManager
import android.content.Context
import android.net.Uri
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate
import org.json.JSONArray
import org.json.JSONObject

/**
 * A READ MADE ELSEWHERE LEAVES THE SHADE (OSO-1443). Android's app icon
 * counts the notifications in the shade, so where iOS gets a badge-only push
 * this build gets a data-only one (backend `badge-sync.ts`, `traySync` in
 * the data): the read notifications among the latest pushed, by the
 * `notification_id` every push carries, and the conversations still unread.
 * A conversation's notifications go once it is not among them; `null`
 * there means "too many to list", and they all stay.
 *
 * ONLY WHAT WAS DRAWN BEFORE `asOf` (server epoch ms, when the state was
 * read) goes by its conversation. The sync travels at normal priority, so
 * Doze can hold it past a DM push that came later: read at 10:00, a reply
 * drawn at 10:05, the sync delivered at 10:20 must not take the reply away.
 * SKEW_MS allows for a phone clock behind the server's; erring that way only
 * leaves a notification up. A read id stays read, so that arm needs no clock.
 *
 * Taken by ThetaMessagingService before Expo sees it, in every app state:
 * nothing is drawn and no JS runs. The server only sends it to a build that
 * registered `tray-sync` (ThetaNotifyModule): an older one would hand it to
 * Expo to draw.
 */
internal class TraySync(
  private val asOf: Long,
  private val readNotificationIds: Set<Long>,
  private val unreadConversationIds: Set<String>?,
) {
  fun apply(context: Context) {
    // The conversations drawn here, with a face (DmNotifier): tag "dm-<id>".
    // postTime is the latest post, so a reply added to it counts as new.
    val system = context.getSystemService(NotificationManager::class.java)
    if (unreadConversationIds != null && system != null) {
      system.activeNotifications
        .filter { it.id == NOTIFICATION_ID && it.tag?.startsWith(TAG_PREFIX) == true }
        .filter { readBefore(it.tag.removePrefix(TAG_PREFIX), it.postTime) }
        .forEach { system.cancel(it.tag, it.id) }
    }
    // Everything Expo drew: its request still carries our data. A presented
    // one's originDate is its postTime (ExpoPresentationDelegate.getNotification).
    val expo = ExpoPresentationDelegate(context)
    val read = expo.getAllPresentedNotifications()
      .filter { isRead(it.notificationRequest.content.body, it.originDate.time) }
      .map { it.notificationRequest.identifier }
    if (read.isNotEmpty()) expo.dismissNotifications(read)
  }

  private fun isRead(data: JSONObject?, postedAt: Long): Boolean {
    if (data == null) return false
    val path = data.optString("url").takeIf { it.isNotEmpty() }?.let { Uri.parse(it).path }
    val conversation = path?.let { CONVERSATION.matchEntire(it)?.groupValues?.get(1) }
    if (conversation != null) return readBefore(conversation, postedAt)
    val id = data.optLong("notification_id", 0L)
    return id != 0L && id in readNotificationIds
  }

  private fun readBefore(conversation: String, postedAt: Long): Boolean =
    unreadConversationIds?.contains(conversation) == false && postedAt < asOf - SKEW_MS

  companion object {
    private val CONVERSATION = Regex("^/beskeder/(\\d+)$")
    private const val SKEW_MS = 30_000L

    /**
     * The push's `traySync` block, or null for every other push. Expo puts our
     * data under "body" (see Comm). A block it cannot read, or a later `v`,
     * clears nothing, but is still a sync: handed to Expo it would be drawn.
     */
    fun from(data: Map<String, String>): TraySync? {
      val sync = try {
        JSONObject(data["body"] ?: return null).optJSONObject("traySync") ?: return null
      } catch (e: Exception) {
        return null
      }
      return try {
        if (sync.optInt("v") != 1) return NOTHING
        val read = sync.getJSONArray("readNotificationIds").longs().toSet()
        val unread = sync.optJSONArray("unreadConversationIds")?.longs()?.map(Long::toString)?.toSet()
        // No asOf (0): every conversation's notification counts as newer, and stays.
        TraySync(sync.optLong("asOf", 0L), read, unread)
      } catch (e: Exception) {
        NOTHING
      }
    }

    private val NOTHING = TraySync(0L, emptySet(), null)

    private fun JSONArray.longs(): List<Long> = (0 until length()).map { getLong(it) }
  }
}
