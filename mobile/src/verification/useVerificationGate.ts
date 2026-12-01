import { useMemo } from "react";

import type { Me } from "../auth/AuthProvider";
import { useShell } from "../shell/Shell";
import { isAnnounced, isReadOnly } from "./gate";

/**
 * For the few places that DRAW something else for a read-only account (the DM thread's reply
 * field, Indstillinger → Verificering). A control that only needs to stop its press asks
 * `gateBlocks()` (./gate.ts).
 */
export function useVerificationGate(): { readOnly: boolean; announced: boolean; verification: Me["verification"] } {
  const { me } = useShell();
  const v = me?.verification;
  return useMemo(() => ({ readOnly: isReadOnly(v), announced: isAnnounced(v), verification: v }), [v]);
}
