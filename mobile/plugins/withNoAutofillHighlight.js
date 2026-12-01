const { AndroidConfig, withAndroidStyles } = require("expo/config-plugins");

/**
 * NO YELLOW FIELD AFTER ANDROID FILLS IN A SAVED LOGIN. Android paints its own
 * highlight over a field its autofill (Google, Samsung Pass) has filled, and
 * the app's code cannot turn it off: only the app theme's
 * `android:autofilledHighlight` can. Transparent, so the login's fields keep
 * their own colours, as on the web (globals.css, `:autofill`). From Android 8
 * (API 26), where autofill begins.
 */
module.exports = function withNoAutofillHighlight(config) {
  return withAndroidStyles(config, (config) => {
    config.modResults = AndroidConfig.Styles.assignStylesValue(config.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: "android:autofilledHighlight",
      value: "@android:color/transparent",
      targetApi: "26",
    });
    return config;
  });
};
