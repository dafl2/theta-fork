import { useState } from "react";

/**
 * A picture URL that failed to load, so the frame around it can go (OSO-1178).
 * Kept as the failed ADDRESS, not a flag: a new URL (a recycled list cell, a
 * re-signed link) gets its own chance.
 *
 *   const [live, fail] = useFailedUrl();
 *   const src = live(url);   // null once `url` has failed
 *   <Image onError={() => fail(src)} />
 */
export function useFailedUrl() {
  const [failed, setFailed] = useState<string | null>(null);
  const live = (url: string | null | undefined) => (url && url !== failed ? url : null);
  return [live, setFailed] as const;
}
