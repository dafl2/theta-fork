import { SettingsHost } from "../../../../src/settings/SettingsHost";

/** /indstillinger/konto — Indstillinger, open on its "konto" tab. */
export default function Screen() {
  return <SettingsHost initial="konto" />;
}
