/**
 * The Android app for a phone without Google Play (OSO-1176): the `apk` build
 * profile in `mobile/eas.json`, uploaded over this one file at each store
 * release (theta-internal/mobile/app-store-release.md, "APK"). A fixed address, so the page
 * never has to know the version.
 */
export const APK_URL = "https://cdn.theta.dk/theta-app-uploads/app/theta.apk";

/**
 * Every way to get Theta, with a guide for each (OSO-1176). Here and not in
 * `GetTheApp`, a client module, because /om reads it on the server.
 */
export const GET_THE_APP_PATH = "/hent-appen";
