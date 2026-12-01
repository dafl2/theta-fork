import { defineMessages } from "../core";

/** `TimeAgo`: the compact age of a post, comment or notification. */
export default defineMessages({
  da: {
    now: "nu",
    minutes: (n: number) => `${n}m`,
    hours: (n: number) => `${n}t`,
    days: (n: number) => `${n}d`,
    weeks: (n: number) => `${n}u`,
    edited: "redigeret",
  },
  en: {
    now: "now",
    minutes: (n) => `${n}m`,
    hours: (n) => `${n}h`,
    days: (n) => `${n}d`,
    weeks: (n) => `${n}w`,
    edited: "edited",
  },
  kl: {
    now: "maanna",
    minutes: (n) => `${n}m`,
    hours: (n) => `${n}t`,
    days: (n) => `${n}u`,
    weeks: (n) => `${n}s`,
    edited: "aaqqissorneqarpoq",
  },
});
