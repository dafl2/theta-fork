import { defineMessages, klNum } from "../lib/i18n.ts";

/** The request-level guards in src/http and src/auth: headers, NUL bytes, rate limits. */
export default defineMessages({
  da: {
    clientHeaderMissing: "Anmodningen mangler X-Theta-Client.",
    unknownOrigin: "Anmodningen kommer fra et ukendt sted.",
    idempotencyKeyMissing: "Idempotency-Key mangler på denne anmodning.",
    idempotencyKeyLength: (min: number, max: number) =>
      `Idempotency-Key skal være mellem ${min} og ${max} tegn.`,
    nulByte: "Ugyldige tegn i forespørgslen.",
    tooManyRequests: (seconds: number) =>
      `For mange forespørgsler. Prøv igen om ${seconds} sekunder.`,
    tooManyAttempts: (seconds: number) =>
      `For mange forsøg. Prøv igen om ${seconds} sekunder.`,
  },
  en: {
    clientHeaderMissing: "The request is missing X-Theta-Client.",
    unknownOrigin: "The request comes from an unknown origin.",
    idempotencyKeyMissing: "This request is missing an Idempotency-Key.",
    idempotencyKeyLength: (min, max) =>
      `Idempotency-Key must be between ${min} and ${max} characters.`,
    nulByte: "The request contains invalid characters.",
    tooManyRequests: (seconds) =>
      `Too many requests. Try again in ${seconds} seconds.`,
    tooManyAttempts: (seconds) =>
      `Too many attempts. Try again in ${seconds} seconds.`,
  },
  kl: {
    clientHeaderMissing: "Qinnuteqaat X-Theta-Client-imik amigaateqarpoq.",
    unknownOrigin: "Apeqquteqaat sumiiffimmit ilisimaneqanngitsumit pivoq.",
    idempotencyKeyMissing: "Apeqquteqaat una Idempotency-Key-mik imaqanngilaq.",
    idempotencyKeyLength: (min, max) =>
      `Idempotency-Key minnerpaamik naqinnernik ${min}-it aamma annerpaamik ${max}-it akornanniissaaq imaqassaaq.`,
    nulByte: "Apeqquteqaat naqinnernik atorsinnaanngitsunik imaqarpoq.",
    tooManyRequests: (seconds) =>
      `Qinnuteqaatit amerlavallaarput. Sekundit ${klNum(seconds, "-t", "-it")} qaangiuppata misileeqqikkina.`,
    tooManyAttempts: (seconds) =>
      `Misiliinerit amerlavallaarput. Sekundit ${klNum(seconds, "-t", "-it")} qaangiuppata misileeqqikkina.`,
  },
});
