import CryptoKit
import Intents
import UIKit
import UserNotifications

/**
 * A push with a face (OSO-951). iOS wakes this extension for every push sent
 * with `mutableContent` — the server sets it on one that carries a `comm`
 * block (a direct message, OSO-950; anything a person did, OSO-1027) or a
 * `media` cover (OSO-1028) — and it turns the push into a communication
 * notification: the sender's photo, their name, and for a group the
 * conversation's name and picture. A cover becomes its attachment.
 *
 * A PUSH MUST NEVER BE LOST BECAUSE A PICTURE FAILED. No `comm`, an unknown
 * `v`, a missing field, a picture that does not arrive within 3 s, an intent
 * iOS refuses, or the system's own deadline: each delivers the push as it
 * came, less what failed — what every phone showed before this extension.
 */
final class NotificationService: UNNotificationServiceExtension {
  private let lock = NSLock()
  private var deliver: ((UNNotificationContent) -> Void)?
  /// What the deadline delivers: the push as it came, then with its cover once that arrived.
  private var best: UNNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    lock.lock()
    deliver = contentHandler
    best = request.content
    lock.unlock()

    let comm = Comm(userInfo: request.content.userInfo)
    let cover = Comm.coverURL(userInfo: request.content.userInfo)
    if comm == nil && cover == nil { return finish(request.content) }
    let urls = Array(Set([comm?.senderAvatar, comm?.conversationAvatar, cover].compactMap { $0 }))
    Avatars.load(urls, timeout: 3) { images in
      // The cover first, on the content the face is then drawn from: a cover
      // that did not arrive leaves the push exactly as it was.
      let covered = cover.flatMap { images[$0] }.flatMap { Self.withCover(request.content, $0) } ?? request.content
      self.lock.lock()
      self.best = covered
      self.lock.unlock()
      guard let comm = comm else { return self.finish(covered) }
      self.communicationContent(covered, comm, images) { content in
        self.finish(content ?? covered)
      }
    }
  }

  /**
   * The group's or the event's cover (backend OSO-1028, `media.image`) as the
   * attachment: on the right of the banner, the whole picture on a long-press.
   * iOS attaches JPEG, PNG and GIF; anything else (the server keeps the
   * uploaded format: WebP, AVIF, HEIC) is re-encoded as a JPEG, or left off.
   */
  private static func withCover(_ content: UNNotificationContent, _ data: Data) -> UNNotificationContent? {
    var bytes = data
    let ext: String
    if data.starts(with: [0xFF, 0xD8, 0xFF]) { ext = "jpg" }
    else if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { ext = "png" }
    else if data.starts(with: [0x47, 0x49, 0x46]) { ext = "gif" }
    else if let jpeg = UIImage(data: data)?.jpegData(compressionQuality: 0.85) { bytes = jpeg; ext = "jpg" }
    else { return nil }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(ext)")
    guard
      (try? bytes.write(to: file)) != nil,
      let attachment = try? UNNotificationAttachment(identifier: "cover", url: file, options: nil),
      let mutable = content.mutableCopy() as? UNMutableNotificationContent
    else { return nil }
    mutable.attachments = [attachment]
    return mutable
  }

  override func serviceExtensionTimeWillExpire() {
    lock.lock()
    let fallback = best
    lock.unlock()
    if let fallback = fallback { finish(fallback) }
  }

  /// Hands iOS its content exactly once — the face, or at the deadline the best so far, whichever comes first.
  private func finish(_ content: UNNotificationContent) {
    lock.lock()
    let handler = deliver
    deliver = nil
    lock.unlock()
    handler?(content)
  }

  /**
   * Apple's recipe ("Implementing communication notifications"): an incoming
   * INSendMessageIntent, donated, then the content updated from it. A 1:1 has
   * no recipients and no group name — that is what makes iOS draw it as one
   * person. A group needs a name and more than one recipient; its picture is
   * the server's composite (`conversationAvatar`), set on the group name.
   */
  private func communicationContent(
    _ content: UNNotificationContent,
    _ comm: Comm,
    _ images: [String: Data],
    done: @escaping (UNNotificationContent?) -> Void
  ) {
    // A group's body came prefixed for the plain banner ("Jonas: …"); with the
    // sender drawn from the intent that would name them twice.
    let line = comm.text ?? content.body
    let handle = "user-\(comm.senderId)"
    let senderImage = comm.senderAvatar.flatMap { images[$0] }.map { INImage(imageData: $0) }
    let sender = INPerson(
      personHandle: INPersonHandle(value: handle, type: .unknown),
      nameComponents: nil,
      displayName: comm.senderName,
      image: senderImage,
      contactIdentifier: nil,
      customIdentifier: handle
    )
    var recipients: [INPerson]?
    if comm.isGroup {
      let me = INPerson(
        personHandle: INPersonHandle(value: "me", type: .unknown),
        nameComponents: nil,
        displayName: nil,
        image: nil,
        contactIdentifier: nil,
        customIdentifier: nil,
        isMe: true
      )
      recipients = [me, sender]
    }
    let intent = INSendMessageIntent(
      recipients: recipients,
      outgoingMessageType: .outgoingMessageText,
      content: line,
      speakableGroupName: comm.isGroup ? INSpeakableString(spokenPhrase: comm.title) : nil,
      conversationIdentifier: comm.thread,
      serviceName: nil,
      sender: sender,
      attachments: nil
    )
    if comm.isGroup, let url = comm.conversationAvatar, let data = images[url] {
      intent.setImage(INImage(imageData: data), forParameterNamed: \.speakableGroupName)
    }

    // One stack per conversation, whatever the server's `threadId` said —
    // and the key the app's dismiss-on-open looks for (modules/theta-notify).
    guard let base = content.mutableCopy() as? UNMutableNotificationContent else { return done(nil) }
    base.threadIdentifier = comm.thread
    base.body = line
    /**
     * WHO WROTE IT, FOR THE WATCH (OSO-1132). The iPhone draws a group from
     * the intent: the group's name, then the sender. A paired Apple Watch
     * draws the content's own title and body, and the title was the group's
     * name, so the sender was gone ("Haveudvalget / Ses i morgen"). Apple:
     * the watch shows `title` in its short look ("Generating a remote
     * notification", the alert keys). So the title is the sender and the
     * subtitle the group, set BEFORE `updating(from:)`, whose result is to be
     * passed on unmutated. Element X's extension does the same; the phone
     * draws its two lines from the intent either way, so nothing is doubled.
     */
    if comm.isGroup {
      base.title = comm.senderName
      base.subtitle = comm.title
    }

    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    interaction.donate { _ in
      done(try? base.updating(from: intent))
    }
  }
}

/**
 * The push's `comm` block — the contract in backend OSO-950. Expo puts our
 * `data` under `body` in userInfo (expo-notifications' NotificationRecords.swift,
 * `serializedNotificationData`); as a dictionary, or a JSON string to be safe.
 * Anything off → nil → the plain push.
 */
private struct Comm {
  let conversationId: String
  let isGroup: Bool
  let title: String
  let senderId: String
  let senderName: String
  let senderAvatar: String?
  let conversationAvatar: String?
  /// The line without the server's "Jonas: " group prefix — iOS names the sender itself.
  let text: String?

  var thread: String { "dm-\(conversationId)" }

  /// Our `data`, which Expo puts under `body`.
  private static func data(_ userInfo: [AnyHashable: Any]) -> [String: Any]? {
    var body: Any? = userInfo["body"]
    if let text = body as? String, let json = text.data(using: .utf8) {
      body = try? JSONSerialization.jsonObject(with: json, options: [])
    }
    return body as? [String: Any]
  }

  /// `media.image.url` (backend OSO-1028): the group's or the event's cover, with or without a `comm`.
  static func coverURL(userInfo: [AnyHashable: Any]) -> String? {
    guard
      let media = data(userInfo)?["media"] as? [String: Any],
      (media["v"] as? NSNumber)?.intValue == 1,
      let image = media["image"] as? [String: Any]
    else { return nil }
    return webURL(image["url"])
  }

  init?(userInfo: [AnyHashable: Any]) {
    guard
      let data = Comm.data(userInfo),
      let comm = data["comm"] as? [String: Any],
      (comm["v"] as? NSNumber)?.intValue == 1,
      let conversationId = Comm.id(comm["conversationId"]),
      let isGroup = comm["isGroup"] as? Bool,
      let title = comm["title"] as? String, !title.isEmpty,
      let sender = comm["sender"] as? [String: Any],
      let senderId = Comm.id(sender["id"]),
      let senderName = sender["name"] as? String, !senderName.isEmpty
    else { return nil }
    self.conversationId = conversationId
    self.isGroup = isGroup
    self.title = title
    self.senderId = senderId
    self.senderName = senderName
    self.senderAvatar = Comm.webURL(sender["avatar"])
    self.conversationAvatar = Comm.webURL(comm["conversationAvatar"])
    self.text = (comm["text"] as? String).flatMap { $0.isEmpty ? nil : $0 }
  }

  private static func id(_ value: Any?) -> String? {
    if let number = value as? NSNumber { return String(number.int64Value) }
    if let text = value as? String, Int64(text) != nil { return text }
    return nil
  }

  private static func webURL(_ value: Any?) -> String? {
    guard let text = value as? String, let url = URL(string: text), let scheme = url.scheme?.lowercased() else { return nil }
    return scheme == "https" || scheme == "http" ? text : nil
  }
}

/**
 * Avatar bytes by URL: from the extension's caches directory, else fetched
 * with a hard `timeout` for the whole request. An avatar URL changes when the
 * photo does (and the PNGs are immutable), so a cached file is never stale.
 */
private enum Avatars {
  static func load(_ urls: [String], timeout: TimeInterval, done: @escaping ([String: Data]) -> Void) {
    let lock = NSLock()
    var found: [String: Data] = [:]
    let group = DispatchGroup()
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = timeout
    config.timeoutIntervalForResource = timeout
    let session = URLSession(configuration: config)

    for string in urls {
      guard let url = URL(string: string) else { continue }
      let file = cacheFile(for: string)
      if let file = file, let cached = try? Data(contentsOf: file) {
        lock.lock()
        found[string] = cached
        lock.unlock()
        continue
      }
      group.enter()
      session.dataTask(with: url) { data, response, _ in
        defer { group.leave() }
        guard
          let data = data, !data.isEmpty,
          let http = response as? HTTPURLResponse, http.statusCode == 200,
          http.mimeType?.hasPrefix("image/") == true
        else { return }
        // Only what the server calls immutable is kept: a group picture drawn
        // with a stand-in face is `no-store`, and its URL can come back.
        let immutable = http.value(forHTTPHeaderField: "Cache-Control")?.contains("immutable") == true
        if immutable, let file = file {
          try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
          try? data.write(to: file, options: .atomic)
        }
        lock.lock()
        found[string] = data
        lock.unlock()
      }.resume()
    }

    group.notify(queue: .global()) {
      session.finishTasksAndInvalidate()
      lock.lock()
      let result = found
      lock.unlock()
      done(result)
    }
  }

  private static func cacheFile(for url: String) -> URL? {
    guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
    let name = SHA256.hash(data: Data(url.utf8)).map { String(format: "%02x", $0) }.joined()
    return caches.appendingPathComponent("dm-avatars", isDirectory: true).appendingPathComponent(name)
  }
}
