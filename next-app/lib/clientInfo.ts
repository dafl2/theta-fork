/**
 * WHERE A PIECE OF FEEDBACK WAS SENT FROM, SHORT ENOUGH TO SHOW THE SENDER
 * (OSO-794). The feedback dialog prints exactly this string next to the box
 * that sends it, so it has to read as plain words, not a user-agent dump.
 *
 * The app knows itself better than any user agent (iOS 26 freezes the OS
 * version in it): its own feedback form sends its own string
 * (mobile/app/feedback.tsx, OSO-953), and app builds from before that hand it
 * to /feedback as `?klient=`. Everywhere else this is a best guess from the
 * browser's UA; `null` when nothing matched.
 */
export function describeClient(ua: string): string | null {
  const os = OSES.find(([, re]) => re.test(ua))?.[0];
  const client = /ThetaApp\//.test(ua)
    ? "app"
    : BROWSERS.map(([name, re]) => {
        const m = re.exec(ua);
        return m && `${name} ${m[1]}`;
      }).find(Boolean);
  return [client, os].filter(Boolean).join(" · ") || null;
}

/** What `POST /feedback` accepts as `clientInfo` (backend/src/schemas/feedback.ts). */
export const CLIENT_INFO = /^[\p{L}\p{N} .·()/_-]{1,200}$/u;

// First match wins: an iPad's UA also says "Mac OS X", Android's says "Linux".
const OSES: [string, RegExp][] = [
  ["iOS", /iPhone|iPad/],
  ["Android", /Android/],
  ["Windows", /Windows/],
  ["macOS", /Mac OS X/],
  ["Linux", /Linux/],
];

// First match wins: Edge's UA also says Chrome, and Chrome's also says Safari.
const BROWSERS: [string, RegExp][] = [
  ["Edge", /Edg\/(\d+)/],
  ["Firefox", /Firefox\/(\d+)/],
  ["Chrome", /Chrome\/(\d+)/],
  ["Safari", /Version\/(\d+).*Safari\//],
];
