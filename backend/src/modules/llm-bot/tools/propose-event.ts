import { z } from "zod";
import { config } from "../../../config.ts";
import { groupsRepo } from "../../../data/index.ts";
// `appUrl` is the ONE accessor for `FRONTEND_URL` — the auth and
// notifications domains each grew their own once, and the same links ended
// up resolved against two different variables. A test in mail.test.ts pins
// the reader list, so building this link any other way fails the suite.
import { appUrl } from "../../mail/templates.ts";
import type { BotTool } from "./types.ts";

/**
 * ============================================================================
 * DRAFT AN EVENT — AND THEN STOP
 * ============================================================================
 *
 * THIS TOOL DOES NOT CREATE ANYTHING, and that is the design rather than a
 * limitation to be lifted later. Every other tool here reads; this is the
 * first that looks like it writes, and the loop it runs in is not built for a
 * writer:
 *
 *   - A tool call gets its OWN short transaction (`loop.ts#DataRunner`) that
 *     commits the moment it returns, so a write would survive every later
 *     failure — a member could read "noget gik galt" over six events that were
 *     created anyway. This was the argument when the loop still ran inside one
 *     transaction with the reply, and splitting that transaction only made it
 *     stronger: there is no longer even a rollback that could take the write
 *     back with it.
 *   - `runOneTool` turns every throw into a string the model reads, so a
 *     refused write comes back as feedback and invites a retry with different
 *     arguments.
 *   - The bot holds an ACTIVE membership (that is what puts it inside RLS) and
 *     `POST /events` asks only for active membership — so a direct
 *     `createEvent` would simply succeed, and `notifyEventCreated` would fire
 *     at the whole group.
 *   - Any member's post or DM steers the bot. A write turns prompt injection
 *     from "the bot said something daft" into real events and real
 *     notifications.
 *
 * So the bot proposes and a person commits. The tool returns a link that opens
 * the ordinary event form with the fields filled in. The member's OWN
 * permissions apply, the `Idempotency-Key` contract (D13) is kept because the
 * normal route is what runs, the notification is human-authorised, and the
 * worst an injected instruction can achieve is a prefilled form nobody submits.
 *
 * If direct writes are ever wanted, the loop needs a one-write-per-reply cap,
 * an idempotency key derived from the triggering post/message, and
 * authorisation against the TRIGGERING MEMBER rather than the bot. None of
 * that is here, and none of it is implied by this.
 */

/**
 * ============================================================================
 * A ZONELESS DATE IS DANISH WALL-CLOCK TIME, NOT THE SERVER'S
 * ============================================================================
 *
 * The tool asks the model for `2026-09-14T18:00` and the model obliges, which
 * is a form ECMAScript reads as LOCAL time — local to the PROCESS. On a
 * server running UTC, `new Date("2026-09-14T18:00")` is 18:00Z, and the bot
 * then told the member "kl. 20.00" and handed them a prefilled form two hours
 * late, with nothing anywhere reporting an error. `THETA_LOCAL_TIME_ZONE` is
 * the zone this platform's people actually live in and the zone every other
 * rendered time is resolved in (`notifications/policy.ts#localHour`), so it is
 * the zone an unqualified "18:00" means.
 *
 * A string that DOES carry an offset (`…Z`, `…+02:00`) is an instant already
 * and is left exactly alone — the correction below applies only to the
 * zoneless forms.
 */
const ZONELESS = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(:\d{2})?)?$/;

/** How far `timeZone` was from UTC at the instant `at`, in milliseconds. */
function zoneOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(at);
  const field = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  // "24" is how some ICU versions render midnight in hour-cycle h24 — the same
  // wrinkle `notifications/policy.ts#localHour` handles.
  const hour = field("hour") % 24;
  const asIfUtc = Date.UTC(
    field("year"),
    field("month") - 1,
    field("day"),
    hour,
    field("minute"),
    field("second"),
  );
  return asIfUtc - at.getTime();
}

/**
 * TWO PASSES, because the offset depends on the instant and the instant is
 * what we are solving for. The first guess reads the offset at the wall-clock
 * time interpreted as UTC; the second reads it at the instant that guess
 * produced, which is right on both sides of a DST boundary. (Inside the
 * skipped hour of a spring-forward there is no such instant at all; the second
 * pass lands on the hour after it, which is what a person means by "the day
 * the clocks go forward, at 02:30".)
 */
function wallClockToInstant(wall: string, timeZone: string): Date {
  const asIfUtc = new Date(`${wall}Z`);
  if (Number.isNaN(asIfUtc.getTime())) return asIfUtc;
  const firstGuess = new Date(asIfUtc.getTime() - zoneOffsetMs(asIfUtc, timeZone));
  return new Date(asIfUtc.getTime() - zoneOffsetMs(firstGuess, timeZone));
}

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 600;
const LOCATION_MAX = 200;

const Args = z.object({
  title: z.string().trim().min(1).max(TITLE_MAX),
  /** ISO 8601. The model is told to write one; anything else is refused below. */
  startsAt: z.string().trim().min(1),
  endsAt: z.string().trim().min(1).optional(),
  description: z.string().trim().max(DESCRIPTION_MAX).optional(),
  location: z.string().trim().max(LOCATION_MAX).optional(),
});

/**
 * A date the FORM can seed itself from, which is narrower than "a date". The
 * model writes plausible-looking strings that `Date` will happily accept and
 * then render as an hour nobody meant, so an unparseable or historic value is
 * refused back to the model — which can correct it and call again — rather
 * than becoming a link to a form full of nonsense.
 */
function parseWhen(raw: string): Date | string {
  const zoneless = ZONELESS.exec(raw);
  const d = zoneless
    ? wallClockToInstant(
        // A bare date is midnight, and a bare `HH:MM` is `HH:MM:00` — both
        // completed here so `wallClockToInstant` only ever sees one shape.
        `${zoneless[1]}T${zoneless[2] ?? "00:00"}${zoneless[3] ?? ":00"}`,
        config().THETA_LOCAL_TIME_ZONE,
      )
    : new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return `"${raw}" er ikke en dato, jeg kan bruge. Skriv den som ISO 8601, fx 2026-09-14T18:00.`;
  }
  return d;
}

export const proposeEventTool: BotTool = {
  label: "Foreslå en begivenhed",
  schema: {
    name: "propose_event",
    description:
      "Draft an event for this group and return a link that opens the event form with the fields already filled in. Use this when someone asks you to create, arrange or set up an event. You do NOT create the event — the person clicks the link and confirms it themselves, so tell them that. Dates must be ISO 8601, e.g. 2026-09-14T18:00.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short title, e.g. 'Loppemarked i gården'." },
        startsAt: { type: "string", description: "Start, ISO 8601: 2026-09-14T18:00." },
        endsAt: { type: "string", description: "End, ISO 8601. Optional." },
        description: { type: "string", description: "A sentence or two. Optional." },
        location: { type: "string", description: "Where it happens. Optional." },
      },
      required: ["title", "startsAt"],
    },
  },
  async execute(ctx, groupId, args) {
    const parsed = Args.safeParse(args);
    if (!parsed.success) {
      return `Kunne ikke lave udkastet: ${parsed.error.issues
        .map((i) => `${i.path.join(".") || "argument"} ${i.message}`)
        .join("; ")}.`;
    }
    const { title, startsAt, endsAt, description, location } = parsed.data;

    const starts = parseWhen(startsAt);
    if (typeof starts === "string") return starts;
    if (starts.getTime() < Date.now()) {
      return `Starttidspunktet ${starts.toISOString()} er allerede passeret. Spørg hvornår det skal være, eller foreslå en dato i fremtiden.`;
    }
    let ends: Date | undefined;
    if (endsAt) {
      const e = parseWhen(endsAt);
      if (typeof e === "string") return e;
      if (e.getTime() <= starts.getTime()) {
        return `Sluttidspunktet ligger før starttidspunktet. Ret det, eller lad være med at angive et.`;
      }
      ends = e;
    }

    // The group is named in the answer so the member can see WHICH group the
    // draft is for before opening anything — a bot that answers in a DM is not
    // obviously acting for one particular group otherwise.
    const group = await groupsRepo.findGroupById(ctx, groupId);
    if (!group) return "Gruppen findes ikke længere.";

    const params = new URLSearchParams({
      opret: "1",
      gruppe: String(groupId),
      titel: title,
      start: starts.toISOString(),
    });
    if (ends) params.set("slut", ends.toISOString());
    if (description) params.set("beskrivelse", description);
    if (location) params.set("sted", location);

    const url = appUrl(`/begivenheder?${params.toString()}`);
    const when = starts.toLocaleString("da-DK", {
      dateStyle: "full",
      timeStyle: "short",
      timeZone: "Europe/Copenhagen",
    });

    return [
      `Udkast klar til "${group.name}" — den er IKKE oprettet endnu.`,
      `Titel: ${title}`,
      `Hvornår: ${when}`,
      location ? `Sted: ${location}` : null,
      `Send dette link til personen, og forklar at de selv skal trykke opret: ${url}`,
    ]
      .filter(Boolean)
      .join("\n");
  },
};
