import type { ReactNode } from "react";
import { defineMessages } from "../core";
import { tallySentence, type Category, type CategoryCounts } from "../../changelogCategories";

const TALLY_WORD_EN: Record<Category, string> = { tilfoejet: "added", aendret: "changed", fikset: "fixed" };
/** kl `unknown`, which `builtAt` turns into its own sentence ("Ilisimaneqanngitsumik sanaaq"). */
const KL_UNKNOWN = "ilisimaneqanngitsoq";

/**
 * `/om` — the page chrome, the about text and the roadmap — and the root
 * share image's tagline. The changelog LINES are content and stay Danish.
 */
export default defineMessages({
  da: {
    tagline: "Find dit fællesskab",

    /** The tab title, as the page's heading (OSO-1339). */
    title: "Om Theta",
    description: "Hvad Theta er, og hvad der er lavet om på det seneste.",
    heading: "Om Theta",
    subheading: "Et nyt socialt fællesskab",
    intro1:
      "Theta er en platform bygget til fællesskaber. Vi tror på at meningsfulde samtaler opstår i trygge rammer, hvor mennesker samles om fælles interesser.",
    intro2:
      "Opret grupper, del indhold, og find dit fællesskab. Theta skal kunne bruges af alle, giver dig kontrol over dit privatliv og dine data, og sætter fællesskabet i centrum.",
    /** Both Danish-only pages in one sentence (OSO-1339): the accessibility statement and the privacy policy. */
    pagesNote: (statement: (text: string) => ReactNode, policy: (text: string) => ReactNode): ReactNode => (
      <>
        Læs om vores arbejde med {statement("tilgængelighed")} og se hvordan vi behandler dine oplysninger i vores{" "}
        {policy("privatlivspolitik")}
        .
      </>
    ),
    news: "Nyheder",
    newsIntro: "Seneste ændringer på platformen",
    /** Shown on the English page only: the lines below it are not translated. */
    changelogInDanish: "",
    dayHeading: (day: number, month: string, year: number) => `${day}. ${month} ${year}`,
    category: (c: Category) => ({ tilfoejet: "Tilføjet", aendret: "Ændret", fikset: "Fikset" })[c],
    /** "3 ting tilføjet, 2 ting ændret og 4 ting fikset" */
    tally: (counts: CategoryCounts) => tallySentence(counts),
    /** Folds open every day older than the newest few. */
    showOlder: (days: number) => `Vis ældre ændringer (${days} ${days === 1 ? "dag" : "dage"})`,
    hideOlder: "Skjul ældre ændringer",
    unknown: "ukendt",
    builtAt: (when: string) => `Bygget ${when}`,

    /** The roadmap card's heading (OSO-1339). */
    roadmapHeading: "Det arbejder vi på",
    roadmapIntro: "Hvad vi arbejder på",
    roadmapMitidTitle: "MitID-integration",
    roadmapMitid: "Sikker verificering af brugere via MitID for at styrke tilliden i fællesskabet.",
    roadmapModerationTitle: "Moderationsværktøjer",
    roadmapModeration: "En komplet pipeline til moderation af indhold og håndtering af rapporteringer.",
    roadmapRolesTitle: "Admin-roller og funktioner",
    roadmapRoles: "Udvidede roller og tilladelser for gruppeadministratorer og moderatorer.",
    roadmapAnonymousTitle: "Anonym posting",
    roadmapAnonymous: "Mulighed for at dele tanker anonymt i grupper der understøtter det.",
    roadmapSearchTitle: "Bedre søgning",
    roadmapSearch: "Forbedret søgefunktionalitet på tværs af grupper, opslag og medlemmer.",
    roadmapDiscoveryTitle: "Bedre discovery",
    roadmapDiscovery: "Smartere anbefalinger og opdagelse af nye grupper baseret på interesser og aktivitet.",
    roadmapComposerTitle: "Bedre oprettelsesdialog",
    roadmapComposer: "En mere intuitiv og fleksibel oplevelse ved oprettelse af nye opslag.",
    roadmapExportTitle: "Eksport af data",
    roadmapExport: "Mulighed for at hente og eksportere dine egne data fra platformen.",
    roadmapAiTitle: "Brugbar AI",
    roadmapAi:
      "Sammen med forskningsenheden Center for AI i Samfundet (CAISA) undersøger vi hvordan man kan bygge AI systemer der faktisk understøtter digitale fællesskaber uden at gå på kompromis med datasikkerhed eller social sammenhængskraft.",
  },
  en: {
    tagline: "Find your community",

    title: "About Theta",
    description: "What Theta is, and what has changed lately.",
    heading: "About Theta",
    subheading: "A new social community",
    intro1:
      "Theta is a platform built for communities. We believe meaningful conversations happen in safe spaces, where people come together around shared interests.",
    intro2:
      "Create groups, share content and find your community. Theta aims to be accessible to everyone, gives you control over your privacy and your data, and puts the community at the centre.",
    pagesNote: (statement, policy) => (
      <>
        Read about our work on {statement("accessibility")} (in Danish) and see how we handle your information in our{" "}
        {policy("privacy policy")}
        .
      </>
    ),
    news: "News",
    newsIntro: "Latest changes to the platform",
    changelogInDanish: "The changelog is written in Danish.",
    dayHeading: (day, month, year) => `${day} ${month} ${year}`,
    category: (c) => ({ tilfoejet: "Added", aendret: "Changed", fikset: "Fixed" })[c],
    tally: (counts) => {
      const parts = (Object.keys(TALLY_WORD_EN) as Category[])
        .filter((c) => counts[c] > 0)
        .map((c) => `${counts[c]} ${TALLY_WORD_EN[c]}`);
      if (parts.length <= 1) return parts[0] ?? "";
      return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
    },
    showOlder: (days) => `Show older changes (${days} ${days === 1 ? "day" : "days"})`,
    hideOlder: "Hide older changes",
    unknown: "unknown",
    builtAt: (when) => `Built ${when}`,

    roadmapHeading: "Roadmap",
    roadmapIntro: "What we're working on",
    roadmapMitidTitle: "MitID integration",
    roadmapMitid: "Secure verification of members with MitID, to strengthen trust in the community.",
    roadmapModerationTitle: "Moderation tools",
    roadmapModeration: "A complete pipeline for moderating content and handling reports.",
    roadmapRolesTitle: "Admin roles and features",
    roadmapRoles: "More roles and permissions for group admins and moderators.",
    roadmapAnonymousTitle: "Anonymous posting",
    roadmapAnonymous: "Share your thoughts anonymously in groups that allow it.",
    roadmapSearchTitle: "Better search",
    roadmapSearch: "Improved search across groups, posts and members.",
    roadmapDiscoveryTitle: "Better discovery",
    roadmapDiscovery: "Smarter recommendations and discovery of new groups based on interests and activity.",
    roadmapComposerTitle: "Better post composer",
    roadmapComposer: "A more intuitive and flexible experience when creating new posts.",
    roadmapExportTitle: "Data export",
    roadmapExport: "Download and export your own data from the platform.",
    roadmapAiTitle: "Useful AI",
    roadmapAi:
      "Together with the research unit Center for AI i Samfundet (CAISA), we're exploring how to build AI systems that genuinely support digital communities without compromising data security or social cohesion.",
  },
  kl: {
    tagline: "Peqataaffigerusutat nassaariuk",

    title: "Theta pillugu",
    description: "Theta suua kingullertigullu suut allanngortinneqarpat",
    heading: "Theta pillugu",
    subheading: "Peqatigiinneq nutaaq",
    intro1:
      "Theta peqatigiinnernut sanaajuvoq. Isumaqarpugut oqaloqatigiinnerit isumallit avatangiisini ernumaffiunngitsuni pilersartut, inuit soqutigisatik aallullugit katersuuffigisaanni.",
    // Unreviewed Greenlandic (2026-11-18, OSO-1339): "Theta tamanit
    // atorneqarsinnaassaaq" for "Theta skal kunne bruges af alle", from the
    // accessibility note's *atorneqarsinnaanersoq*, as its own sentence.
    intro2:
      "Eqimattanik pilersitsigit, imarisat siammakkit peqatigiiffissannillu nassaarit. Theta tamanit atorneqarsinnaassaaq, namminermut paasissutissatit paasissutissallu ilinnut tunngasut nammineq aqussinnaavatit, peqatigiinnerlu qitiutinneqarpoq.",
    // Unreviewed Greenlandic (2026-11-18, OSO-1339): the two sentences that
    // were here, unchanged, in the one paragraph; the pages are Danish only,
    // which the links' own Danish words say.
    pagesNote: (statement, policy) => (
      <>
        Theta qanoq atorneqarsinnaanersoq pillugu atuakkit: {statement("tilgængelighed")} (qallunaatut). Paasissutissat ilinnut tunngasut qanoq suliarisarnerivut{" "}
        {policy("namminermut paasissutissat pillugit politikkitsinni")}
        {" "}atuakkit.
      </>
    ),
    news: "Nutaarsiassat",
    newsIntro: "Allannguutit kingulliit",
    changelogInDanish: "Allannguutit qallunaatut allassimapput.",
    dayHeading: (day, month, year) => `${day}. ${month} ${year}`,
    category: (c) => ({ tilfoejet: "Ilanngussat", aendret: "Allanngortitat", fikset: "Aaqqitat" })[c],
    tally: (counts) => {
      const word: Record<Category, [string, string]> = {
        tilfoejet: ["ilanngussaq", "ilanngussat"],
        aendret: ["allanngortitaq", "allanngortitat"],
        fikset: ["aaqqitaq", "aaqqitat"],
      };
      const parts = (Object.keys(word) as Category[])
        .filter((c) => counts[c] > 0)
        .map((c) => `${word[c][counts[c] === 1 ? 0 : 1]} ${counts[c]}`);
      if (parts.length <= 1) return parts[0] ?? "";
      return `${parts.slice(0, -1).join(", ")} aamma ${parts[parts.length - 1]}`;
    },
    showOlder: (days) => `Allannguutit pisoqaanerusut takukkit (${days === 1 ? "ulloq 1" : `ullut ${days}`})`,
    hideOlder: "Allannguutit pisoqaanerit toqqukkit",
    unknown: KL_UNKNOWN,
    builtAt: (when) => (when === KL_UNKNOWN ? "Ilisimaneqanngitsumik sanaaq" : `${when} sananeqarpoq`),

    roadmapHeading: "Suliarisagut",
    roadmapIntro: "Suliarisagut",
    roadmapMitidTitle: "MitID-ip ilanngunnera",
    roadmapMitid: "Peqatigiinnermi tatigeqatigiinneruneq pilersinniarlugu MitID atorlugu isumannaatsumik uppernarsaaneq.",
    roadmapModerationTitle: "Nakkutilliinermut atortut",
    roadmapModeration: "Imarisanik sulianillu nakkutilliineq tamakkiisoq.",
    roadmapRolesTitle: "Aqutsisut atuuffii atuuffissaallu",
    roadmapRoles: "Eqimattat aqutsisuinut nakkutilliisuinullu atuuffiit akuersissutillu annertunerusut.",
    roadmapAnonymousTitle: "Ilisaritinnani allagarsiussineq",
    roadmapAnonymous: "Kinaaneq nalunaarnagu eqimattani eqqarsaatersuutik ikorfartuinissamut periarfissaq.",
    roadmapSearchTitle: "Ujaasineq pitsaanerusoq",
    roadmapSearch: "Eqimattani, allagarsiussani ilaasortanilu ujaasineq pitsanngorsagaq.",
    roadmapDiscoveryTitle: "Nassaarniarneq pitsaanerusoq",
    roadmapDiscovery: "Soqutigisat aallutallu tunngavigalugit torrannerusunik innersuussutinik paasisanillu eqimattani nutaani nassaarneq.",
    roadmapComposerTitle: "Pilersitsiniarneq pitsaanerusoq",
    roadmapComposer: "Nalunaarutinik nutaanik misikkannerisunik nikerarnerusunillu pilersitsineq.",
    roadmapExportTitle: "Paasissutissanik nassitsineq",
    roadmapExport: "Paasissutissanik nammineq pigisannik aallernissamut avammullu nuussinissamut periarfissaq.",
    roadmapAiTitle: "AI atoruminartoq",
    roadmapAi:
      "Ilisimatusarfik Center for AI i Samfundet (CAISA) suleqatigalugu misissuivugut paasissutissat isumannaatsuunissaat inuiaqatigiillu ataqatigiinnerat annaagit AI-mik ingerlatsiviit digitalikkut peqatigiinnernik piviusunik tapersersuisut qanoq pilersinneqarsinnaanersut.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "intro2", "pagesNote", "roadmapHeading",
  ],
});
