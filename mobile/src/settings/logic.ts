import type { components } from "@theta/api-client";

import type { GroupOverride, NotificationPreferences } from "../group/api";
import type mitidMessages from "../i18n/messages/mitid";

/**
 * The settings screens' pure half — labels, summaries and the group presets'
 * arithmetic — kept free of React so scripts/check-settings.cjs can pin it.
 */

export type { GroupOverride, NotificationPreferences };
export type DataExport = components["schemas"]["DataExport"];

/** The notification document's query key — the group header's bell's too (group/GroupNotifications.tsx). */
export const notificationPrefsKey = ["me", "notificationPreferences"] as const;

// ---------------------------------------------------------------------------
// Account-wide categories (next-app/app/indstillinger/notifikationer/page.tsx):
// the web's matrix rows, in its order. Their labels and help text are
// settingsNotifications' `category(id)` / `categoryHelp(id)`.

export const CATEGORIES = [
  { id: "aktivitet", key: "Activity" },
  { id: "reaktioner", key: "Reactions" },
  { id: "omtaler", key: "Mentions" },
  { id: "beskeder", key: "Messages" },
  { id: "opslag", key: "Posts" },
  { id: "grupper", key: "Groups" },
  { id: "begivenheder", key: "Events" },
  { id: "moderering", key: "Moderation" },
  { id: "invitationer", key: "Invites" },
] as const;

export type Category = (typeof CATEGORIES)[number];
export type Channel = "push" | "email";
export const fieldOf = (c: Category, ch: Channel) => `${ch}${c.key}` as `${Channel}${Category["key"]}`;
/**
 * "I appen", the bell and its badge (OSO-1298): every category but messages,
 * which have their own inbox and never a bell row.
 */
export const inAppFieldOf = (c: Category) =>
  c.key === "Messages" ? null : (`inApp${c.key}` as `inApp${Exclude<Category["key"], "Messages">}`);

/**
 * The words the row summaries are written in — the screens pass
 * settingsNotifications' messages; the Danish default lets
 * scripts/check-settings.cjs run this file on its own.
 */
export type SummaryWords = {
  off: string;
  push: string;
  email: string;
  inApp: string;
  /** "Push, e-mail og i appen": the channels that are on, in that order. */
  and: string;
  hour: (hh: string) => string;
  preset: (p: Summary) => string;
};
const DA: SummaryWords = {
  off: "Fra",
  push: "Push",
  email: "E-mail",
  inApp: "I appen",
  and: "og",
  hour: (hh) => `kl. ${hh}:00`,
  preset: (p) => ({ lydloes: "Lydløs", mig: "Kun når det angår mig", tilpasset: "Tilpasset" })[p],
};

/** A category row's value: which channels are on, "Fra" only when none is. */
export function categorySummary(p: NotificationPreferences, c: Category, w: SummaryWords = DA): string {
  const inApp = inAppFieldOf(c);
  const on = [
    p[fieldOf(c, "push")] && w.push,
    p[fieldOf(c, "email")] && w.email,
    inApp && p[inApp] && w.inApp,
  ].filter((x): x is string => !!x);
  if (on.length === 0) return w.off;
  const words = on.map((x, i) => (i === 0 ? x : x.toLowerCase()));
  return words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} ${w.and} ${words.at(-1)}`;
}

const pad = (h: number) => String(h).padStart(2, "0");
export const HOURS = Array.from({ length: 24 }, (_, h) => h);
export const hourLabel = (h: number, w: SummaryWords = DA) => w.hour(pad(h));

/** "22–07", or "Fra" when stille timer is off. */
export function quietSummary(p: Pick<NotificationPreferences, "quietHoursStart" | "quietHoursEnd">, w: SummaryWords = DA): string {
  return p.quietHoursStart === null || p.quietHoursEnd === null ? w.off : `${pad(p.quietHoursStart)}–${pad(p.quietHoursEnd)}`;
}

export function digestSummary(p: Pick<NotificationPreferences, "dailyDigest" | "digestHour">, w: SummaryWords = DA): string {
  return p.dailyDigest ? hourLabel(p.digestHour, w) : w.off;
}

// ---------------------------------------------------------------------------
// A group's override: four switches and the daily e-mail — a copy of the pure
// half of the web's next-app/components/GroupNotificationSettings.tsx, which
// lives in a component file with DOM styling helpers the app cannot bundle.
// Keep the two in step: the server stores the override, both clients read it.
// "Lydløs" and "Kun når det angår mig" are readings of the switches
// (`summaryOf`); the old `muted` column is read, never written (`fromMuted`).

export type Draft = Pick<GroupOverride, "muted" | "postsOverride" | "commentsOverride" | "eventsOverride" | "digestOverride" | "aboutMeOverride" | "pushOverride" | "emailOverride">;
export type Defaults = { posts: boolean; comments: boolean; events: boolean; digest: boolean };
export type Resolved = Defaults & { aboutMe: boolean };
export type Summary = "lydloes" | "mig" | "tilpasset";

export const INHERIT: Draft = { muted: false, postsOverride: null, commentsOverride: null, eventsOverride: null, digestOverride: null, aboutMeOverride: null, pushOverride: null, emailOverride: null };

export type SwitchField = "postsOverride" | "commentsOverride" | "eventsOverride" | "aboutMeOverride" | "digestOverride";

/** The four "Hvornår vil du have Theta-notifikationer?" switches; the e-mail is its own question. */
export const SWITCHES: { field: SwitchField; key: "posts" | "comments" | "events" | "aboutMe" }[] = [
  { field: "postsOverride", key: "posts" },
  { field: "commentsOverride", key: "comments" },
  { field: "eventsOverride", key: "events" },
  { field: "aboutMeOverride", key: "aboutMe" },
];

/** The web modal's "Kanaler": a third answer, not a boolean (OSO-391). */
export const CHANNEL_CHOICES: { value: boolean | null }[] = [
  { value: null },
  { value: true },
  { value: false },
];

export function accountDefaults(p: NotificationPreferences | undefined): Defaults {
  const posts = p ? p.pushPosts || p.emailPosts || p.inAppPosts : false;
  return { posts, comments: posts, events: false, digest: p ? p.dailyDigest : true };
}

export function draftFrom(o: GroupOverride | undefined): Draft {
  if (!o) return INHERIT;
  const { muted, postsOverride, commentsOverride, eventsOverride, digestOverride, aboutMeOverride, pushOverride, emailOverride } = o;
  return { muted, postsOverride, commentsOverride, eventsOverride, digestOverride, aboutMeOverride, pushOverride, emailOverride };
}

/** A muted row in the switches' terms: everything off and out of the e-mail, the channels kept. */
function fromMuted(d: Draft): Draft {
  return d.muted ? { ...d, muted: false, postsOverride: false, commentsOverride: false, eventsOverride: false, digestOverride: false, aboutMeOverride: false } : d;
}

export function resolve(draft: Draft, def: Defaults): Resolved {
  const d = fromMuted(draft);
  return {
    posts: d.postsOverride ?? def.posts,
    comments: d.commentsOverride ?? def.comments,
    events: d.eventsOverride ?? def.events,
    digest: d.digestOverride ?? def.digest,
    aboutMe: d.aboutMeOverride !== false,
  };
}

/** One switch's write. "Når det angår mig" only ever says no: on is `null` (drizzle/0094). */
export function withSwitch(d: Draft, field: SwitchField, on: boolean): Draft {
  return { ...fromMuted(d), [field]: field === "aboutMeOverride" ? (on ? null : false) : on };
}

export function summaryOf(d: Draft, def: Defaults): Summary {
  const r = resolve(d, def);
  if (r.posts || r.comments || r.events) return "tilpasset";
  return r.aboutMe ? "mig" : "lydloes";
}

/**
 * A row that says nothing is not a row (the web's `saysNothing`): every field
 * on inherit stores what applies with no row at all. The web refuses to save
 * one; saving on every change, the app clears the row instead.
 */
export function saysNothing(d: Draft): boolean {
  return !d.muted && d.postsOverride === null && d.commentsOverride === null && d.eventsOverride === null && d.digestOverride === null && d.aboutMeOverride === null && d.pushOverride === null && d.emailOverride === null;
}

/** An override's row value: its summary, as the web's list shows it. */
export function presetLabel(o: GroupOverride, p: NotificationPreferences | undefined, w: SummaryWords = DA): string {
  return w.preset(summaryOf(draftFrom(o), accountDefaults(p)));
}

// ---------------------------------------------------------------------------
// Konto

/**
 * The web's PasswordModal rule: ten, as the wire floors it. `proof` is the
 * current password, or for an account with none the mailed code (OSO-1081).
 */
export function passwordReady(proof: string, next: string, confirm: string): boolean {
  return proof.length > 0 && next.length >= 10 && next === confirm;
}

// ---------------------------------------------------------------------------
// Privatliv — "Download dine data" (next-app/components/DataExportRow.tsx).
// The NEWEST export says what is happening now; the newest READY one that has
// not expired is what can be downloaded — a running or failed one must not
// hide it.

export function exportState(list: DataExport[] | undefined, now: Date) {
  const latest = list?.[0];
  const ready = list?.find((e) => e.status === "ready" && e.expiresAt && new Date(e.expiresAt) > now) ?? null;
  return { latest, pending: latest?.status === "pending", failed: latest?.status === "failed", ready };
}

/** " (4,8 MB)" — the same words in both languages; `intlTag` is INTL_TAG[locale] (the Danish default keeps check-settings.cjs standalone). */
export function exportSize(bytes: number | null, intlTag = "da-DK"): string { // i18n-ignore
  if (bytes == null) return "";
  const mb = bytes / 1024 / 1024;
  return mb < 1 ? " (under 1 MB)" : ` (${mb.toLocaleString(intlTag, { maximumFractionDigits: mb < 10 ? 1 : 0 })} MB)`;
}

/**
 * MitID in the app's auth session (OSO-846, src/settings/mitid.ts): which
 * sentence (src/i18n/messages/mitid.ts) each refusal gets — the web's
 * VERIFY_MESSAGES (next-app/app/verificer/page.tsx), and the app's own.
 */
export type MitidMessage = Exclude<keyof (typeof mitidMessages)["da"], "takeoverBody">;
const MITID_MESSAGES: Record<string, MitidMessage> = {
  cprAlreadyBound: "cprAlreadyBound",
  validationFailed: "notConfirmed",
  badRequest: "notConfirmed",
  unauthenticated: "signInFirst",
  rateLimited: "rateLimited",
  offline: "offline",
  // The code exchange never got an answer even after the retry: shown like
  // offline, but reported — the phone was online in every case seen so far.
  complete_offline: "offline",
  browser_locked: "windowFailed",
  flowExpired: "flowExpired",
  stateMismatch: "flowExpired",
  // MitID's own client did not load; trying again almost always works (OSO-1265).
  server_error: "mitidUnavailable",
  temporarily_unavailable: "mitidUnavailable",
};

/** The member's own circumstances, not a fault of ours: shown, never reported. */
const MITID_THEIRS = new Set(["cprAlreadyBound", "unauthenticated", "rateLimited", "offline", "browser_locked", "flowExpired"]);

/**
 * What to tell the member, and whether we want to hear about it. Null: they
 * stopped it themselves (Afbryd inside MitID) — as silent as closing the sheet.
 */
export function mitidFailure(reason: string): { message: MitidMessage; report: boolean } | null {
  if (reason === "user_aborted") return null;
  return {
    message: Object.hasOwn(MITID_MESSAGES, reason) ? MITID_MESSAGES[reason] : "unexpected",
    report: !MITID_THEIRS.has(reason),
  };
}

/**
 * The URL the auth session came back with — `theta://verificer?code=…&state=…`,
 * or `?error=…&error_description=…` (the web hand-off copies Idura's query).
 * Parsed by hand: React Native's URLSearchParams has no `get` on every version.
 * Idura's own reason (`user_aborted`) may be in either field; an abort on prod
 * has also come back as `User cancelled` (THETA-APP-S, 2026-10-06).
 */
export function mitidReturn(url: string): { code: string; state: string } | { reason: string; detail?: string; state?: string } {
  const p: Record<string, string> = {};
  for (const pair of (url.split("#")[0].split("?")[1] ?? "").split("&")) {
    const i = pair.indexOf("=");
    if (i < 1) continue;
    try {
      p[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, " "));
    } catch {
      // A malformed escape: that field is missing.
    }
  }
  if (p.code && p.state) return { code: p.code, state: p.state };
  const aborted = p.error_description === "user_aborted" || p.error_description === "User cancelled" || p.error === "user_aborted";
  const reason = aborted ? "user_aborted" : p.error || "noCode";
  return { reason, detail: p.error_description, state: p.state };
}

/** The flow a return link must answer (src/settings/mitid.ts): its state, whose it is, when it began. */
export type MitidFlowRecord = { state: string; userId: number; startedAt: number };

/**
 * Whether a return link answers THIS member's flow, begun under 15 minutes ago
 * by this phone's clock (the server's limit): null if it does, else why not —
 * a live flow with another state (a hand-off bug), or no live flow at all.
 */
export function mitidRefusal(rec: MitidFlowRecord | null, state: string | undefined, userId: number | undefined, nowMs: number): "stateMismatch" | "flowExpired" | null {
  const age = rec ? nowMs - rec.startedAt : -1;
  if (!rec || rec.userId !== userId || age < 0 || age >= 15 * 60_000) return "flowExpired";
  return rec.state === state ? null : "stateMismatch";
}
