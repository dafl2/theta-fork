/**
 * Compare the OLD stage (Discourse) with the NEW stage (Fastify port) by
 * response SHAPE rather than by content.
 *
 * The two stages read different databases — stage.theta.dk reads
 * discourse_development, port.theta.dk reads the migrated theta_port corpus —
 * so a value-for-value diff would be all noise. What actually matters for the
 * port is whether the new backend answers the SAME CONTRACT: same status, same
 * keys, same types, same nesting. That is what this diffs.
 *
 * KNOWN CONFOUND, read before trusting a diff: the two stages are signed in as
 * DIFFERENT PRIVILEGE LEVELS. stage.theta.dk has a seeded admin (admin@theta.dk)
 * and port.theta.dk has a plain member (porttest@theta.dk), because those are
 * the accounts that exist on each. Admin-only fields — `pending_flags_count`,
 * `pending_requests_count`, `pending_spam_reports_count` — therefore appear
 * "only on OLD" when they are really only-for-admins. Seed an admin on the port
 * stage before treating any *_count or moderation field as a real gap.
 *
 *   node compare-stages.mjs            # human-readable report
 *   node compare-stages.mjs --json     # machine-readable
 *
 * Exit code is 1 if any endpoint differs in status or in shape.
 */
import { request as newRequest } from "@playwright/test";

const OLD = { name: "stage (Discourse)", base: "https://stage.theta.dk", email: "admin@theta.dk", password: "Theta2026admin" };
const NEW = { name: "port (Fastify)", base: "https://port.theta.dk", email: process.env.PORT_CMP_EMAIL ?? "portadmin@theta.dk", password: "PortStage!2026" };

const ENDPOINTS = [
  { path: "/session/current.json", label: "current session" },
  { path: "/theta/groups?limit=5", label: "group list" },
  { path: "/theta/feed", label: "home feed" },
  { path: "/theta/notifications", label: "notifications" },
  { path: "/theta/events", label: "events" },
  { path: "/theta/conversations", label: "DM conversations" },
];

/** A stable description of a value's shape: keys and types, never values. */
function shape(value, depth = 0) {
  if (depth > 4) return "…";
  if (value === null) return "null";
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    // Union the keys across elements so one odd row does not hide a field.
    const merged = {};
    for (const el of value.slice(0, 25)) {
      const s = shape(el, depth + 1);
      if (typeof s === "object" && !Array.isArray(s)) {
        for (const [k, v] of Object.entries(s)) {
          // Prefer the RICHEST sample for a field. If one element has
          // `top_comments: []` and another has three of them, the populated
          // shape is the one that describes the contract; letting the empty
          // one win (last-write) would invent a difference between the stages.
          const prev = merged[k];
          const isEmpty = (x) => x === "[]" || x === "null" || x === undefined;
          if (isEmpty(prev) || (!isEmpty(v) && prev === undefined)) merged[k] = v;
          else if (!isEmpty(v) && isEmpty(prev)) merged[k] = v;
          else if (prev === undefined) merged[k] = v;
        }
      } else merged.__scalar = s;
    }
    return [merged.__scalar ?? merged];
  }
  if (typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = shape(value[k], depth + 1);
    return out;
  }
  return typeof value;
}

function flatten(s, prefix = "") {
  const rows = [];
  if (Array.isArray(s)) {
    rows.push(...flatten(s[0], `${prefix}[]`));
  } else if (s && typeof s === "object") {
    for (const [k, v] of Object.entries(s)) {
      rows.push(...flatten(v, prefix ? `${prefix}.${k}` : k));
    }
  } else {
    rows.push(`${prefix}: ${s}`);
  }
  return rows;
}

async function contextFor(stage) {
  const ctx = await newRequest.newContext({ baseURL: stage.base, ignoreHTTPSErrors: true });
  const csrfRes = await ctx.get("/session/csrf.json", { headers: { "x-requested-with": "XMLHttpRequest" } });
  const { csrf } = await csrfRes.json();
  const login = await ctx.post("/session", {
    headers: { "x-csrf-token": csrf, "x-requested-with": "XMLHttpRequest", "content-type": "application/json" },
    data: { login: stage.email, password: stage.password },
  });
  if (login.status() !== 200) throw new Error(`${stage.name}: login failed (${login.status()}) ${await login.text()}`);
  return ctx;
}

const oldCtx = await contextFor(OLD);
const newCtx = await contextFor(NEW);

const results = [];
for (const ep of ENDPOINTS) {
  const [a, b] = await Promise.all([oldCtx.get(ep.path), newCtx.get(ep.path)]);
  const entry = { ...ep, oldStatus: a.status(), newStatus: b.status(), statusMatch: a.status() === b.status(), onlyOld: [], onlyNew: [], typeDiff: [], noSample: [] };

  if (a.status() === 200 && b.status() === 200) {
    let aj, bj;
    try { aj = await a.json(); bj = await b.json(); } catch { entry.note = "non-JSON response"; results.push(entry); continue; }
    const af = new Map(flatten(shape(aj)).map((r) => [r.split(": ")[0], r.split(": ")[1]]));
    const bf = new Map(flatten(shape(bj)).map((r) => [r.split(": ")[0], r.split(": ")[1]]));

    // An EMPTY collection on one side and a populated one on the other is not a
    // contract difference — it is a sampling difference, and the two stages read
    // different databases so it is expected. `top_comments: []` on one side and
    // `top_comments[].id` on the other flattens to different key paths and would
    // otherwise be reported as a missing field, which is a false alarm. Report
    // these separately and never let them fail the run.
    // k is missing from `to`. If ANY prefix of k exists in `to` as an empty
    // collection, then `to` simply had no sample to describe — not a missing
    // field. Check every prefix, not just the first segment.
    const isSampling = (k, from, to) => {
      for (const [key, val] of to) {
        if ((val === "[]" || val === "null") && k.startsWith(key)) return true;
      }
      return false;
    };

    for (const [k, t] of af) {
      if (!bf.has(k)) {
        if (isSampling(k, af, bf)) entry.noSample.push(k);
        else entry.onlyOld.push(k);
      } else if (bf.get(k) !== t && !(t === "null" || bf.get(k) === "null")) {
        if (t === "[]" || bf.get(k) === "[]") entry.noSample.push(`${k} (${t} vs ${bf.get(k)})`);
        else entry.typeDiff.push(`${k}: ${t} -> ${bf.get(k)}`);
      }
    }
    for (const k of bf.keys()) {
      if (!af.has(k)) {
        if (isSampling(k, bf, af)) entry.noSample.push(k);
        else entry.onlyNew.push(k);
      }
    }
  }
  entry.shapeMatch = entry.onlyOld.length === 0 && entry.onlyNew.length === 0 && entry.typeDiff.length === 0;
  results.push(entry);
}

await oldCtx.dispose();
await newCtx.dispose();

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(results, null, 2));
} else {
  console.log(`\n  OLD  ${OLD.base}  (${OLD.name})`);
  console.log(`  NEW  ${NEW.base}  (${NEW.name})`);
  console.log(`  Shape-only diff — the two stages read different databases, so values are expected to differ.`);
  console.log(`  CONFOUND: OLD is signed in as an ADMIN and NEW as a MEMBER, so admin-only`);
  console.log(`  fields (pending_*) read as "only on OLD". See the header comment.\n`);
  for (const r of results) {
    const ok = r.statusMatch && r.shapeMatch;
    console.log(`${ok ? "  OK  " : "  DIFF"}  ${r.label.padEnd(20)} ${r.path}`);
    if (!r.statusMatch) console.log(`         status: old ${r.oldStatus} vs new ${r.newStatus}`);
    if (r.note) console.log(`         ${r.note}`);
    for (const k of r.onlyOld.slice(0, 12)) console.log(`         only on OLD: ${k}`);
    for (const k of r.onlyNew.slice(0, 12)) console.log(`         only on NEW: ${k}`);
    for (const k of r.typeDiff.slice(0, 12)) console.log(`         type changed: ${k}`);
    if (r.noSample.length)
      console.log(`         (${r.noSample.length} field(s) empty on one side — sampling, not a contract difference)`);
    const extra = r.onlyOld.length + r.onlyNew.length + r.typeDiff.length - 36;
    if (extra > 0) console.log(`         … and ${extra} more`);
  }
  const bad = results.filter((r) => !(r.statusMatch && r.shapeMatch));
  console.log(`\n  ${results.length - bad.length}/${results.length} endpoints match in status and shape.\n`);
}

process.exit(results.some((r) => !(r.statusMatch && r.shapeMatch)) ? 1 : 0);
