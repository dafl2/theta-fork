import { requireOptionalNativeModule } from "expo";

/**
 * ANDROID'S SHEET OF SAVED LOGINS (Credential Manager): what Google
 * recommends a login screen opens with. The logins saved in the phone's
 * password services (Google's, and from Android 14 any other chosen under
 * Passwords and autofill) slide up from the bottom; one tap and the
 * fingerprint hand the app the address and the password. With none saved,
 * nothing shows. The site and the app share their saved logins
 * (next-app/lib/appLinks.ts, `get_login_creds`).
 *
 * iOS needs no module: its keyboard offers the saved login on the address
 * field (`webcredentials:` in app.json). Null there, on the web (`pnpm web`),
 * in Expo Go and on builds before it.
 */
type ThetaCredentials = {
  pickSavedLogin(): Promise<{ id: string; password: string } | null>;
  /** Closes the sheet if it is up (the login screen is gone); its promise resolves null. */
  cancelPick(): void;
};

export default requireOptionalNativeModule<ThetaCredentials>("ThetaCredentials");
