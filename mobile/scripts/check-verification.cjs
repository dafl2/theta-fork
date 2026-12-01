/**
 * Verification is required to take part (OSO-1577): the gate's pure half
 * (src/verification/gate.ts) and the list of writes a read-only account may
 * still make (src/verification/openWrites.ts). Which accounts are read-only;
 * which refusals are the rule and not a failure; that a gated press opens the
 * one sheet and stops the write; that only ADDING is gated, never taking your
 * own back; that only the refused request's own toast or alert is silenced;
 * and that the app's copy of the server's list is the server's list. Plain
 * asserts; run from mobile/:
 *
 *   node scripts/check-verification.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-verification-"));
const load = (file, edit = (js) => js) => {
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const to = path.join(out, path.basename(file).replace(/\.ts$/, ".js"));
  fs.writeFileSync(to, edit(js));
  return require(to);
};
// React's one hook here reads the store as it is: `useGateAsk()` is then what the sheet is up for, or null.
const G = load("src/verification/gate.ts", (js) => js.replace('require("react")', "({ useSyncExternalStore: (_subscribe, get) => get() })"));
const W = load("src/verification/openWrites.ts");
const eq = assert.deepStrictEqual;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const v = (o) => ({ isVerified: false, method: null, requiredFrom: null, enforced: false, ...o });

// Read-only: the date has come AND the account is not verified. A server from before the rule sends nothing.
eq(G.isReadOnly(undefined), false);
eq(G.isReadOnly(v({})), false);
eq(G.isReadOnly(v({ requiredFrom: "2027-01-15" })), false);
eq(G.isReadOnly(v({ requiredFrom: "2026-01-15", enforced: true })), true);
eq(G.isReadOnly(v({ requiredFrom: "2026-01-15", enforced: true, isVerified: true, method: "theta" })), false);

// Announced: a date is set and the account is not verified, before the date and after it.
eq(G.isAnnounced(undefined), false);
eq(G.isAnnounced(v({})), false);
eq(G.isAnnounced(v({ requiredFrom: "2027-01-15" })), true);
eq(G.isAnnounced(v({ requiredFrom: "2026-01-15", enforced: true })), true);
eq(G.isAnnounced(v({ requiredFrom: "2027-01-15", isVerified: true, method: "mitid" })), false);

// The rule's refusals, by code; any other 403, and the same code on another status, is an ordinary failure.
const body = (code) => ({ error: { code, message: "x" } });
eq(G.gateCode(403, body("identityVerificationRequired")), "identityVerificationRequired");
eq(G.gateCode(403, body("joinHeld")), "joinHeld");
eq(G.gateCode(403, body("groupCreationHeld")), "groupCreationHeld");
eq(G.gateCode(403, body("forbidden")), null);
eq(G.gateCode(403, body("verificationRequired")), null); // the interop "this group requires a provider" refusal
eq(G.gateCode(409, body("identityVerificationRequired")), null);
eq(G.gateCode(403, null), null);
eq(G.gateCode(403, "Forbidden"), null);
eq(G.refusalCode({ status: 403, body: body("joinHeld") }), "joinHeld");
eq(G.refusalCode(new Error("x")), null);
eq(G.refusalCode(null), null);

// A press by an account that may write: nothing opens, the write goes on.
G.setGateReadOnly(false);
eq(G.gateBlocks(), false);
eq(G.gateBlocksAdding(true), false);
eq(G.useGateAsk(), null);

// A press by a read-only account: the sheet, and the write stops.
G.setGateReadOnly(true);
eq(G.gateBlocks(), true);
eq(G.useGateAsk(), {});
G.closeVerificationSheet();
eq(G.useGateAsk(), null);

// ONLY ADDING IS GATED: taking your own reaction, vote or answer back never asks, read-only or not.
eq(G.gateBlocksAdding(false), false);
eq(G.useGateAsk(), null);
eq(G.gateBlocksAdding(true), true);
eq(G.useGateAsk(), {});
G.closeVerificationSheet();
// A sheet opened by a press silences nothing: no request was refused.
eq(G.refusalInFlight(), false);
G.setGateReadOnly(false);

// ...and the server agrees: what the app's take-back controls call is open, what its add controls call is not.
const open = (method, p) => W.isOpenToUnverified(method, p);
eq(open("DELETE", "/posts/12/reaction"), true); // removeReaction
eq(open("DELETE", "/posts/12/reaction?emoji=heart"), true);
eq(open("PUT", "/posts/12/reaction"), false); // setReaction
eq(open("DELETE", "/posts/12/polls/3/vote"), true); // unvote
eq(open("PUT", "/posts/12/polls/3/vote"), false); // vote
eq(open("DELETE", "/messages/7/reactions/heart"), true); // unreact
eq(open("PUT", "/messages/7/reactions/heart"), false); // react
eq(open("DELETE", "/posts/12"), true); // your own post or comment
eq(open("DELETE", "/messages/7"), true); // your own message
eq(open("DELETE", "/events/5/rsvp"), true);
eq(open("PUT", "/events/5/rsvp"), false);
eq(open("DELETE", "/groups/faelleshaven/membership"), true); // leaving, and "Fortryd" on a kept join
eq(open("DELETE", "/me/held-group-creations/3"), true); // "Fortryd" on a kept launch-page group
// Private state and reading along.
eq(open("GET", "/feed"), true);
eq(open("POST", "/posts/read"), true);
eq(open("POST", "/conversations/4/unread"), true);
eq(open("PATCH", "/groups/faelleshaven/membership"), true);
eq(open("PUT", "/events/5/mute"), true);
eq(open("PUT", "/news/prefs"), true);
eq(open("PATCH", "/me"), true);
// Writes others would see.
eq(open("POST", "/groups/faelleshaven/posts"), false);
eq(open("POST", "/posts/12/comments"), false);
eq(open("POST", "/conversations"), false);
eq(open("POST", "/me/invite-links"), false);
eq(open("POST", "/groups"), false);
eq(open("PATCH", "/posts/12"), false);
// A parameter is one segment: an open route does not open what lies under it.
eq(open("DELETE", "/posts/12/pin"), false);
// Kept, not done.
eq(W.isHeldNotDone("PUT", "/groups/faelleshaven/membership"), true);
eq(W.isHeldNotDone("DELETE", "/groups/faelleshaven/membership"), false);
eq(W.isHeldNotDone("POST", "/group-creation-requests"), true);
eq(W.HELD_NOT_DONE.every((k) => W.OPEN_TO_UNVERIFIED.includes(k)), true);

// THE APP'S COPY IS THE SERVER'S LIST (backend/test/verification-required.test.ts), route for route.
const serverTest = fs.readFileSync("../backend/test/verification-required.test.ts", "utf8");
const from = serverTest.indexOf("const OPEN_TO_UNVERIFIED = [");
assert.ok(from >= 0, "OPEN_TO_UNVERIFIED not found in the backend's test");
const serverList = [...serverTest.slice(from, serverTest.indexOf("];", from)).matchAll(/"((?:GET|POST|PUT|PATCH|DELETE) [^"]+)"/g)].map((m) => m[1].replace("/api/v1", ""));
assert.ok(serverList.length > 50, "the backend's list read short");
eq([...W.OPEN_TO_UNVERIFIED].sort(), [...serverList].sort());

(async () => {
  // A refusal on its way to becoming an ApiError: each of the three opens the sheet, and for that moment only
  // the caller's own toast or alert is silenced. Nothing else does either.
  for (const [status, code, opens] of [
    [403, "forbidden", null],
    [500, "identityVerificationRequired", null],
    [403, "identityVerificationRequired", {}],
    [403, "joinHeld", { heldGroup: null }],
    [403, "groupCreationHeld", { heldCreation: true }],
  ]) {
    G.gateRefusal(status, body(code));
    eq(G.useGateAsk(), opens, `${status} ${code}`);
    eq(G.refusalInFlight(), opens !== null, `${status} ${code}`);
    G.closeVerificationSheet();
    await wait(G.REFUSAL_QUIET_MS + 50);
    // Past the moment: a later toast (MitID's "bekræftet", another write's failure) is shown.
    eq(G.refusalInFlight(), false);
  }

  // ONE "det mislykkedes" PER REFUSAL: the first toast or alert after it is left out, the next is shown.
  G.gateRefusal(403, body("identityVerificationRequired"));
  eq(G.takeRefusal(), true);
  eq(G.takeRefusal(), false);
  G.closeVerificationSheet();
  // No refusal, no silence.
  eq(G.takeRefusal(), false);
  // Another write went through meanwhile: what is said next is that write's ("Gemt"), and is shown.
  G.gateRefusal(403, body("identityVerificationRequired"));
  G.writeWentThrough();
  eq(G.takeRefusal(), false);
  G.closeVerificationSheet();
  // Too late is not the refusal's own any more.
  G.gateRefusal(403, body("identityVerificationRequired"));
  await wait(G.REFUSAL_QUIET_MS + 50);
  eq(G.takeRefusal(), false);
  G.closeVerificationSheet();

  // ONLY A PLAIN "IT FAILED" ALERT MAY BE LEFT OUT. One that asks (a confirm, "Kassér opslag?", a delete) or
  // whose button or dismissal runs something is always shown, or the press that asked for it would do nothing.
  const fn = () => {};
  eq(G.isPlainAlert(undefined), true); // Alert.alert(title, message)
  eq(G.isPlainAlert([]), true);
  eq(G.isPlainAlert([{ text: "OK" }]), true);
  eq(G.isPlainAlert([{ text: "OK", onPress: fn }]), false);
  eq(G.isPlainAlert([{ text: "Annuller", style: "cancel" }, { text: "Slet", style: "destructive", onPress: fn }]), false); // useConfirm
  eq(G.isPlainAlert([{ text: "Annuller" }, { text: "OK" }]), false); // two buttons ask, callbacks or not
  eq(G.isPlainAlert([{ text: "Bliv" }, { text: "Kassér", onPress: fn }, { text: "Gem", onPress: fn }]), false); // useSaveHeader
  eq(G.isPlainAlert(undefined, { onDismiss: fn }), false);
  eq(G.isPlainAlert([{ text: "OK" }], { cancelable: true }), true);
  // The one door alerts go through asks both, in that order: a question never spends the refusal either.
  const quiet = fs.readFileSync("src/verification/quietAlerts.ts", "utf8");
  assert.ok(quiet.includes("if (isPlainAlert(args[2], args[3]) && takeRefusal()) return;"), "quietAlerts.ts must drop plain alerts only");
  assert.ok(fs.readFileSync("src/ui/Toast.tsx", "utf8").includes("if (takeRefusal()) return;"), "the toast spends the refusal, once");

  // A KEPT JOIN FROM A PAGE THAT CLOSES (Ansøg): the sheet does not come up by itself over the page that is
  // leaving; the group's own page takes it, once, and only shortly after.
  G.deferHeldSheet(true);
  G.gateRefusal(403, body("joinHeld"));
  eq(G.useGateAsk(), null);
  // The plain refusal is not deferred: its sheet belongs over the form that stays.
  G.gateRefusal(403, body("identityVerificationRequired"));
  eq(G.useGateAsk(), {});
  G.closeVerificationSheet();
  G.deferHeldSheet(false);
  G.gateRefusal(403, body("joinHeld"));
  eq(G.useGateAsk(), { heldGroup: null });
  G.closeVerificationSheet();
  await wait(G.REFUSAL_QUIET_MS + 50);
  G.keepHeldFor(71, "Fælleshaven");
  eq(G.takeHeldFor(72), null); // another group's page
  eq(G.takeHeldFor(71), "Fælleshaven");
  eq(G.takeHeldFor(71), null); // once

  // In a write's catch: true for the rule's refusals (no "det mislykkedes" then), false for anything else.
  eq(G.heldJoin({ status: 403, body: body("joinHeld") }, "Fælleshaven"), true);
  eq(G.useGateAsk(), { heldGroup: "Fælleshaven" });
  G.closeVerificationSheet();
  eq(G.heldJoin({ status: 403, body: body("identityVerificationRequired") }, "Fælleshaven"), true);
  eq(G.useGateAsk(), null); // the plain refusal's sheet is `gateRefusal`'s; a group's name is not put on it
  eq(G.heldJoin({ status: 403, body: body("forbidden") }, "Fælleshaven"), false);
  eq(G.heldJoin({ status: 0, body: "network error" }), false);
  eq(G.heldJoin(new Error("x")), false);
  eq(G.heldJoin(null), false);

  // The rule's date reads as a day, whatever the phone's time zone.
  eq(G.ruleDate("2027-01-15", "da-DK"), "15. januar 2027");
  eq(G.ruleDate("2027-01-15", "en-GB"), "15 January 2027");

  console.log("verification: the gate's rules hold, and the open writes are the server's");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
