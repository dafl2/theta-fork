import type { ReactNode } from "react";

/**
 * A row that opens as it appears — `.animate-reveal-rows` in globals.css —
 * when `revealed`; otherwise it is simply there. Always the same two
 * wrappers, so a row that turns `revealed` keeps its state instead of
 * remounting. For comments and replies a "Vis flere" click brought in.
 */
export function RevealIn({ revealed, children }: { revealed: boolean; children: ReactNode }) {
  return (
    <div className={revealed ? "animate-reveal-rows" : undefined}>
      <div>{children}</div>
    </div>
  );
}
