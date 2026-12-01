const fs = require("fs");
const path = require("path");

const { withDangerousMod } = require("expo/config-plugins");
const sharing = require("expo-sharing/app.plugin");
const withSharing = sharing.default ?? sharing;

/**
 * THETA IN THE PHONE'S SHARE MENU (OSO-1585): expo-sharing's own "share into"
 * — an iPhone share extension and Android's SEND filters — set up by its
 * config plugin, with the options in app.json. The extension's bundle id and
 * its app group follow the build's bundle id (`<id>.expo-sharing-extension`,
 * `group.<id>`), so the development build gets its own.
 *
 * This wrapper is here for one thing: the plugin opens the app at
 * `<scheme>://expo-sharing` and reads `scheme` as ONE word, where the
 * development build has two (app.config.js: `theta` and `theta-dev`). It is
 * handed the last, the one only that build answers, so a share to "Theta dev"
 * does not open the App Store app.
 *
 * And for a second: the plugin names the iPhone extension after its Xcode
 * target, so the share menu would say "expo-sharing-extension" under Theta's
 * icon. Its Info.plist is given the app's name once the plugin has written it.
 */
const EXTENSION = "expo-sharing-extension";

module.exports = function withShareInto(config, props) {
  const scheme = config.scheme;
  const own = Array.isArray(scheme) ? scheme[scheme.length - 1] : scheme;
  // Registered first, so it runs last: after the plugin's own mod has written the file.
  if (props?.ios?.enabled) {
    config = withDangerousMod(config, [
      "ios",
      (config) => {
        const file = path.join(config.modRequest.platformProjectRoot, EXTENSION, "Info.plist");
        const plist = fs.readFileSync(file, "utf8");
        const named = plist.replace(/(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/, `$1${config.name}$2`);
        if (named === plist && !plist.includes(`<string>${config.name}</string>`)) throw new Error(`withShareInto: no CFBundleDisplayName to name in ${file}`);
        fs.writeFileSync(file, named);
        return config;
      },
    ]);
  }
  const next = withSharing({ ...config, scheme: own }, props);
  next.scheme = scheme;
  return next;
};
