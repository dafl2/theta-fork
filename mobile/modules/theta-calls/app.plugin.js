const { withInfoPlist, withPodfile } = require("expo/config-plugins");

const BACKGROUND_MODES = ["voip", "audio"];
const POD_SOURCES = ["source 'https://cdn.cocoapods.org/'", "source 'https://github.com/livekit/podspecs.git'"];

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
 * Calls on iOS: the voip and audio background modes and LiveKit's podspec
 * source. PushKit needs `aps-environment`, which expo-notifications adds, so
 * it must run before this plugin (app.json order).
 */
function withThetaCalls(config) {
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
