/** On iOS and Android the fonts are embedded at build time (app.json → expo-font): nothing to wait for. */
export function useAppFonts(): boolean {
  return true;
}
