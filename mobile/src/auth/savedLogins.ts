/**
 * Android's sheet of saved logins (LoginScreen) shows once per start of the
 * app, and never after someone signs out on purpose (logout, "Slet konto") —
 * to switch account, or to hand the phone over — where one tap would sign
 * the old login straight back in.
 */
let due = true;

export const savedLoginsSheetDue = () => due;

/** Offered, or signed out on purpose: not again until the app starts anew. */
export function noSavedLoginsSheet() {
  due = false;
}
