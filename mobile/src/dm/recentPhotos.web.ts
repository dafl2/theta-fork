import type { Access, RecentPhoto } from "./recentPhotos";

/** Web preview: no photo library, so no strip — the buttons only. */
export const STRIP = false;

export function useRecentPhotos(_open: boolean): { access: Access; photos: RecentPhoto[]; request: () => Promise<void>; more: () => Promise<void> } {
  return { access: "unknown", photos: [], request: async () => {}, more: async () => {} };
}
