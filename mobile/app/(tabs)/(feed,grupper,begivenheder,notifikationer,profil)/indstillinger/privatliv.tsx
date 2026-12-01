import { SettingsHost } from "../../../../src/settings/SettingsHost";

/** /indstillinger/privatliv — Indstillinger, open on its "privatliv" tab. */
export default function Screen() {
  return <SettingsHost initial="privatliv" />;
}
