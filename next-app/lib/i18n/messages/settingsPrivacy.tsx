import type { ReactNode } from "react";
import { defineMessages } from "../core";

/** `/indstillinger/privatliv`. */
export default defineMessages({
  da: {
    title: "Privatliv – Indstillinger",
    heading: "Privatliv",
    /** `link` renders the privacy-policy link around its text. */
    intro: (link: (text: string) => ReactNode): ReactNode => (
      <>Læs hvordan vi behandler dine oplysninger i {link("Thetas privatlivspolitik")}.</>
    ),
    visibilityHeading: "Profilsynlighed",
    activityStatus: "Vis aktivitetsstatus",
    activityStatusHint: "Lad andre se, hvornår du sidst var aktiv",
    groupsOnProfile: "Vis grupper på profil",
    groupsOnProfileHint: "Vis hvilke grupper du er medlem af",
    dataHeading: "Dine data",
    blockingHeading: "Blokering og filtrering",
    blockedUsers: "Blokerede brugere",
    blockedUsersHint: "Administrer brugere du har blokeret",
    filteredWords: "Filtrerede ord",
    filteredWordsHint: "Skjul opslag med bestemte ord eller emner",
  },
  en: {
    title: "Privacy – Settings",
    heading: "Privacy",
    intro: (link) => <>Read how we handle your information in {link("Theta's privacy policy")}.</>,
    visibilityHeading: "Profile visibility",
    activityStatus: "Show activity status",
    activityStatusHint: "Let others see when you were last active",
    groupsOnProfile: "Show groups on profile",
    groupsOnProfileHint: "Show which groups you're a member of",
    dataHeading: "Your data",
    blockingHeading: "Blocking and filtering",
    blockedUsers: "Blocked users",
    blockedUsersHint: "Manage people you've blocked",
    filteredWords: "Filtered words",
    filteredWordsHint: "Hide posts with certain words or topics",
  },
  kl: {
    title: "Namminermut tunngasut – Inissiiffiit",
    heading: "Namminermut tunngasut",
    intro: (link) => (
      <>Paasissutissat ilinnut tunngasut qanoq suliarisarnerivut {link("Theta-p namminermut paasissutissat pillugit politikkiani")} atuakkit.</>
    ),
    visibilityHeading: "Profilimi takussaassuseq",
    activityStatus: "Kingullermik atuisimaneq takutiguk",
    activityStatusHint: "Allat qanga kingullermik atuisimanersut takusinnaatikkit",
    groupsOnProfile: "Eqimattat profilimi takutikkit",
    groupsOnProfileHint: "Eqimattat sorliit ilaasortaaffigineritit takutikkit",
    dataHeading: "Paasissutissaatitit",
    blockingHeading: "Assersuineq nakkartitsinerlu",
    blockedUsers: "Atuisut assersorneqarsimasut",
    blockedUsersHint: "Atuisut assersorsimasatit aqukkit",
    filteredWords: "Oqaatsit nermussat",
    filteredWordsHint: "Allagarsiussat oqaatsinik sammisanilluunniit aalajangersimasunik imallit isertukkit",
  },
});
