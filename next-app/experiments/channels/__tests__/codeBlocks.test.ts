// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { CODE_BLOCKS } from "../codeBlocks";

// jsdom applies no Tailwind, so read each `[&_…]:` variant back into the CSS
// selector it compiles to and ask the DOM what it matches.
const selectors = [...new Set(CODE_BLOCKS.split(" ").map((c) => c.match(/^\[&_(.+)\]:/)![1].replaceAll("_", " ")))];

describe("CODE_BLOCKS", () => {
  it("boxes a message's code block but not a dialog's own <pre>", () => {
    const stream = document.createElement("div");
    stream.innerHTML = `
      <div id="row"><pre id="message"><code>x</code></pre></div>
      <div role="dialog"><pre id="transcript">{}</pre></div>`;
    expect(selectors).toHaveLength(1);
    const hits = [...stream.querySelectorAll(selectors[0])].map((el) => el.id);
    expect(hits).toEqual(["message"]);
  });
});
