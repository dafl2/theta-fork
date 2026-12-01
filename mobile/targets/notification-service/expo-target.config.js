/**
 * The Notification Service Extension that puts a face on a message push
 * (OSO-951): see NotificationService.swift. @bacons/apple-targets turns this
 * folder into an Xcode target at prebuild and hands its bundle id to EAS for
 * signing. It needs no entitlements of its own: the Communication
 * Notifications capability sits on the app (app.json `ios.entitlements`).
 *
 * @type {import('@bacons/apple-targets/app.plugin').Config}
 */
module.exports = {
  type: "notification-service",
  name: "NotificationService",
  bundleIdentifier: ".NotificationService",
  // The app's own floor (expo-modules-core's podspecs say 16.4). The
  // plugin's default, 18.0, would leave older phones without the extension —
  // they would still get the push, only without the face.
  deploymentTarget: "16.4",
  frameworks: ["Intents", "UserNotifications"],
};
