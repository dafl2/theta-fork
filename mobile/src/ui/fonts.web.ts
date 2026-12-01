import { useFonts } from "expo-font";

/** On web (`pnpm web`, fixture mode) the fonts are not embedded by a build: load them. */
export function useAppFonts(): boolean {
  const [loaded] = useFonts({
    "Inter-Light": require("../../assets/fonts/Inter-Light.ttf"),
    "Inter-LightItalic": require("../../assets/fonts/Inter-LightItalic.ttf"),
    "Inter-Regular": require("../../assets/fonts/Inter-Regular.ttf"),
    "Inter-Italic": require("../../assets/fonts/Inter-Italic.ttf"),
    "Inter-Medium": require("../../assets/fonts/Inter-Medium.ttf"),
    "Inter-MediumItalic": require("../../assets/fonts/Inter-MediumItalic.ttf"),
    "Inter-SemiBold": require("../../assets/fonts/Inter-SemiBold.ttf"),
    "Inter-SemiBoldItalic": require("../../assets/fonts/Inter-SemiBoldItalic.ttf"),
    "Inter-Bold": require("../../assets/fonts/Inter-Bold.ttf"),
    "Inter-BoldItalic": require("../../assets/fonts/Inter-BoldItalic.ttf"),
    ...neureal(),
  });
  return loaded;
}

/**
 * Neureal only where the file is: it is not in the public repo (licence) and
 * is fetched by our builds. A require in try/catch is an optional dependency
 * to Metro, so a clean clone still bundles; the display face then falls back.
 */
function neureal(): Record<string, number> {
  try {
    return { "Neureal-Regular": require("../../assets/fonts/Neureal-Regular.otf") };
  } catch {
    return {};
  }
}
