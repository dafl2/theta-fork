import { defineMessages } from "../core";

/** `ChatDock`: the docked conversation windows. */
export default defineMessages({
  da: {
    unread: (n: number) => `${n} ulæste`,
    openFullView: "Åbn i fuld visning",
    expand: "Udvid samtale",
    minimise: "Minimér samtale",
    close: "Luk samtale",
  },
  en: {
    unread: (n) => `${n} unread`,
    openFullView: "Open in full view",
    expand: "Expand conversation",
    minimise: "Minimise conversation",
    close: "Close conversation",
  },
  kl: {
    unread: (n) => `Atuarneqanngitsut ${n}`,
    openFullView: "Tamakkiisumik ammaruk",
    expand: "Oqaloqatigiinneq sivitsoruk",
    minimise: "Oqaloqatigiinneq sivikilliuk",
    close: "Oqaloqatigiinneq matujuk",
  },
});
