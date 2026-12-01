import { request as apiRequest } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  AUTH_STATE,
  AUTH_ME,
  TEST_EMAIL,
  TEST_PASSWORD,
  CLIENT_ID,
} from "./auth-paths";

/**
 * ONE SIGN-IN FOR THE WHOLE RUN, BECAUSE D19 IS WATCHING.
 *
 * `AUTH_LIMITS.signIn.perSubject` is 10 per fifteen minutes, keyed on the
 * submitted login (`rate-limit.ts`). This suite used to call `signIn()` TWENTY
 * times per run as the same seeded account, so it rate-limited ITSELF: a cold
 * run just squeaked through, a second run inside the window failed at whichever
 * test happened to be holding the budget when it ran out, and the failures moved
 * between runs — which reads exactly like flakiness and is not. The ceiling is
 * correct and deliberately tight; `rate-limit.ts:317` names "twenty times in
 * fifteen minutes from one address" as the shape it exists to refuse. So the
 * suite changed, not the limit.
 *
 * This signs in ONCE and saves the `_t` cookie as a Playwright storageState.
 * Every API context and every signed-in browser page then starts from that file
 * instead of authenticating again. Two tests still sign in for real, because
 * signing in IS what they test: the login form, and sign-out (which revokes the
 * session it uses and must therefore not be handed the shared one).
 *
 * That is three sign-ins per run against a ceiling of ten — enough headroom to
 * run the suite three times inside one window while iterating.
 */
export default async function globalSetup(): Promise<void> {
  const baseURL = process.env.PORT_E2E_BASE_URL ?? "https://stage.theta.dk";
  const ctx = await apiRequest.newContext({ baseURL, ignoreHTTPSErrors: true });

  /**
   * A 429 here is usually the PREVIOUS run's budget not yet aged out, and the
   * limiter says exactly how long that is: `retryAfter` in the body, and a
   * `Retry-After` header. Waiting it out is what a human would do, and it is
   * what makes two suite runs back-to-back work instead of failing the second
   * one wholesale. Bounded: three tries, and never sleeping longer than the
   * 15-minute window it is waiting on.
   */
  const signIn = () =>
    ctx.post("/api/v1/sessions", {
      headers: {
        "content-type": "application/json",
        "x-theta-client": CLIENT_ID,
      },
      data: { login: TEST_EMAIL, password: TEST_PASSWORD },
    });

  let res = await signIn();
  for (let attempt = 0; res.status() === 429 && attempt < 2; attempt++) {
    const retryAfter = Number(res.headers()["retry-after"] ?? 0);
    const waitMs = Math.min(Math.max(retryAfter, 1) + 2, 15 * 60) * 1000;
    console.log(
      `global-setup: sign-in rate-limited (D19); waiting ${Math.round(waitMs / 1000)}s ` +
        `for the window to age out, then retrying.`,
    );
    await new Promise((r) => setTimeout(r, waitMs));
    res = await signIn();
  }

  if (res.status() !== 201) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(
      res.status() === 429
        ? `global-setup: still rate-limited after retries. D19 allows ` +
            `perOriginTotal=120 attempts / perSubject=10 failures per 15 min. Body: ${body}`
        : `global-setup: sign-in as ${TEST_EMAIL} answered ${res.status()}: ${body}`,
    );
  }

  const me = (await res.json())?.data?.user;
  if (!me?.id)
    throw new Error("global-setup: the session answer carried no user");

  mkdirSync(dirname(AUTH_STATE), { recursive: true });
  await ctx.storageState({ path: AUTH_STATE });
  writeFileSync(AUTH_ME, JSON.stringify(me, null, 2));
  await ctx.dispose();
}
