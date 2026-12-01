export type DeviceKind = "ios" | "android" | "desktop";

/**
 * Which way to Theta suits this browser best: its app store on a phone or
 * tablet, the web app on a computer. iPadOS Safari says "Macintosh", so a Mac
 * with a touch screen is an iPad, which only the browser can tell (the server
 * passes no `maxTouchPoints` and takes it for a computer).
 */
export function deviceKindFromUserAgent(ua: string, maxTouchPoints = 0): DeviceKind {
  if (/iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) {
    return "ios";
  }
  return /Android/.test(ua) ? "android" : "desktop";
}

/** This browser's `DeviceKind`. Reads `navigator`, so only after mount. */
export const deviceKind = () => deviceKindFromUserAgent(navigator.userAgent, navigator.maxTouchPoints);
