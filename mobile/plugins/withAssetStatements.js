const { AndroidConfig, withAndroidManifest, withStringsXml } = require("expo/config-plugins");

/**
 * THE APP'S HALF OF SHARING SAVED LOGINS WITH THE SITE (Android). The site's
 * assetlinks.json names the app (`get_login_creds`, next-app/lib/appLinks.ts);
 * this names the site back, in the manifest's `asset_statements`, so the
 * phone's password services (Credential Manager, autofill) trust the link
 * both ways: a login saved on the site is offered in the app, and the other
 * way round. `site` is the build's own: app.theta.dk, or the dev box for the
 * `dev` build (app.config.js).
 */
module.exports = function withAssetStatements(config, { site = "https://app.theta.dk" } = {}) {
  // A string resource: Android strips bare double quotes, so they are escaped.
  const statements = JSON.stringify([{ include: `${site}/.well-known/assetlinks.json` }]).replace(/"/g, '\\"');
  config = withStringsXml(config, (config) => {
    config.modResults = AndroidConfig.Strings.setStringItem(
      [{ $: { name: "asset_statements", translatable: "false" }, _: statements }],
      config.modResults,
    );
    return config;
  });
  return withAndroidManifest(config, (config) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, "asset_statements", "@string/asset_statements", "resource");
    return config;
  });
};
