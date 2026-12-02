const { withAndroidManifest, withInfoPlist, withPodfile } = require("expo/config-plugins");

const BACKGROUND_MODES = ["voip", "audio"];
const POD_SOURCES = ["source 'https://cdn.cocoapods.org/'", "source 'https://github.com/livekit/podspecs.git'"];

// Spike section 4, spec 6.3. Non-Telecom: a microphone and camera foreground service, no phone-call type.
const CALL_PERMISSIONS = [
  "android.permission.RECORD_AUDIO",
  "android.permission.CAMERA",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.USE_FULL_SCREEN_INTENT",
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.FOREGROUND_SERVICE_CAMERA",
  "android.permission.WAKE_LOCK",
  "android.permission.BLUETOOTH_CONNECT",
  "android.permission.MODIFY_AUDIO_SETTINGS",
  "android.permission.VIBRATE",
];
const FORBIDDEN = [
  "android.permission.MANAGE_OWN_CALLS",
  "android.permission.FOREGROUND_SERVICE_PHONE_CALL",
  "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
];

/**
 * The call permissions as uses-permission, once each; the app's own stay.
 * Throws when a forbidden one is present or the app blocks one of ours.
 */
function addCallPermissions(manifest, blocked = []) {
  const mine = manifest.manifest;
  const have = mine["uses-permission"] ?? [];
  const names = have.map((p) => p.$["android:name"]);
  const forbidden = FORBIDDEN.filter((f) => names.includes(f));
  if (forbidden.length) throw new Error(`theta-calls: forbidden permission in the manifest: ${forbidden.join(", ")}`);
  const blockedOurs = CALL_PERMISSIONS.filter((p) => blocked.includes(p));
  if (blockedOurs.length) throw new Error(`theta-calls: android.blockedPermissions blocks ${blockedOurs.join(", ")}`);
  const missing = CALL_PERMISSIONS.filter((p) => !names.includes(p));
  mine["uses-permission"] = [...have, ...missing.map((p) => ({ $: { "android:name": p } }))];
  return manifest;
}

/** UIBackgroundModes plus voip and audio, once each; what was there stays. */
function addBackgroundModes(plist) {
  const modes = Array.isArray(plist.UIBackgroundModes) ? plist.UIBackgroundModes : [];
  return { ...plist, UIBackgroundModes: [...new Set([...modes, ...BACKGROUND_MODES])] };
}

/** The CDN and LiveKit's podspec repo as the Podfile's first lines, once (R5). */
function addPodSources(podfile) {
  const missing = POD_SOURCES.filter((s) => !podfile.includes(s));
  return missing.length === 0 ? podfile : `${missing.join("\n")}\n${podfile}`;
}

/**
 * Calls: on iOS the voip and audio background modes and LiveKit's podspec
 * source; on Android the call permissions. PushKit needs `aps-environment`, which expo-notifications adds, so
 * it must run before this plugin (app.json order).
 */
function withThetaCalls(config) {
  config = withAndroidManifest(config, (c) => {
    c.modResults = addCallPermissions(c.modResults, c.android?.blockedPermissions ?? []);
    return c;
  });
  config = withInfoPlist(config, (c) => {
    if (!c.ios?.entitlements?.["aps-environment"]) {
      throw new Error("theta-calls: ios.entitlements['aps-environment'] is missing; expo-notifications must run before this plugin");
    }
    c.modResults = addBackgroundModes(c.modResults);
    return c;
  });
  return withPodfile(config, (c) => {
    c.modResults.contents = addPodSources(c.modResults.contents);
    return c;
  });
}

module.exports = withThetaCalls;
module.exports.addBackgroundModes = addBackgroundModes;
module.exports.addPodSources = addPodSources;
module.exports.addCallPermissions = addCallPermissions;
module.exports.CALL_PERMISSIONS = CALL_PERMISSIONS;
module.exports.FORBIDDEN = FORBIDDEN;
