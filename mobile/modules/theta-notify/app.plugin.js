const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const EXPO_SERVICE = "expo.modules.notifications.service.ExpoFirebaseMessagingService";

/**
 * Pushes on Android go to dk.theta.notify.ThetaMessagingService (this
 * module's manifest), which hands everything but a message notification back
 * to Expo's code. Expo's own service entry is removed from the APP's manifest —
 * the one the manifest merger obeys over every library's — so FCM has one
 * receiver, not two to choose between.
 */
module.exports = function withThetaNotify(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults;
    manifest.manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    app.service = (app.service ?? []).filter((s) => s.$["android:name"] !== EXPO_SERVICE);
    app.service.push({ $: { "android:name": EXPO_SERVICE, "tools:node": "remove" } });
    return config;
  });
};
