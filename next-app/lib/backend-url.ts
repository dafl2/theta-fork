/**
 * WHERE THE BACKEND IS. One answer, resolved once.
 *
 * Used by the server components that fetch during render and by
 * `next.config.ts`'s rewrite. It is `NEXT_PUBLIC_*` because the value is baked
 * into the bundle at BUILD time — setting it only at runtime is not enough,
 * which is why the deploy script and the Containerfile both pass it to the
 * build rather than to the process.
 *
 * THIS USED TO BE SPELLED THREE WAYS. Six call sites read
 * `NEXT_PUBLIC_DISCOURSE_URL` directly and disagreed about the fallback —
 * `https://discourse.theta.dk` in four of them, `http://localhost:4200` in two,
 * against a backend whose actual dev default is 4000. All three were wrong
 * somewhere, and the only reason it never showed is that every deployed
 * environment sets the variable. One constant, one default.
 *
 * THE OLD NAME IS STILL READ, ON PURPOSE. `NEXT_PUBLIC_DISCOURSE_URL` is a
 * deployment contract: the Kubernetes manifests that set it live OUTSIDE this
 * repository, so renaming it here and nowhere else would break the next deploy
 * with no warning from anything in this tree. The fallback below keeps existing
 * manifests working while they are updated to `NEXT_PUBLIC_API_URL`; delete it
 * once none of them set the old name.
 */
export const BACKEND_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_DISCOURSE_URL ||
  "http://localhost:4000";
