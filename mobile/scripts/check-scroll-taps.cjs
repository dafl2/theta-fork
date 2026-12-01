/**
 * Every vertical scroll view keeps taps (OSO-1472). A ScrollView without
 * `keyboardShouldPersistTaps` takes the first tap while the keyboard is up
 * only to close it, and that includes a tap in a sheet (a Modal) opened from
 * inside it: the Modal is its child in the React tree, so the touch goes
 * through the scroll view first. "Gem" under a bio, "Fjern" under a message,
 * "Send som besked"'s recipient (OSO-1468): the first tap did nothing.
 *
 * So `keyboardShouldPersistTaps="handled"` is the rule. Horizontal strips
 * (they never sit over a keyboard's field) and wrappers that spread their
 * props on (ListScreen sets it itself) are left out.
 * Run from mobile/: node scripts/check-scroll-taps.cjs
 */
const fs = require("fs");
const path = require("path");
const ts = require(path.resolve("node_modules/typescript"));

const SCROLLERS = ["ScrollView", "FlatList", "FlashList", "FeedList", "SectionList", "FormScroll", "KeyboardAwareScrollView", "Animated.ScrollView", "Animated.FlatList"];

const files = [];
const walk = (dir) => {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) {
      if (name !== "__tests__") walk(p);
    } else if (name.endsWith(".tsx")) files.push(p);
  }
};
walk("src");
walk("app");

const bad = [];
let seen = 0;
for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && SCROLLERS.includes(node.tagName.getText(src))) {
      seen++;
      const props = node.attributes.properties;
      const has = (name) => props.some((a) => ts.isJsxAttribute(a) && a.name.getText(src) === name);
      const spreads = props.some((a) => ts.isJsxSpreadAttribute(a));
      if (!has("horizontal") && !spreads && !has("keyboardShouldPersistTaps")) {
        bad.push(`${file}:${src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1} <${node.tagName.getText(src)}>`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
}

if (seen === 0) {
  console.error("check-scroll-taps: no scroll view found; the check has lost its target");
  process.exit(1);
}
if (bad.length) {
  console.error(
    `check-scroll-taps: give these keyboardShouldPersistTaps="handled", or the first tap while the keyboard is up (also in a sheet opened from them) only closes it (OSO-1472):\n  ${bad.join("\n  ")}`,
  );
  process.exit(1);
}
console.log(`check-scroll-taps: ok (${seen} scroll views)`);
