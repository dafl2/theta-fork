import { SettingsHost } from "../../../../src/settings/SettingsHost";

/** /indstillinger — Indstillinger, open on its "konto" tab. */
export default function Screen() {
  return <SettingsHost initial="konto" />;
}
