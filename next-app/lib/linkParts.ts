/**
 * A text with its links' words [in brackets], as a message writes them, cut
 * into its pieces: plain text, and the links' words with which link they are
 * (0 for the first bracket, 1 for the next…). The web and Native both draw a
 * sentence with a link inside it from this, so each language puts the link
 * where its word order wants it.
 */
export function linkParts(text: string): { text: string; link: number | null }[] {
  const parts: { text: string; link: number | null }[] = [];
  let link = 0;
  for (const [i, piece] of text.split(/\[([^\]]*)\]/).entries()) {
    if (i % 2 === 1) parts.push({ text: piece, link: link++ });
    else if (piece) parts.push({ text: piece, link: null });
  }
  return parts;
}
