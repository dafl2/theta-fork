import { Alert } from "react-native";

import { isPlainAlert, takeRefusal } from "./gate";

/**
 * NO ALERT OVER THE VERIFICATION SHEET (OSO-1577). Some forty catches report a
 * failed write with `Alert.alert(title, serverMessage(e))`. When the failure is
 * the rule ("you are not verified yet") the sheet has already come up for it
 * (`gateRefusal`), and an alert on top says the same thing and has to be
 * dismissed first.
 *
 * So the one door every alert goes through is narrowed here, once, rather
 * than in each catch: ONE plain alert (a title, a message, at most an OK that
 * does nothing) asked for in the moment after such a refusal is not shown
 * (`takeRefusal`, a few hundred milliseconds, spent by the first). An alert
 * that asks something ("Kassér opslag?", a confirm, a delete) has buttons that
 * run code and is never dropped, whenever it comes: dropping it would make the
 * press that asked for it do nothing.
 *
 * Installed when the shell's module loads (src/shell/Shell.tsx imports it).
 */
const show = Alert.alert.bind(Alert);
Alert.alert = (...args: Parameters<typeof Alert.alert>) => {
  // Only a plain "it failed" (`isPlainAlert`): a question with buttons is always shown.
  if (isPlainAlert(args[2], args[3]) && takeRefusal()) return;
  show(...args);
};
