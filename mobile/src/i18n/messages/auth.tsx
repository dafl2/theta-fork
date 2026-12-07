import type { ReactNode } from "react";

import type { LoginError, SignedOutNotice } from "../../auth/AuthProvider";
import { defineMessages } from "../core";

export default defineMessages({
  da: {
    email: "E-mail",
    password: "Adgangskode",
    forgotPassword: "Jeg har glemt min adgangskode",
    signingIn: "Logger ind...",
    signIn: "Log ind",
    privacyPolicy: "Privatlivspolitik",
    // THE FRONT DOOR (Figma "Theta — Opslagskort", App, 2026-11-27): the
    // welcome screen, its pitch (the web's, src next-app auth.tsx) and the cards.
    pitchHeadline: "Et demokratisk ejet,\nnon-profit alternativ til eksisterende sociale medier",
    pitchOwned:
      "Theta bygges af kooperativet Os & Data. Det hostes hos DTU Computerome i Danmark, finansieres af danske fonde og ejes demokratisk af danske civilsamfundsorganisationer.",
    pitchFeatures:
      "På Theta kan vi lave grupper og begivenheder og skrive sammen, ligesom på Facebook, Messenger, WhatsApp eller Signal.",
    pitchFeedback:
      "Vi er stadig i gang med at udvikle Theta og vil sætte pris på, at du fortæller os hvad der virker og ikke virker.",
    /** The slider's place, for a screen reader: "1 af 3". */
    pitchPoint: (n: number, of: number) => `${n} af ${of}`,
    createAccount: "Opret konto",
    signInHeading: "Log ind på Theta",
    sendCode: "Få tilsendt engangskode",
    askCodeIntro: "Angiv din email, så sender vi en kode du kan bruge til at logge ind med.",
    continueLabel: "Fortsæt",
    enterCode: "Indtast kode",
    loginCodeSent: (email: ReactNode): ReactNode => (
      <>Hvis der findes en konto med den adresse, har vi sendt en mail til {email} med en seks-cifret kode.</>
    ),
    noMail: "Har du ikke modtaget en mail?",
    close: "Luk",
    back: "Tilbage",
    signupIntro: "Opret en konto for at komme med. Du vælger selv, hvilke grupper du vil være med i.",
    firstNames: "Fornavn(e)",
    lastNames: "Efternavn(e)",
    realNameHint: "Vi anbefaler at du bruger dit rigtige navn",
    newPasswordLabel: "Adgangskode (mindst 10 tegn)",
    passwordTooShort: "Adgangskoden skal være mindst 10 tegn.",
    creatingAccount: "Opretter konto...",
    privacyNote: (policy: (text: string) => ReactNode, terms: (text: string) => ReactNode): ReactNode => (
      <>Når du opretter en konto, accepterer du vores {terms("vilkår for brug")}, og vi behandler dine oplysninger som beskrevet i vores {policy("privatlivspolitik")}.</>
    ),
    signupCodeSent: (email: ReactNode): ReactNode => (
      <>Vi har sendt en mail til {email} med en seks-cifret kode. Skriv den her for at gøre din konto færdig.</>
    ),
    // Glemt adgangskode (the web's /login/forgot-password, in its words)
    resetHeading: "Nulstil adgangskode",
    resetIntro: "Indtast din e-mail, så sender vi et link til at nulstille din adgangskode.",
    sendResetLink: "Send nulstillingslink",
    resetSent:
      "Hvis der findes en konto med den oplysning, har vi sendt en e-mail med instruktioner til at nulstille din adgangskode.",
    goToLogin: "Gå til login",
    sending: "Sender...",
    checkEmail: "Tjek din mail",
    invitationHeld: "Du har fået en invitation. Log ind, så åbner den bagefter.",
    invitationNewcomer: "Ny på Theta? Opret din konto via invitationen",
    // A signed-out link to a group, a document, a post or an event (OSO-1257); a public one reads in the browser.
    publicLinkHeld: (kind: "group" | "document" | "post" | "event") =>
      ({
        group: "Du åbnede et link til en gruppe. Log ind, så åbner den bagefter.",
        document: "Du åbnede et link til et dokument. Log ind, så åbner det bagefter.",
        post: "Du åbnede et link til et opslag. Log ind, så åbner det bagefter.",
        event: "Du åbnede et link til en begivenhed. Log ind, så åbner den bagefter.",
      })[kind],
    readInBrowser: "Læs i browseren",
    sendAgain: "Send igen",
    changeEmail: "Brug en anden e-mail",
    codeResent: "Vi har sendt en ny mail.",
    noConnection: "Ingen forbindelse",
    serverUnreachable: "Theta kunne ikke nå serveren. Tjek dit netværk.",
    offlineShowingKept: "Ingen forbindelse — viser det sidst hentede",
    notSavedTitle: "Ikke gemt på telefonen",
    notSavedText: "Du er offline, og det her har appen ikke hentet før. Det kommer frem, når du er online igen.",
    offlineTitle: "Du er offline",
    offlineText: "Du ser det, appen sidst hentede. Nyt kommer frem, når du er online igen.",
    error: (e: LoginError): string =>
      ({
        invalidCredentials: "Login fejlede. Tjek e-mailadresse og adgangskode.",
        invalidCode: "Koden er forkert eller udløbet. Tjek koden og prøv igen. Har du fået flere mails, så brug koden fra den nyeste. Ellers bed om en ny kode, eller log ind med adgangskode.",
        rateLimited: "For mange forsøg. Vent et øjeblik og prøv igen.",
        offline: "Ingen forbindelse. Tjek dit netværk og prøv igen.",
        unknown: "Noget gik galt. Prøv igen.",
      })[e],
    notice: (n: SignedOutNotice): string =>
      ({
        loggedOut: "Du er blevet logget ud. Log ind igen.",
        loginBroken: "Noget gik galt med login. Log ind igen.",
        accountDeleted: "Din konto er slettet.",
        linkRetired: "Dette link virker ikke længere. Log ind med en kode fra din e-mail i stedet.",
      })[n],
  },
  en: {
    email: "Email",
    password: "Password",
    forgotPassword: "I've forgotten my password",
    signingIn: "Signing in…",
    signIn: "Sign in",
    privacyPolicy: "Privacy policy",
    pitchHeadline: "A democratically owned,\nnon-profit alternative to today's social media",
    pitchOwned:
      "Theta is built by the cooperative Os & Data. It's hosted at DTU Computerome in Denmark, funded by Danish foundations and democratically owned by Danish civil society organisations.",
    pitchFeatures: "On Theta we can create groups and events and message each other, just like on Facebook, Messenger, WhatsApp or Signal.",
    pitchFeedback: "We're still building Theta and would love you to tell us what works and what doesn't.",
    pitchPoint: (n, of) => `${n} of ${of}`,
    createAccount: "Create account",
    signInHeading: "Sign in to Theta",
    sendCode: "Email me a one-time code",
    askCodeIntro: "Enter your email and we'll send you a code you can sign in with.",
    continueLabel: "Continue",
    enterCode: "Enter code",
    loginCodeSent: (email) => <>If there's an account with that address, we've sent an email to {email} with a six-digit code.</>,
    noMail: "Didn't get an email?",
    close: "Close",
    back: "Back",
    signupIntro: "Create an account to join in. You choose which groups you want to be part of.",
    firstNames: "First name(s)",
    lastNames: "Last name(s)",
    realNameHint: "We recommend using your real name",
    newPasswordLabel: "Password (at least 10 characters)",
    passwordTooShort: "The password must be at least 10 characters.",
    creatingAccount: "Creating account…",
    privacyNote: (policy, terms) => <>When you create an account, you accept our {terms("terms of use")}, and we process your information as described in our {policy("privacy policy")}.</>,
    signupCodeSent: (email) => <>We've sent an email to {email} with a six-digit code. Enter it here to finish your account.</>,
    resetHeading: "Reset password",
    resetIntro: "Enter your email and we'll send you a link to reset your password.",
    sendResetLink: "Send reset link",
    resetSent: "If there's an account with that address, we've sent you an email with instructions for resetting your password.",
    goToLogin: "Go to sign in",
    sending: "Sending…",
    checkEmail: "Check your email",
    invitationHeld: "You have an invitation. Log in, and it opens afterwards.",
    invitationNewcomer: "New to Theta? Create your account through the invitation",
    publicLinkHeld: (kind) =>
      ({
        group: "You opened a link to a group. Log in, and it opens afterwards.",
        document: "You opened a link to a document. Log in, and it opens afterwards.",
        post: "You opened a link to a post. Log in, and it opens afterwards.",
        event: "You opened a link to an event. Log in, and it opens afterwards.",
      })[kind],
    readInBrowser: "Read in the browser",
    sendAgain: "Send again",
    changeEmail: "Use a different email",
    codeResent: "We've sent a new email.",
    noConnection: "No connection",
    serverUnreachable: "Theta couldn't reach the server. Check your network.",
    offlineShowingKept: "No connection — showing what was last loaded",
    notSavedTitle: "Not saved on this phone",
    notSavedText: "You're offline, and the app hasn't loaded this before. It will appear when you're back online.",
    offlineTitle: "You're offline",
    offlineText: "You're seeing what the app last loaded. New things appear when you're back online.",
    error: (e) =>
      ({
        invalidCredentials: "Sign-in failed. Check your email address and password.",
        invalidCode: "The code is wrong or has expired. Check the code and try again. If you got more than one email, use the code from the newest. Otherwise ask for a new code, or sign in with your password.",
        rateLimited: "Too many attempts. Wait a moment and try again.",
        offline: "No connection. Check your network and try again.",
        unknown: "Something went wrong. Try again.",
      })[e],
    notice: (n) =>
      ({
        loggedOut: "You've been signed out. Sign in again.",
        loginBroken: "Something went wrong with sign-in. Sign in again.",
        accountDeleted: "Your account has been deleted.",
        linkRetired: "This link no longer works. Sign in with a code from your email instead.",
      })[n],
  },
  kl: {
    email: "E-mail",
    password: "Isissutissaq",
    forgotPassword: "Isissutissara puigorpara",
    signingIn: "Isertinneqarputit...",
    signIn: "Iserit",
    sending: "Nassiunneqarpoq...",
    checkEmail: "E-mailit misissukkit",
    invitationHeld: "Qaaqqusaavutit. Iserit, taava kingorna ammassaaq.",
    invitationNewcomer: "Theta-mi nutaajuvit? Qaaqqusissut atorlugu kontomik pilersitsigit",
    // Unreviewed Greenlandic (OSO-1257), logged in docs/i18n/glossary-kl.md.
    publicLinkHeld: (kind) =>
      ({
        group: "Eqimattamut linki ammarpat. Iserit, taava kingorna ammassaaq.",
        document: "Allakkiamut linki ammarpat. Iserit, taava kingorna ammassaaq.",
        post: "Allagarsiussamut linki ammarpat. Iserit, taava kingorna ammassaaq.",
        event: "Pisussamut linki ammarpat. Iserit, taava kingorna ammassaaq.",
      })[kind],
    readInBrowser: "Browserimi atuaruk",
    sendAgain: "Nassiuteqqiguk",
    changeEmail: "E-mail alla atoruk",
    codeResent: "E-mailimik nutaamik nassiussaqarpugut.",
    privacyPolicy: "Namminermut paasissutissat pillugit politikki",
    // Unreviewed Greenlandic (2026-11-27, the app's front door): the web's lines, and the glossary's words.
    pitchHeadline: "Inuiaqatigiinnit piginneqartoq,\niluanaarniutiginngitsoq, inunnut attaveqaatinut pioreersunut taarsiullugu",
    pitchOwned:
      "Theta kooperativimit Os & Data-mit sananeqarpoq. DTU Computerome-mi toqqorneqarpoq, Danmarkimi aningaasaateqarfinnit aningaasalersorneqarpoq aamma Danmarkimi innuttaasut peqatigiiffiinit piginneqarluni.",
    pitchFeatures:
      "Theta-mi eqimattanik pisussanillu pilersitsisinnaavugut allaqatigiissinnaallutalu, soorlu Facebook-imi, Messenger-imi, WhatsApp-imi Signal-imiluunniit.",
    pitchFeedback: "Theta suli ineriartortipparput, suut atuuttut suullu atuutinngitsut oqaluttuarigukkit qujassaagut.",
    pitchPoint: (n, of) => `${n} / ${of}`,
    createAccount: "Kontomik pilersitsigit",
    signInHeading: "Theta-mut iserit",
    sendCode: "Kodi e-mailikkut nassiutiguk",
    askCodeIntro: "E-mailit allaguk, taava kodimik iserfissatut atugassannik nassitsissaagut.",
    continueLabel: "Nangiguk",
    enterCode: "Kodi allaguk",
    loginCodeSent: (email) => <>Najugaq taanna kontoqarfiuppat {email}-mut kodimik kisitsisinik arfinilinnik imalimmik e-mailimik nassiussaqarpugut.</>,
    noMail: "E-mail tigusimanngiliuk?",
    close: "Matujuk",
    back: "Uterit",
    signupIntro: "Peqataaniaruit kontomik pilersitsigit. Eqimattat sorliit peqataaffigerusunnerlugit nammineq aalajangissavat.",
    firstNames: "Ateq (atit)",
    lastNames: "Naggat (naggatit)",
    realNameHint: "Atit ilumoortoq atoqqullugu kajumissaarpatsigit",
    newPasswordLabel: "Isissutissaq (minnerpaamik naqinnerit 10)",
    passwordTooShort: "Isissutissaq minnerpaamik naqinnernik 10-inik imaqassaaq.",
    creatingAccount: "Kontomik pilersitsisoqarpoq…",
    privacyNote: (policy, terms) => <>Kontomik pilersitsiguit {terms("atuinermut piumasaqaatitsinnut")} akuersivutit, paasissutissatillu {policy("namminermut paasissutissat pillugit politikkimi")} allaqqasutut suliarissavavut.</>,
    signupCodeSent: (email) => <>{email}-mut kodimik kisitsisinik arfinilinnik imalimmik e-mailimik nassiussaqarpugut. Kontot naammassiniarlugu maani allaguk.</>,
    resetHeading: "Isissutissaq peeruk",
    resetIntro: "E-mailit allaguk, taava isissutissappit nutarternissaanut linkimik nassitsissaagut.",
    sendResetLink: "Isissutissap nutarternissaanut linki nassiuguk.",
    resetSent: "Konto paasissutissamik imalik pigineqarpat isissutissat nutarterniarlugu ilitsersuummik e-mailikkut nassiussivugut.",
    goToLogin: "Iserfissamukarit",
    noConnection: "Attaveqanngilaq",
    serverUnreachable: "Theta serverimut attaveqarsinnaanngilaq. Internettimut attaveqarnerit misissoruk.",
    // Only the first half of the Danish ("no connection"), until a reviewer words "showing what was last loaded".
    // OSO-1068, from the glossary's words (docs/i18n/glossary-kl.md), not yet read by the reviewer.
    offlineShowingKept: "Attaveqanngilaq — toqqorneqarsimasut takutinneqarput",
    notSavedTitle: "Oqarasuaammi matumani toqqorneqanngilaq",
    notSavedText: "Attaveqanngilaq, una suli aaneqanngilaq. Takutinneqassaaq attaveqaqqikkuit.",
    offlineTitle: "Attaveqanngilaq",
    offlineText: "Toqqorneqarsimasut takutinneqarput. Nutaat takutinneqassapput attaveqaqqikkuit.",
    error: (e) =>
      ({
        invalidCredentials: "Iserneq ajutoorpoq. E-mailip adressia isissutissarlu misissukkit.",
        invalidCode: "Kodi kukkuvoq atorunnaarsimalluniluunniit. Misileeqqigit, kodimik nutaamik qinnuteqarit imaluunniit isissutissat atorlugu iserit.",
        rateLimited: "Misiliinerit amerlavallaarput. Utaqqilaarit misileeqqillutillu.",
        offline: "Attaveqanngilaq. Internettimut attaveqarnerit misissoruk, taava misileeqqigit.",
        unknown: "Ajutoorpoq. Misileeqqigit.",
      })[e],
    notice: (n) =>
      ({
        loggedOut: "Anisinneqarputit. Iseqqigit.",
        loginBroken: "Iserniarneq iluatsinngilaq. Iseqqigit.",
        accountDeleted: "Kontot peerneqarpoq.",
        // Unreviewed Greenlandic (the web's linkRetiredTitle + linkRetiredIntro); `notice` is on klPending.
        linkRetired: "Linki atorsinnaajunnaarpoq. Taarsiullugu e-mailimit kodi atorlugu iserit.",
      })[n],
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "askCodeIntro", "checkEmail", "close", "codeResent", "creatingAccount",
    "enterCode", "error", "invitationHeld", "invitationNewcomer", "loginCodeSent", "noMail",
    "notSavedText", "notSavedTitle", "notice", "offlineShowingKept", "offlineText", "offlineTitle",
    "pitchFeatures", "pitchFeedback", "pitchHeadline", "pitchOwned", "pitchPoint", "privacyNote",
    "publicLinkHeld", "readInBrowser", "sendAgain", "sendCode", "signupCodeSent", "signupIntro",
  ],
});
