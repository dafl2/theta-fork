import { useAuthMaybe } from "../../auth/AuthProvider";
import { useApi } from "../../dm/hooks";
import { useT } from "../../i18n";
import m from "../../i18n/messages/calls";
import { useShell } from "../../shell/Shell";
import { ButtonRow, SwitchRow } from "../../ui/List";
import ThetaCalls from "../../../modules/theta-calls";
import { callsOn, debugToolsOn } from "./available";

/**
 * "Opkald" in Indstillinger → Konto → Eksperimentelt: the person's own switch, saved on the server
 * (`PUT /me/experiments/calls`) and /me read again, which is what turns the header buttons on or off
 * (within one /me poll on the other devices). The caller shows it only where the native module can ring.
 */
export function CallsSwitch() {
  const { me } = useShell();
  const auth = useAuthMaybe();
  const api = useApi();
  const tm = useT(m);
  return (
    <>
      <SwitchRow
        label={tm.cardTitle}
        hint={tm.cardIntro}
        value={callsOn(me)}
        onChange={async (on) => {
          await api.setExperiment("calls", on);
          await auth?.refreshMe();
        }}
      />
      {debugToolsOn() && <ButtonRow label="Debug: dræb processen" destructive onPress={() => ThetaCalls?.debugKill?.()} />}
    </>
  );
}
