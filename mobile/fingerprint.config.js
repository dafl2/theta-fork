/**
 * What the native fingerprint (app.json → runtimeVersion "fingerprint") is
 * built from. An EAS Update reaches only builds with the same fingerprint.
 *
 * eas.json is left out: it holds build and submit settings (channels, the App
 * Store Connect id), not native code — and when it counted, adding `ascAppId`
 * after builds 0.1.0 (4)/(5) silently cut them off from every update.
 * The catch: a change there that DOES alter a build (a different image, a
 * build-time env var a config plugin reads) now needs a new build by hand.
 *
 * targets/ is added: it is native code (the iOS Notification Service
 * Extension, OSO-951) that only a store build ships, but the fingerprint sees
 * no more of it than its expo-target.config.js — a change to the Swift alone
 * would otherwise go out as an EAS Update that changes nothing on a phone.
 *
 * The react-native-screens patch (OSO-1032) is left out: it is a native fix
 * with no change JS can see, so today's JS runs on a build with it and on one
 * without. Counting it would cut every phone off from updates — iOS too, for
 * an Android-only fix — until new store builds are out. It reaches phones
 * with the next store build. A patch that DOES change what JS can call must
 * count: don't add it here.
 *
 * @type {import('@expo/fingerprint').Config}
 */
module.exports = {
  ignorePaths: ["eas.json", "patches/react-native-screens@4.26.2.patch"],
  extraSources: [{ type: "dir", filePath: "targets", reasons: ["appleTargets"] }],
};
