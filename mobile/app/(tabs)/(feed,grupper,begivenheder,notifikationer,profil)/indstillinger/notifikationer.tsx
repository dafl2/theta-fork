import { SettingsHost } from "../../../../src/settings/SettingsHost";

/** /indstillinger/notifikationer — Indstillinger, open on its "notifikationer" tab. */
export default function Screen() {
  return <SettingsHost initial="notifikationer" />;
}
