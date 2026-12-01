/**
 * WHAT A LOGIN KEEPS OF A USER AGENT: "Firefox / Linux". A full UA string is a
 * fingerprinting input (versions, device model, build ids); the "my logins"
 * list needs only enough to recognise a device. In-house on purpose —
 * ua-parser-js v2 is AGPL — and ordered: the first match wins, so the
 * browsers that ALSO say "Chrome" or "Safari" come before those two.
 */
const BROWSERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\bOPR\/|\bOpera\b/, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\bChrome\/|\bCriOS\/|\bChromium\//, "Chrome"],
  [/\bVersion\/[\d.]+.*\bSafari\//, "Safari"],
];

const SYSTEMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\biPhone\b|\biPad\b|\biPod\b/, "iOS"],
  [/\bAndroid\b/, "Android"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bWindows\b/, "Windows"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];

function first(ua: string, table: ReadonlyArray<readonly [RegExp, string]>): string {
  for (const [pattern, name] of table) if (pattern.test(ua)) return name;
  return "Other";
}

const SUMMARY = new RegExp(
  `^(${[...BROWSERS.map(([, n]) => n), "Other"].join("|")}) / (${[...SYSTEMS.map(([, n]) => n), "Other"].join("|")})$`,
);

/** Already a summary this function would produce ("Firefox / Linux")? */
export function isUserAgentSummary(ua: string): boolean {
  return SUMMARY.test(ua);
}

/**
 * IDEMPOTENT: a string that is already a summary comes back unchanged — "Firefox
 * / Linux" contains no "Firefox/" token and would otherwise be re-read as
 * "Other / Linux" (the cutover script summarises rows that may already be).
 */
export function summarizeUserAgent(ua: string | null | undefined): string | null {
  if (!ua || ua.trim() === "") return null;
  if (isUserAgentSummary(ua)) return ua;
  return `${first(ua, BROWSERS)} / ${first(ua, SYSTEMS)}`;
}
