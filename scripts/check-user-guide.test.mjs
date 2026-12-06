import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { OPT_OUT, staleGuides } from "./check-user-guide.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCES = JSON.parse(readFileSync(`${ROOT}next-app/app/om/brugervejledning/sources.json`, "utf8"));

test("a changed screen names the guides that show it", () => {
  const stale = staleGuides(["next-app/components/GroupHeader.tsx", "backend/src/index.ts"], SOURCES);
  assert.deepEqual(
    stale.map((g) => g.id),
    ["find-grupper", "inviter", "begivenhed", "gruppechat"],
  );
  assert.deepEqual(stale[0].files, ["next-app/components/GroupHeader.tsx"]);
});

test("a file inside a listed folder counts", () => {
  const stale = staleGuides(["next-app/app/grupper/opret/Wizard.tsx"], SOURCES);
  assert.deepEqual(stale.map((g) => g.id), ["opret-gruppe"]);
});

test("nothing the guide shows, or the guide changed too: no warning", () => {
  assert.deepEqual(staleGuides(["backend/src/index.ts"], SOURCES), []);
  assert.deepEqual(
    staleGuides(["next-app/components/GroupInvite.tsx", "next-app/lib/i18n/messages/userGuide.ts"], SOURCES),
    [],
  );
  assert.deepEqual(
    staleGuides(["mobile/src/group/invite.tsx", "next-app/public/brugervejledning/app/inviter-2.webp"], SOURCES),
    [],
  );
});

test("changing only the list of screens is not updating the guide", () => {
  const stale = staleGuides(["next-app/components/GroupInvite.tsx", "next-app/app/om/brugervejledning/sources.json"], SOURCES);
  assert.deepEqual(stale.map((g) => g.id), ["inviter"]);
});

test("the opt-out phrase is found in a PR description", () => {
  assert.ok(OPT_OUT.test("Only a colour.\n\nuser-guide: unaffected"));
  assert.ok(!OPT_OUT.test("Changes the invite dialog."));
});

test("every listed file exists, so a rename does not silently drop a screen", () => {
  for (const [id, paths] of Object.entries(SOURCES)) {
    if (id === "//") continue;
    for (const path of paths) assert.ok(existsSync(`${ROOT}${path}`), `${id}: ${path} is gone; update sources.json`);
  }
});
