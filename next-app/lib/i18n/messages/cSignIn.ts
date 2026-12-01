import { defineMessages } from "../core";

/** `SignInToSee`: "Log ind for at se {what}." */
export default defineMessages({
  da: {
    /** Follows the "Log ind" link; `what` is the caller's, in the same language. */
    toSee: (what: string) => `for at se ${what}.`,
  },
  en: {
    toSee: (what) => `to see ${what}.`,
  },
  kl: {
    toSee: (what) => `${what} takuniarlugu.`,
  },
});
