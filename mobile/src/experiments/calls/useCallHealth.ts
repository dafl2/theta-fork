import { useEffect, useState } from "react";
import { AppState } from "react-native";

import type { Me } from "../../auth/AuthProvider";
import ThetaCalls from "../../../modules/theta-calls";
import { callsAvailable } from "./available";
import type { Health } from "./callHealth";

/**
 * The problem now, asked again when the app comes back to the front (from the Settings page it opened).
 * Null on iOS, in an old binary and with calls off.
 */
export function useCallHealth(me: Me | null): Health {
  const ask = (): Health => (callsAvailable(me) && typeof ThetaCalls?.callHealth === "function" ? ThetaCalls.callHealth() : null);
  const [problem, setProblem] = useState<Health>(ask);
  useEffect(() => {
    setProblem(ask());
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") setProblem(ask());
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);
  return problem;
}
