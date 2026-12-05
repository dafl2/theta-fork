/**
 * THE MARK BEFORE A BOX'S HEADING on /om (OSO-1684): Theta's own mark for the
 * platform, Os & Data's for the project (their vector flower with the lines drawn thicker, as the original's are hairlines at this size), an open book for the questions, each
 * in a tinted square of its own colour: green, violet, blue; in Windows
 * high contrast the square is an outline and the mark the text colour.
 *
 * The two logos are pictures used as a MASK over the text colour, so they
 * take the square's colour in every theme, as `ThetaMark` does in forced
 * colours. Decoration: the heading beside it says what the box is.
 */
const TONE = {
  green: "bg-success-muted text-accent",
  violet: "bg-primary-muted text-primary-muted-foreground",
  blue: "bg-info-muted text-info-muted-foreground",
};

export function SectionIcon({
  mark,
  tone,
}: {
  mark: "theta" | "osogdata" | "book";
  tone: keyof typeof TONE;
}) {
  return (
    <span
      aria-hidden
      className={`flex size-10 shrink-0 items-center justify-center rounded-[10px] high-contrast:border high-contrast:border-foreground forced-colors:border forced-colors:border-[color:CanvasText] ${TONE[tone]}`}
    >
      {mark === "book" ? (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2 5.5C4.5 4 8 4 12 6c4-2 7.5-2 10-.5V19c-2.5-1.5-6-1.5-10 .5-4-2-7.5-2-10-.5zM12 6v13.5" />
        </svg>
      ) : (
        <span
          className={`block bg-current forced-colors:forced-color-adjust-none forced-colors:bg-[color:CanvasText] ${
            mark === "theta"
              ? "size-[22px] [mask:url(/favicon.png)_center/contain_no-repeat]"
              : "size-8 [mask:url(/os-og-data.svg)_center/contain_no-repeat]"
          }`}
        />
      )}
    </span>
  );
}
