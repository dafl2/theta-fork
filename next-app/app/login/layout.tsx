import { languageToOffer } from "@/lib/i18n/server";
import { LanguageQuestion } from "./LanguageQuestion";

/**
 * THE SIGN-IN AND SIGN-UP PAGES ASK FIRST (OSO-1605): a signed-out browser
 * whose first language is not Danish, with no language chosen yet, gets the
 * language question as a small card over the page (`LanguageQuestion` says
 * which pages). Decided here, on the server, from the request, so the card
 * comes with the page's first paint. Also the layout of
 * `/invitationer` and `/opret-faellesskab`, which re-export it.
 */
export default async function LanguageQuestionLayout({ children }: { children: React.ReactNode }) {
  const other = await languageToOffer();
  return <LanguageQuestion other={other}>{children}</LanguageQuestion>;
}
