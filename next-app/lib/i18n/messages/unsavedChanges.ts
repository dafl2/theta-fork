import { defineMessages } from "../core";

/** `UnsavedChangesBar` and `useUnsavedChangesGuard`'s dialog (OSO-1493). */
export default defineMessages({
  da: {
    unsaved: "Du har ændringer, der ikke er gemt",
    undo: "Fortryd",
    save: "Gem",
    saving: "Gemmer…",
    leaveTitle: "Forlad siden uden at gemme?",
    leaveBody: "Dine ændringer er ikke gemt. Forlader du siden nu, mister du dem.",
    leave: "Forlad siden",
    stay: "Fortsæt redigering",
  },
  en: {
    unsaved: "You have unsaved changes",
    undo: "Undo",
    save: "Save",
    saving: "Saving…",
    leaveTitle: "Leave without saving?",
    leaveBody: "Your changes haven't been saved. If you leave now, you'll lose them.",
    leave: "Leave page",
    stay: "Keep editing",
  },
  kl: {
    unsaved: "Allannguutitit suli toqqorneqanngillat",
    undo: "Peqqissimigit",
    save: "Toqqoruk",
    saving: "Toqqorneqarpoq…",
    leaveTitle: "Toqqornagu qimanniarpiuk?",
    leaveBody: "Allannguutitit suli toqqorneqanngillat. Maanna qimassagukku annaassavatit.",
    leave: "Qimaguk",
    stay: "Allatat nangiguk",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "leave", "leaveBody", "leaveTitle", "unsaved",
  ],
});
