/**
 * The fake world `pnpm db:seed` builds: who exists, which groups, what was
 * posted. Edit freely — `seed.ts` only reads this file. Everything is made up;
 * no name or address belongs to a real member.
 *
 * `ago` is hours before the moment the script runs, so the feed always looks
 * recent. A body may name a person as `@{key}`; the script turns that into the
 * `@[id]` mention the app expects.
 */

export const PASSWORD = "theta-test-1234";

export const USERS = {
  mette: { first: "Mette", last: "Jensen", email: "mette@theta.test" },
  jens: { first: "Jens", last: "Nielsen", email: "jens@theta.test" },
  anne: { first: "Anne", last: "Larsen", email: "anne@theta.test" },
  ole: { first: "Ole", last: "Pedersen", email: "ole@theta.test" },
  soeren: { first: "Søren", last: "Madsen", email: "soeren@theta.test" },
  /** Site admin — a digital volunteer — so /admin has someone to show. */
  karin: { first: "Karin", last: "Holm", email: "karin@theta.test", admin: true },
} as const;

export type UserKey = keyof typeof USERS;

export interface GroupSeed {
  name: string;
  description: string;
  privacy: "public_group" | "private_group" | "secret_group";
  creator: UserKey;
  /** Sub-group of another group in this list (its key). */
  parent?: string;
  members: UserKey[];
}

export const GROUPS: Record<string, GroupSeed> = {
  have: {
    name: "Haveklubben Østerbro",
    description:
      "Vi dyrker grøntsager, bytter stiklinger og hjælper hinanden med bedene i fælleshaven bag Sankt Kjelds Plads.",
    privacy: "public_group",
    creator: "mette",
    members: ["jens", "anne", "ole", "soeren"],
  },
  bestyrelse: {
    name: "Bestyrelsen",
    description: "Bestyrelsens arbejdsrum: referater, budget og beslutninger.",
    privacy: "private_group",
    creator: "mette",
    parent: "have",
    members: ["jens"],
  },
  strik: {
    name: "Strikkecafé i Aarhus",
    description: "Hver tirsdag på biblioteket. Alle niveauer er velkomne — tag dit eget garn med.",
    privacy: "public_group",
    creator: "anne",
    members: ["mette", "karin"],
  },
  loeb: {
    name: "Løbeklubben Valby",
    description: "Rolige ture i Valbyparken og rundt om Damhussøen. Vi venter på hinanden.",
    privacy: "public_group",
    creator: "ole",
    members: ["mette", "jens", "soeren"],
  },
  sommerfest: {
    name: "Planlægning af sommerfesten",
    description: "Hemmelig gruppe — festen skal være en overraskelse for resten af klubben.",
    privacy: "secret_group",
    creator: "karin",
    members: ["mette"],
  },
  frivillige: {
    name: "Digitale frivillige",
    description: "Vi hjælper medlemmerne i gang med Theta. Spørgsmål og erfaringer deles her.",
    privacy: "private_group",
    creator: "karin",
    members: ["mette", "soeren"],
  },
  fugle: {
    name: "Fuglekiggere på Amager",
    description: "Ture på Vestamager og i Kalvebod Fælled. Kikkert kan lånes.",
    privacy: "public_group",
    creator: "soeren",
    members: ["ole"],
  },
};

export interface CommentSeed {
  author: UserKey;
  body: string;
  ago: number;
  reactions?: [UserKey, string][];
  replies?: CommentSeed[];
}

export interface PostSeed {
  group: string;
  author: UserKey;
  ago: number;
  title?: string;
  body: string;
  poll?: { name: string; options: string[] };
  reactions?: [UserKey, string][];
  comments?: CommentSeed[];
}

export const POSTS: PostSeed[] = [
  {
    group: "have",
    author: "mette",
    ago: 3,
    title: "Arbejdsdag i haven",
    body:
      "Hej alle sammen! Foråret er på vej, og bedene trænger til en kærlig hånd.\n\n" +
      "Vi mødes ved redskabsskuret og tager det i tre hold:\n\n" +
      "- Lugning af krydderurtebedet\n- Beskæring af æbletræerne\n- Oprydning i kompostbunkerne\n\n" +
      "Der er kaffe og kage bagefter. Stem på datoen herunder.",
    poll: { name: "Hvilken dag passer dig?", options: ["Lørdag d. 12.", "Søndag d. 13.", "Lørdag d. 19."] },
    reactions: [["jens", "👍"], ["anne", "👍"], ["ole", "❤️"], ["soeren", "🌱"]],
    comments: [
      {
        author: "jens",
        body: "Jeg tager gerne æbletræerne. Har nogen en ordentlig grensaks?",
        ago: 2.5,
        reactions: [["mette", "👍"]],
        replies: [{ author: "ole", body: "Jeg har en, du kan låne. Den ligger i skuret.", ago: 2 }],
      },
      { author: "anne", body: "Jeg kan desværre kun om søndagen, men så kommer jeg med kage 🍰", ago: 1 },
    ],
  },
  {
    group: "have",
    author: "soeren",
    ago: 20,
    body: "Nogen der vil bytte squashplanter for tomatplanter? Jeg har sået alt for mange 😅",
    reactions: [["mette", "😂"], ["anne", "😂"]],
    comments: [{ author: "mette", body: "Ja tak! Jeg har tre ekstra tomater af sorten Gardener's Delight.", ago: 18 }],
  },
  {
    group: "have",
    author: "ole",
    ago: 70,
    title: "Fællesspisningsarrangementet i juni",
    body:
      "Vi gentager succesen fra sidste år med fællesspisning i haven. " +
      "Alle tager en ret med, og vi sørger for borde, bænke og lys. " +
      "Skriv hvis du vil hjælpe med opstilling — @{mette} har allerede sagt ja til at stå for musikken.",
    reactions: [["mette", "🎉"], ["jens", "🎉"], ["anne", "❤️"]],
  },
  {
    group: "bestyrelse",
    author: "mette",
    ago: 30,
    title: "Referat fra bestyrelsesmødet",
    body:
      "Kort referat:\n\n1. Budgettet for næste år er godkendt.\n2. Vi søger kommunen om et nyt redskabsskur.\n" +
      "3. Næste møde er den første mandag i måneden.\n\nSig til, hvis I har rettelser.",
    comments: [{ author: "jens", body: "Tak for referatet. Ingen rettelser herfra.", ago: 28 }],
  },
  {
    group: "strik",
    author: "anne",
    ago: 8,
    body:
      "Se lige den hue, Karin strikkede færdig i går! Mønsteret hedder \"Bølgen\" og er gratis — " +
      "jeg tager en udskrift med på tirsdag.",
    reactions: [["mette", "😍"], ["karin", "❤️"]],
    comments: [
      { author: "karin", body: "Tak! Den tog kun tre aftener 🧶", ago: 7 },
      { author: "mette", body: "Den er så fin. Jeg vil gerne have en kopi af mønsteret.", ago: 6 },
    ],
  },
  {
    group: "strik",
    author: "mette",
    ago: 50,
    body: "Er der nogen, der kan hjælpe mig med at samle masker op langs kanten? Jeg får altid huller.",
    comments: [
      {
        author: "anne",
        body: "Det viser jeg dig gerne på tirsdag. Tricket er at tage maskerne et halvt led inde.",
        ago: 48,
      },
    ],
  },
  {
    group: "loeb",
    author: "ole",
    ago: 12,
    body: "Godt løbet i morges, alle sammen! 7 km i regnvejr — I er seje. 💪",
    reactions: [["mette", "💪"], ["jens", "💪"], ["soeren", "👍"]],
    comments: [{ author: "jens", body: "Mine sko er stadig ikke tørre 😄", ago: 11 }],
  },
  {
    group: "sommerfest",
    author: "karin",
    ago: 40,
    title: "Hvem tager sig af hvad?",
    body: "Vi skal finde ud af telt, mad og pynt. Skriv i kommentarerne, hvad du kan tage dig af.",
    comments: [{ author: "mette", body: "Jeg tager pynten og laver en playliste.", ago: 39 }],
  },
  {
    group: "frivillige",
    author: "karin",
    ago: 26,
    body:
      "Husk: når et medlem ringer og ikke kan logge ind, så spørg først, om de har opdateret appen. " +
      "Det løser problemet i ni ud af ti tilfælde.",
    reactions: [["soeren", "👍"], ["mette", "👍"]],
  },
  {
    group: "fugle",
    author: "soeren",
    ago: 90,
    title: "Tur til Kalvebod Fælled",
    body: "Vi så både rørhøg og skeheje på søndagens tur. Næste tur bliver i maj — følg med her.",
    reactions: [["ole", "🐦"]],
  },
];

export interface EventSeed {
  group: string;
  creator: UserKey;
  title: string;
  description: string;
  location: string;
  /** Days from today, and the local (Copenhagen) start hour. */
  inDays: number;
  hour: number;
  durationHours: number;
  rsvps: [UserKey, "going" | "interested" | "not_going"][];
}

export const EVENTS: EventSeed[] = [
  {
    group: "loeb",
    creator: "ole",
    title: "Fælles løbetur rundt om Damhussøen",
    description: "Vi løber i roligt tempo, ca. 5 km. Mødested ved Damhuskroen.",
    location: "Damhuskroen, Roskildevej 339, 2610 Rødovre",
    inDays: 4,
    hour: 10,
    durationHours: 1.5,
    rsvps: [["mette", "going"], ["jens", "interested"], ["soeren", "going"]],
  },
  {
    group: "strik",
    creator: "anne",
    title: "Strik og kaffe",
    description: "Vores faste tirsdagsaften. Kaffen er gratis, kagen koster 10 kr.",
    location: "Dokk1, Hack Kampmanns Plads 2, 8000 Aarhus C",
    inDays: 8,
    hour: 19,
    durationHours: 2,
    rsvps: [["mette", "going"], ["karin", "going"]],
  },
];

export interface ConversationSeed {
  from: UserKey;
  to: UserKey[];
  messages: [UserKey, string][];
}

export const CONVERSATIONS: ConversationSeed[] = [
  {
    from: "jens",
    to: ["mette"],
    messages: [
      ["jens", "Hej Mette! Har du stadig den ekstra spade, du talte om?"],
      ["mette", "Ja, den står i min opgang. Du kan hente den i aften."],
      ["jens", "Super, tak! Jeg kommer forbi ved 19-tiden."],
    ],
  },
  {
    from: "karin",
    to: ["mette", "soeren"],
    messages: [
      ["karin", "Kan I begge være med til introduktionen for nye frivillige på torsdag?"],
      ["soeren", "Ja, jeg er der."],
    ],
  },
];
