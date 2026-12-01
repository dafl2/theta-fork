import { generateKeyPairSync } from "node:crypto";
import { resetNotificationsConfig } from "../src/modules/notifications/config.ts";

/**
 * Push is only attempted when a VAPID keypair is configured
 * (`notificationsConfig().pushEnabled`), so a suite that asserts a push WAS
 * or was NOT enqueued has to plant one. This is the shared setup for that —
 * call in `beforeAll`, call the returned teardown in `afterAll`.
 *
 * THE TEARDOWN IS NOT OPTIONAL. The suites run sequentially in one fork, so
 * env left behind flips `pushEnabled` on for EVERY later suite in the run —
 * a suite that never asked for push suddenly has push jobs in its recorded
 * queue. (Three older suites still carry their own inline copy of this
 * boilerplate; converting them is welcome but not required.)
 */
export function enablePushForSuite(): () => void {
  const previousPublic = process.env.THETA_VAPID_PUBLIC_KEY;
  const previousPrivate = process.env.THETA_VAPID_PRIVATE_KEY;

  const keys = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  process.env.THETA_VAPID_PUBLIC_KEY = keys.publicKey.toString("base64url");
  process.env.THETA_VAPID_PRIVATE_KEY = keys.privateKey.toString("base64url");
  resetNotificationsConfig();

  return () => {
    if (previousPublic === undefined) delete process.env.THETA_VAPID_PUBLIC_KEY;
    else process.env.THETA_VAPID_PUBLIC_KEY = previousPublic;
    if (previousPrivate === undefined) delete process.env.THETA_VAPID_PRIVATE_KEY;
    else process.env.THETA_VAPID_PRIVATE_KEY = previousPrivate;
    resetNotificationsConfig();
  };
}
