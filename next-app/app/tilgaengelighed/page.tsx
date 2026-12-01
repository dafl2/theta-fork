import { cookies } from "next/headers";
import type { Metadata } from "next";
import { Card } from "@/components/ui/Card";
import { cn } from "@/components/ui/cn";
import { ABOUT_COLUMN_CLASS } from "@/app/om/aboutColumn";
import { FeedbackDoor } from "./FeedbackDoor";
import { LEVEL_A, LEVEL_AA, LEVEL_AAA, type WcagRow, type WcagStatus } from "./wcagStatus";

/**
 * THETA'S ACCESSIBILITY STATEMENT (OSO-1339) — every WCAG 2.1 success
 * criterion, level by level, and how far Theta has come with it, in plain
 * Danish, and how to say something does not work.
 *
 * The rows live in wcagStatus.ts. A Tilgængelighed PR updates the status of
 * the rows it moves there (what it completes is `done`, as the page ships with
 * it), moves UPDATED, and commits it as
 * "Tilgængelighed: Opdater status for tabellerne på tilgængelighed-side."
 *
 * A problem is reported through "Giv feedback", which reaches the team as the
 * rest of the feedback does. The address is the privacy policy's, for anyone
 * who cannot use the button — the very people this page is for.
 */
const UPDATED = "30. november 2026";

export const metadata: Metadata = {
  title: "Tilgængelighed",
  description: "Hvordan Theta kan bruges med skærmlæser, tastatur, større tekst og høj kontrast, og hvor langt Theta er med hvert krav i WCAG 2.1.",
};

export default async function TilgaengelighedPage() {
  // Signed in, by the session cookie: the feedback button is drawn at once (`FeedbackDoor`).
  const signedIn = (await cookies()).has("_t");
  return (
    // Om Theta's ground, cards on grey: in the app it is the header's colour
    // too, so the page and the bar above it are one (Thea, 2026-11-20).
    <div className="min-h-screen bg-ground">
      {/* Danish only, whatever language Theta is shown in (WCAG 3.1.1), as the privacy policy. */}
      {/* Om Theta's column (its padding, the app's closer top), narrowed to a text's reading width. */}
      <article lang="da" className={cn(ABOUT_COLUMN_CLASS, "max-w-3xl space-y-6")}>
        {/* As Om Theta: the page's name heads its first card, and in the app it is the
            header's above (mobile WebScreen), so the card drops it there and starts
            with its date and text. */}
        <Card className="p-6">
          <h1 className="text-2xl font-bold text-foreground native:sr-only">Tilgængelighed på Theta</h1>
          <p className="text-sm text-muted-foreground mt-2 native:mt-0">Senest opdateret {UPDATED}</p>
          <div className="mt-4 space-y-3 text-sm text-foreground leading-relaxed">
            <p>
              Theta skal kunne bruges af alle. Vi tager udgangspunkt i de internationale retningslinjer for
              tilgængelighed på digitale platforme, <WcagLink />, som beskriver tre niveauer af succeskriterier: A, AA
              (dækker A) og AAA (dækker A og AA). Ifølge loven skal alle offentlige myndigheders hjemmesider og apps leve
              op til niveau AA, så det har vi besluttet også skal være minimumskravet her. Efter bedste evne har vi
              undersøgt os selv og rettet til, og vi mener nu, at Theta lever op til niveau AA. Derfor arbejder vi nu på
              at imødekomme de AAA-krav, der er relevante for Theta.
            </p>
            <FeedbackDoor signedIn={signedIn} />
            <p>Nedenfor kan du se de krav, som de tre niveauer indebærer, og hvorvidt vi er i mål.</p>
          </div>
        </Card>

        {LEVELS.map((level) => (
          <LevelTable key={level.id} {...level} />
        ))}

      </article>
    </div>
  );
}

/** A status the page shows: `na` rows are left off it (`LevelTable`). */
type ShownStatus = Exclude<WcagStatus, "na">;

/** Each status in a member's words: met, partly, or not. */
const STATUS_LABEL: Record<ShownStatus, string> = {
  done: "Opfyldt",
  part: "Delvist opfyldt",
  none: "Ikke opfyldt",
};

// The fill is a hint; the word says it (WCAG 1.4.1). In forced colours the
// fill is dropped and the transparent border draws the pill.
const STATUS_PILL: Record<ShownStatus, string> = {
  done: "bg-success-muted text-success-muted-foreground",
  part: "bg-warning-muted text-warning-muted-foreground",
  none: "bg-destructive-muted text-destructive-muted-foreground",
};

/** WCAG 2.1 itself, the source of the levels and of what they ask. */
const WCAG_URL = "https://www.w3.org/TR/WCAG21/#abstract";

function WcagLink() {
  return (
    <a href={WCAG_URL} className="text-primary underline">
      WCAG 2.1
    </a>
  );
}

const LEVELS = [
  { id: "a", title: "Niveau A", sub: "Det grundlæggende. Fx har billeder en beskrivelse, så en skærmlæser kan læse dem op, og alt kan bruges med tastatur.", rows: LEVEL_A },
  { id: "aa", title: "Niveau AA", sub: "Fx står tekst tydeligt frem, og siden kan forstørres, uden at noget går i stykker.", rows: LEVEL_AA },
  { id: "aaa", title: "Niveau AAA", sub: "Det ekstra. Fx endnu stærkere kontrast og større knapper, der er lettere at ramme. Ikke alt kan nås for alt indhold.", rows: LEVEL_AAA },
];

function StatusPill({ status }: { status: ShownStatus }) {
  return (
    <span
      className={cn(
        "inline-block rounded-full border border-transparent px-2 py-0.5 text-xs font-semibold whitespace-nowrap forced-colors:border-[CanvasText]",
        STATUS_PILL[status],
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

/** One level's card: its heading, how many are met, and a row per success criterion. */
function LevelTable({ id, title, sub, rows: all }: { id: string; title: string; sub: React.ReactNode; rows: WcagRow[] }) {
  // A criterion about something Theta doesn't have (live video, shaking the phone,
  // Theta's own videos) isn't shown, nor counted (Thea, 2026-11-27).
  const rows = all.filter((row): row is WcagRow & { status: ShownStatus } => row.status !== "na");
  const met = rows.filter((row) => row.status === "done").length;
  const headingId = `niveau-${id}`;
  return (
    <section aria-labelledby={headingId} className="bg-surface rounded-card border border-border p-6">
      <h2 id={headingId} className="text-lg font-bold text-foreground">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{sub}</p>
      <p className="mt-2 text-sm font-semibold text-foreground">
        {met} af {rows.length} opfyldt
      </p>
      <table aria-labelledby={headingId} className="mt-4 w-full text-left text-sm text-foreground">
        <thead>
          <tr className="border-b border-border-strong text-xs text-muted-foreground">
            <th scope="col" className="py-2 pr-3 font-semibold">Nr.</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Beskrivelse</th>
            <th scope="col" className="py-2 font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.crit} className="border-b border-border last:border-b-0 align-top">
              <th scope="row" className="py-3 pr-3 font-semibold whitespace-nowrap tabular-nums">{row.crit}</th>
              {/* Long Danish words break inside the narrow column, never past it (lang="da" hyphenates). */}
              <td className="py-3 pr-3 break-words hyphens-auto">
                <span className="block font-semibold">{row.name}</span>
                <span className="block mt-0.5 text-muted-foreground leading-relaxed">{row.description}</span>
              </td>
              <td className="py-3">
                <StatusPill status={row.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
