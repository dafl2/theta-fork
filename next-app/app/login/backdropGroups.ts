/**
 * THE GROUPS WHOSE NAMES THE SIGN-IN SCREENS' BACKGROUND SPELLS OUT
 * (`GroupNamesBackdrop`). Edit this list to change them: one name per entry,
 * written exactly as it should appear. A name listed twice is shown as one.
 *
 * They are content, not UI text, so this file is in `i18nIgnoreFiles` and the
 * names stay in the language the group is named in.
 */
export const BACKDROP_GROUPS: readonly string[] = [
  "Vi med den ledeste gigt – leddegigten!",
  "Marine hjemmeværnet",
  "Lystfiskergruppen for handicappede og hjælpere i Danmark",
  "Find en veninde Nordjylland #dueraldrigalene",
  "Frirum for psykisk sårbare",
  "Sundhedsvæsenet skal også indebære tandbehandling",
  "Barnepige og reservebedste netværk",
  "CS:GO Team Finder Danmark",
  "Pige snak 13+",
  "Anbringelse af børn uden for hjemmet – juridisk set",
  "Pårørende mod spiseforstyrrelser",
  "Debatgruppe for dansk internationale familier",
  "Frivillige i Ungdommens Røde Kors",
  "Dating / Venskab for førtidspensionister og andre interesserede",
  "Konfirmationskørsel for udsatte (GRATIS)",
  '"KALAK" ALT OM GRØNLAND OG ALT FRA GRØNLAND',
  "Vandre med andre",
  "Ammenetværk for børn 0-2 år",
  "Alle os med hund(e) & Humor",
  "Stoffri mennesker i Danmark",
  "Unge Iværksættere",
  "Kunstnere i Danmark",
  "Ragdoll killinger med stamtavle",
  "Ragdoll/hellig birma uden stamtavle",
  "Av mit hårtab",
  "MC Bagsæde",
  "Tykke mænd på fede cykler",
  "Vis mig dit jagttårn",
  "Nordlysvarsel i Danmark",
  "Airfryer for begyndere",
  "Gør-Det-Selv-Kvinder, hus og haveprojekter",
  "Pizza - ren nørderi",
  "Dagens Fugl",
  "Moneypenny - Kvinder som investerer",
  "Hyggefis",
  "Sprogbøffer & sprogjuveler",
  "Plastik Fantastisk - kosmetiske behandlinger, skønhed, etc.",
  "Knep mig det er billigt! Sådan lever du billigt i Kbh.",
  "Svampeliv",
  "Skal vi bytte hus nogle dage og få en billig ferie",
  "Sjove skilte",
  "Dadjokes og andre Platheder",
  "Os, der elsker katte",
  "CurlyGirl DK (Co-wash/balsamvask - Original Danish Group - Girls And Guys)",
  "SKIferie - for alle os der elsker ski og ferie :)",
  "Spis naturen - sanke mad",
  "Humor (næsten) UDEN grænser!",
  "WEBERKLUBBEN.DK",
  "Jeg Sender Live! Danmarks Største Livestream Gruppe - Send Live & Se Live",
  "Arkæologiske nyheder - Fund og Fortid",
  "Store og gamle træer i Danmark",
  "Insekter og Smådyr - Entomologisk Fællesskab",
  "Grimme kajkager - GRUPPEN",
  "Hundevenlige spisesteder i Danmark (indendørs)",
  "Salg, Bytte og Køb I Region Hovedstaden (minus Bornholm)",
  "Be Yourself #Girls",
  "Alle Os Med Robotplæneklipper",
];

/** No name comes back within this many names of itself. */
export const REPEAT_GAP = 3;

/**
 * An endless random stream of `names` in which a name never reappears within
 * the next `gap` names. With fewer than `gap + 1` distinct names that cannot
 * hold, and the stream keeps as far apart as the list allows (two names
 * alternate).
 */
export function groupStream(
  names: readonly string[],
  gap = REPEAT_GAP,
  random: () => number = Math.random,
): () => string {
  const distinct = [...new Set(names)];
  const keep = Math.min(gap, distinct.length - 1);
  const recent: number[] = [];
  return () => {
    const pool = distinct.map((_, i) => i).filter((i) => !recent.includes(i));
    const pick = pool[Math.floor(random() * pool.length)];
    if (pick === undefined) return "";
    recent.push(pick);
    if (recent.length > keep) recent.shift();
    return distinct[pick];
  };
}

/**
 * `rows` lines of at least `cols` characters, filled from one `groupStream`:
 * each line starts on a fresh name and its last name runs past the edge.
 */
export function layoutLines(
  names: readonly string[],
  cols: number,
  rows: number,
  random: () => number = Math.random,
): string[] {
  const clean = names.map(withoutEmoji).filter((n) => n.length > 0);
  if (clean.length === 0) return Array.from({ length: rows }, () => "");
  const next = groupStream(clean, REPEAT_GAP, random);
  return Array.from({ length: rows }, () => {
    let line = "";
    while (line.length < cols) line += (line ? " · " : "") + next();
    return line;
  });
}

/**
 * A name without its emoji: the field draws one UTF-16 unit per cell, so an
 * emoji would come out as two broken halves.
 */
export function withoutEmoji(name: string): string {
  return name
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
