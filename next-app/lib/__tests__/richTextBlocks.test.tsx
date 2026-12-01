import { describe, it, expect, afterEach } from "vitest";
import { useState, type ComponentProps } from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RichTextInput, type RichTextInputHandle } from "@/components/RichTextInput";
import { normalizeHref } from "@/components/RichTextLinkForm";
import { renderTextIntoEditor, serializeEditorToRaw } from "@/lib/richText/editorDom";
import { liftBlockAtStart, splitBlockAtCaret, toggleBlock } from "@/lib/richText/blocks";
import { pastedCustomEmojis, pastedHtmlToEditor } from "@/lib/richText/paste";
import { findDomPositionAtOffset, getCaretOffsetInText, getTextRepresentation } from "@/lib/contentEditable";
import type { CustomEmoji } from "@/lib/api/emojis";

/**
 * OSO-1226: headings, lists and links in the editor. The round trips are the
 * contract: an event or a post opened for editing and saved untouched must
 * keep what its page shows.
 */

const NO_EMOJI = new Map<string, CustomEmoji>();

function mount(): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

/** markdown → editor → markdown, in a post/description editor unless `blocks` is false. */
function roundTrip(md: string, blocks = true, emojis = NO_EMOJI, labels?: Map<string, string>): string {
  const el = mount();
  renderTextIntoEditor(el, md, emojis, labels, blocks);
  return serializeEditorToRaw(el);
}

function caret(node: Node, offset: number): Range {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  return range;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("renderTextIntoEditor + serializeEditorToRaw with blocks", () => {
  it("round-trips a description with a heading, both lists and paragraphs byte for byte", () => {
    const md = "Velkommen til lanceringen.\n\n## Program\n\n- Kaffe\n- **Kage** og *saft*\n\n1. Ankomst\n2. Tale\n\nTak for i dag.";
    expect(roundTrip(md)).toBe(md);
  });

  it("draws real elements, not marker characters", () => {
    const el = mount();
    renderTextIntoEditor(el, "## Program\n\n- Kaffe\n- Kage\n\nSlut", NO_EMOJI, undefined, true);
    expect(el.innerHTML).toBe("<h2>Program</h2><ul><li>Kaffe</li><li>Kage</li></ul>Slut");
  });

  it("keeps mentions, custom emoji and underline inside list items and headings", () => {
    const emojis = new Map([["tada", { shortcode: "tada", url: "/t.png" } as CustomEmoji]]);
    const labels = new Map([["292", "Lotte Hansen"]]);
    const md = "## Hej @[292]\n\n- Tak :tada:\n- <ins>Husk</ins> det";
    const el = mount();
    renderTextIntoEditor(el, md, emojis, labels, true);
    expect(el.querySelector("h2 .theta-mention")?.textContent).toBe("@Lotte Hansen");
    expect(el.querySelector("li img")?.getAttribute("data-shortcode")).toBe("tada");
    expect(serializeEditorToRaw(el)).toBe(md);
  });

  it("chips a mention that opens an item or a heading, judged after its marker", () => {
    const labels = new Map([["292", "Lotte Hansen"]]);
    const md = "Tekst\n\n- @[292] kommer\n\n## @[292]";
    const el = mount();
    renderTextIntoEditor(el, md, NO_EMOJI, labels, true);
    expect(el.querySelectorAll(".theta-mention").length).toBe(2);
    expect(serializeEditorToRaw(el)).toBe(md);
  });

  it("writes the lists of an editor that itself sits in a list item (OSO-594)", () => {
    const page = document.body.appendChild(document.createElement("ol"));
    const el = page.appendChild(document.createElement("li")).appendChild(document.createElement("div"));
    const md = "- Hjemmeside\n- Theta\n\n1. Mød op\n2. Hils på";
    try {
      renderTextIntoEditor(el, md, NO_EMOJI, undefined, true);
      expect(serializeEditorToRaw(el)).toBe(md);
    } finally {
      page.remove();
    }
  });

  it("keeps an ordered list's first number", () => {
    expect(roundTrip("3. tre\n4. fire")).toBe("3. tre\n4. fire");
  });

  it("normalizes only what the page reads the same", () => {
    expect(roundTrip("* a\n+ b")).toBe("- a\n- b");
    expect(roundTrip("## Overskrift\nTekst")).toBe("## Overskrift\n\nTekst");
    // A lazy continuation is part of the item; it comes back indented under it.
    expect(roundTrip("- a\nmere a\n- b")).toBe("- a\n  mere a\n- b");
    expect(roundTrip("Tekst\n- a")).toBe("Tekst\n\n- a");
  });

  it("leaves what is not a list alone", () => {
    // A number only interrupts a paragraph as "1.", as CommonMark reads it.
    expect(roundTrip("Født i\n1984. Det var et år")).toBe("Født i\n1984. Det var et år");
    expect(roundTrip("Dagsorden\n1. Velkomst")).toBe("Dagsorden\n\n1. Velkomst");
    expect(roundTrip("```\n- ikke en liste\n## heller ikke\n```")).toBe("```\n- ikke en liste\n## heller ikke\n```");
    expect(roundTrip("**fed** tekst\n# H1 er ikke vores")).toBe("**fed** tekst\n# H1 er ikke vores");
  });

  it("leaves list and heading lines literal in a comment editor, byte for byte", () => {
    const md = "- mælk\n- æg\n## ikke en overskrift";
    const el = mount();
    renderTextIntoEditor(el, md, NO_EMOJI, undefined, false);
    expect(el.querySelector("ul, h2")).toBeNull();
    expect(serializeEditorToRaw(el)).toBe(md);
  });

  it("round-trips named links, with formatting inside and around them, in every editor", () => {
    const md = "Læs [mere her](https://ogtal.dk/a?b=1) og **[fed](https://x.dk)** eller [*skrå*](mailto:a@b.dk)";
    expect(roundTrip(md)).toBe(md);
    expect(roundTrip(md, false)).toBe(md);
    const el = mount();
    renderTextIntoEditor(el, md, NO_EMOJI, undefined, false);
    expect(el.querySelector("a")?.getAttribute("href")).toBe("https://ogtal.dk/a?b=1");
  });

  it("keeps a link to anything but the web or mail as the text it is", () => {
    expect(roundTrip("[klik](javascript:alert(1))")).toBe("[klik](javascript:alert(1))");
    const el = mount();
    renderTextIntoEditor(el, "[klik](javascript:alert(1))", NO_EMOJI, undefined, true);
    expect(el.querySelector("a")).toBeNull();
  });

  it("percent-encodes an address that would end the link early", () => {
    const el = mount();
    el.innerHTML = '<a href="https://x.dk/a b(c)">tekst</a>';
    expect(serializeEditorToRaw(el)).toBe("[tekst](https://x.dk/a%20b%28c%29)");
  });

  it("escapes a bracket in a link's text, and reads it back as text (R9)", () => {
    const el = mount();
    el.innerHTML = '<a href="https://x.dk">se [1] her</a>';
    expect(serializeEditorToRaw(el)).toBe("[se \\[1\\] her](https://x.dk)");
    const back = mount();
    renderTextIntoEditor(back, "[se \\[1\\] her](https://x.dk)", NO_EMOJI, undefined, true);
    expect(back.querySelector("a")?.textContent).toBe("se [1] her");
    expect(serializeEditorToRaw(back)).toBe("[se \\[1\\] her](https://x.dk)");
  });

  it("escapes a backslash in a link's text, so it cannot escape the closing bracket (review round 2)", () => {
    const el = mount();
    el.innerHTML = '<a href="https://x.dk">[1] C:\\</a>';
    expect(serializeEditorToRaw(el)).toBe("[\\[1\\] C:\\\\](https://x.dk)");
    const back = mount();
    renderTextIntoEditor(back, "[\\[1\\] C:\\\\](https://x.dk)", NO_EMOJI, undefined, true);
    expect(back.querySelector("a")?.textContent).toBe("[1] C:\\");
    expect(serializeEditorToRaw(back)).toBe("[\\[1\\] C:\\\\](https://x.dk)");
  });

  it("keeps an emphasis run whole around a link inside it (R6)", () => {
    expect(roundTrip("**see [x](https://a.com)**")).toBe("**see [x](https://a.com)**");
    expect(roundTrip("**see [x](https://a.com)**", false)).toBe("**see [x](https://a.com)**");
    expect(roundTrip("**fed *og skrå* fed**")).toBe("**fed *og skrå* fed**");
  });
});

/** R7: a line is drawn as a block only when the page reads it as one, whatever comes before it. */
describe("lines the editor keeps literal", () => {
  it("keeps a thematic break, not an item holding '* *'", () => {
    expect(roundTrip("* * *")).toBe("* * *");
    expect(roundTrip("Før\n\n- - -\n\nEfter")).toBe("Før\n\n- - -\n\nEfter");
    // Under an item it ends the list rather than folding into it.
    expect(roundTrip("- a\n***")).toBe("- a\n\n***");
  });

  it("keeps an ordered list's start of 0", () => {
    expect(roundTrip("0. x\n1. y")).toBe("0. x\n1. y");
  });

  it("keeps an empty item in its list, not as a setext underline under the item before", () => {
    expect(roundTrip("- a\n-\n- b")).toBe("- a\n-\n- b");
    expect(roundTrip("1. a\n2.\n3. b")).toBe("1. a\n2.\n3. b");
  });

  it("keeps a setext heading's underline, and never folds one into an item", () => {
    expect(roundTrip("Hej\n- \nslut")).toBe("Hej\n- \nslut");
    expect(roundTrip("Hej\n---\nslut")).toBe("Hej\n---\nslut");
    expect(roundTrip("- a\n---")).toBe("- a\n\n---");
  });

  it("keeps a ~~~ fence's contents as text", () => {
    expect(roundTrip("~~~\n- ikke en liste\n## heller ikke\n~~~")).toBe("~~~\n- ikke en liste\n## heller ikke\n~~~");
    // A ``` line inside a ~~~ fence does not close it.
    expect(roundTrip("~~~\n```\n- x\n~~~\n- y")).toBe("~~~\n```\n- x\n~~~\n\n- y");
  });
});

describe("the text representation around blocks", () => {
  it("reads each item as its own line, so `@` at an item's start opens suggestions", () => {
    const el = mount();
    renderTextIntoEditor(el, "Før\n\n- a\n- @ni\n\nEfter", NO_EMOJI, undefined, true);
    expect(getTextRepresentation(el)).toBe("Før\na\n@ni\nEfter");
  });

  it("puts the caret back where the offset says, across block edges", () => {
    const el = mount();
    renderTextIntoEditor(el, "- ab\n- cd", NO_EMOJI, undefined, true);
    const second = el.querySelectorAll("li")[1]!.firstChild!;
    caret(second, 1);
    const offset = getCaretOffsetInText(el);
    expect(offset).toBe(4); // "ab\nc|d"
    expect(findDomPositionAtOffset(el, offset)).toEqual({ node: second, offset: 1 });
  });
});

describe("toggleBlock", () => {
  function editorWith(md: string): HTMLElement {
    const el = mount();
    renderTextIntoEditor(el, md, NO_EMOJI, undefined, true);
    return el;
  }

  it("makes the caret's line a list item, and the item a line again", () => {
    const el = editorWith("a\nb\nc");
    toggleBlock(el, caret(el.childNodes[2]!, 1), "ul");
    expect(el.innerHTML).toBe("a<ul><li>b</li></ul>c");
    expect(serializeEditorToRaw(el)).toBe("a\n\n- b\n\nc");
    toggleBlock(el, caret(el.querySelector("li")!.firstChild!, 1), "ul");
    expect(serializeEditorToRaw(el)).toBe("a\nb\nc");
  });

  it("makes every selected line an item", () => {
    const el = editorWith("a\nb\n\nc");
    const range = document.createRange();
    range.setStart(el.childNodes[0]!, 0);
    range.setEnd(el.childNodes[5]!, 1);
    toggleBlock(el, range, "ol");
    expect(serializeEditorToRaw(el)).toBe("1. a\n2. b\n3. c");
  });

  it("switches a list to the other kind, and joins it to a neighbour of that kind", () => {
    const el = editorWith("- a\n\n1. b");
    toggleBlock(el, caret(el.querySelector("ul li")!.firstChild!, 0), "ol");
    expect(el.querySelectorAll("ol").length).toBe(1);
    expect(serializeEditorToRaw(el)).toBe("1. a\n2. b");
  });

  it("splits a list around the item it takes out", () => {
    const el = editorWith("- a\n- b\n- c");
    toggleBlock(el, caret(el.querySelectorAll("li")[1]!.firstChild!, 0), "ul");
    expect(serializeEditorToRaw(el)).toBe("- a\n\nb\n\n- c");
  });

  it("makes a line a heading and back", () => {
    const el = editorWith("a\nb\nc");
    toggleBlock(el, caret(el.childNodes[2]!, 0), "h2");
    expect(el.innerHTML).toBe("a<h2>b</h2>c");
    expect(serializeEditorToRaw(el)).toBe("a\n\n## b\n\nc");
    toggleBlock(el, caret(el.querySelector("h2")!.firstChild!, 0), "h2");
    expect(serializeEditorToRaw(el)).toBe("a\nb\nc");
  });

  it("turns a list item into a heading", () => {
    const el = editorWith("- a\n- b");
    toggleBlock(el, caret(el.querySelectorAll("li")[1]!.firstChild!, 0), "h2");
    expect(serializeEditorToRaw(el)).toBe("- a\n\n## b");
  });

  it("keeps the paragraph gap when a heading or list is started on a blank line and left empty (R3)", () => {
    for (const format of ["h2", "ul", "ol"] as const) {
      const el = editorWith("Første afsnit.\n\nAndet afsnit.");
      expect(el.childNodes[2]!.nodeName).toBe("BR");
      toggleBlock(el, caret(el, 2), format);
      expect(serializeEditorToRaw(el)).toBe("Første afsnit.\n\nAndet afsnit.");
    }
    // At the very start there is no paragraph before it to keep apart from.
    const el = editorWith("\nAndet");
    toggleBlock(el, caret(el, 0), "h2");
    expect(serializeEditorToRaw(el)).toBe("Andet");
  });

  it("starts an empty item to type into on an empty editor", () => {
    const el = mount();
    toggleBlock(el, caret(el, 0), "ul");
    expect(el.querySelectorAll("li").length).toBe(1);
    expect(window.getSelection()!.anchorNode?.parentElement?.tagName).toBe("LI");
  });
});

describe("Enter and Backspace in blocks", () => {
  it("Enter in an item starts the next one with the text after the caret", () => {
    const el = mount();
    renderTextIntoEditor(el, "- abcd", NO_EMOJI, undefined, true);
    expect(splitBlockAtCaret(el, caret(el.querySelector("li")!.firstChild!, 2))).toBe(true);
    expect(serializeEditorToRaw(el)).toBe("- ab\n- cd");
  });

  it("Enter in an empty item ends the list", () => {
    const el = mount();
    renderTextIntoEditor(el, "- a", NO_EMOJI, undefined, true);
    splitBlockAtCaret(el, caret(el.querySelector("li")!.firstChild!, 1));
    splitBlockAtCaret(el, caret(el.querySelectorAll("li")[1]!.firstChild!, 1));
    expect(el.querySelectorAll("li").length).toBe(1);
    expect(el.lastChild?.nodeName).toBe("#text");
  });

  it("Enter at the end of a heading opens a plain line under it", () => {
    const el = mount();
    renderTextIntoEditor(el, "## Program\n\nTekst", NO_EMOJI, undefined, true);
    splitBlockAtCaret(el, caret(el.querySelector("h2")!.firstChild!, 7));
    expect(el.childNodes[1]!.textContent).toBe("​");
    expect(el.childNodes[2]!.nodeName).toBe("BR");
    expect(serializeEditorToRaw(el)).toBe("## Program\n\nTekst");
  });

  it("says it did nothing outside a block, so the caller inserts its <br>", () => {
    const el = mount();
    renderTextIntoEditor(el, "tekst", NO_EMOJI, undefined, true);
    expect(splitBlockAtCaret(el, caret(el.firstChild!, 2))).toBe(false);
  });

  it("Backspace at an item's start takes the bullet off and keeps the text", () => {
    const el = mount();
    renderTextIntoEditor(el, "- a\n- b", NO_EMOJI, undefined, true);
    expect(liftBlockAtStart(el, caret(el.querySelectorAll("li")[1]!.firstChild!, 0))).toBe(true);
    expect(serializeEditorToRaw(el)).toBe("- a\n\nb");
    expect(liftBlockAtStart(el, caret(el.querySelector("li")!.firstChild!, 1))).toBe(false);
  });
});

describe("pastedHtmlToEditor", () => {
  const raw = (html: string, blocks = true) => {
    const el = mount();
    el.appendChild(pastedHtmlToEditor(html, blocks));
    return serializeEditorToRaw(el);
  };

  it("keeps a Google Docs paste's headings, lists, bold and links, and not its fake bold wrapper", () => {
    const html =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1">' +
      '<h1 dir="ltr"><span style="font-weight:400">Program</span></h1>\n' +
      '<ul><li dir="ltr"><p dir="ltr"><span style="font-weight:700">Kaffe</span></p></li>' +
      '<li dir="ltr"><p dir="ltr"><span style="font-style:italic">Kage</span></p></li></ul>' +
      '<p dir="ltr"><span>Se </span><a href="https://ogtal.dk"><span>siden</span></a></p>' +
      '<p dir="ltr"><span>Tak</span></p></b>';
    expect(raw(html)).toBe("## Program\n\n- **Kaffe**\n- *Kage*\n\nSe [siden](https://ogtal.dk)\n\nTak");
  });

  it("reads Word's list paragraphs, bullet or number, and drops the glyph", () => {
    const html =
      "<p class=MsoNormal>Intro</p>" +
      "<p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp;</span></span>Første</p>" +
      "<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>2.<span>&nbsp;</span></span><b>Anden</b></p>" +
      "<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>·<span>&nbsp;</span></span>Punkt</p>";
    expect(raw(html)).toBe("Intro\n\n1. Første\n2. **Anden**\n\n- Punkt");
  });

  it("gives a comment or a message lines, not blocks, and keeps each item's marker as text", () => {
    expect(raw("<h2>Overskrift</h2><ul><li>a</li><li>b</li></ul><p>c</p>", false)).toBe("Overskrift\n\n- a\n- b\n\nc");
    // A list copied out of Slack: the numbers are drawn by the browser, not in the text.
    expect(raw("<p>Intro</p><ol><li>a</li><li>b</li></ol><p>c</p>", false)).toBe("Intro\n\n1. a\n2. b\n\nc");
    expect(raw('<ol start="4"><li>d</li><li>e</li></ol>', false)).toBe("4. d\n5. e");
    expect(raw("<ol><li><p>a</p></li><li><p>b</p></li></ol>", false)).toBe("1. a\n2. b");
  });

  it("keeps a Word list's numbers and bullets in a comment", () => {
    const html =
      "<p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp;</span></span>Første</p>" +
      "<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>2.<span>&nbsp;</span></span>Anden</p>" +
      "<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>·<span>&nbsp;</span></span>Punkt</p>";
    expect(raw(html, false)).toBe("1. Første\n2. Anden\n- Punkt");
  });

  it("keeps nested items, paragraphs in an item and table cells apart (R5)", () => {
    expect(raw("<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>")).toBe("- a\n- b\n- c");
    expect(raw("<ol><li>a<ol><li>b</li></ol></li></ol>")).toBe("1. a\n2. b");
    expect(raw("<ul><li><p>a</p><p>b</p></li></ul>")).toBe("- a\n  b");
    expect(raw("<h2><p>a</p><p>b</p></h2>")).toBe("## a b");
    expect(raw("<table><tr><td>a</td>\n<td>b</td></tr><tr><th>c</th><th>d</th></tr></table>")).toBe("a b\n\nc d");
  });

  it("reads a Word list paragraph by its mso-list style when it has no list class (R5)", () => {
    const html =
      "<p class=MsoNormal style='margin-left:36pt;mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>-<span>&nbsp;</span></span>Punkt</p>";
    expect(raw(html)).toBe("- Punkt");
  });

  it("drops what the editor cannot hold to its text", () => {
    expect(raw('<table><tr><td><font color="red">rød</font></td></tr></table><img src="x.png"><script>x()</script>')).toBe("rød");
    expect(raw('<a href="javascript:alert(1)">klik</a>')).toBe("klik");
    expect(raw('<a href="https://ogtal.dk">https://ogtal.dk</a>')).toBe("https://ogtal.dk");
  });

  it("keeps a group emoji copied from a post or the composer as its :code: (OSO-1414)", () => {
    expect(raw('Se <img src="a.png" class="theta-emoji" alt=":alert:" title=":alert:"> her')).toBe("Se :alert: her");
    expect(raw('<img src="a.png" class="theta-inline-emoji" alt=":alert:" data-shortcode="alert">')).toBe(":alert:");
  });
});

describe("pastedCustomEmojis (OSO-1414)", () => {
  const alert = { id: 1, shortcode: "alert", url: "https://x.test/alert.png" } as unknown as CustomEmoji;
  const paste = (text: string, emojis = new Map([["alert", alert]])) => {
    const fragment = document.createDocumentFragment();
    fragment.append(text);
    pastedCustomEmojis(fragment, emojis);
    const el = mount();
    el.appendChild(fragment);
    return el;
  };

  it("turns the group's own :code: into the emoji and leaves an unknown one as text", () => {
    const el = paste("Hej :alert: og :ukendt::alert:");
    expect(el.querySelectorAll("img.theta-inline-emoji")).toHaveLength(2);
    expect(el.querySelector("img")!.getAttribute("src")).toBe("https://x.test/alert.png");
    expect(serializeEditorToRaw(el)).toBe("Hej :alert: og :ukendt::alert:");
    expect(el.textContent).toBe("Hej  og :ukendt:");
  });

  it("leaves a paste alone when the group has no emoji", () => {
    expect(paste(":alert:", NO_EMOJI).innerHTML).toBe(":alert:");
  });
});

describe("normalizeHref", () => {
  it("completes what a member types, and refuses what is not a web or mail link", () => {
    expect(normalizeHref("ogtal.dk/side")).toBe("https://ogtal.dk/side");
    expect(normalizeHref(" https://x.dk ")).toBe("https://x.dk");
    expect(normalizeHref("someone@example.org")).toBe("mailto:someone@example.org");
    expect(normalizeHref("javascript:alert(1)")).toBeNull();
    expect(normalizeHref("to ord")).toBeNull();
    expect(normalizeHref("")).toBeNull();
  });
});

describe("RichTextInput kinds (component)", () => {
  let handle: RichTextInputHandle | null = null;
  function Harness(props: Partial<ComponentProps<typeof RichTextInput>>) {
    const [value, setValue] = useState("");
    return <RichTextInput ref={(h) => void (handle = h)} {...props} value={value} onChange={setValue} />;
  }
  const renderInput = (props: Partial<ComponentProps<typeof RichTextInput>>) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Harness {...props} />
      </QueryClientProvider>,
    );
  const editorEl = () => document.querySelector(".theta-rich-text-input") as HTMLElement;
  const getRaw = () => handle!.getRaw();
  function type(text: string) {
    const editor = editorEl();
    editor.textContent = text;
    fireEvent.input(editor);
    caret(editor.firstChild!, text.length);
    return editor;
  }

  it("offers lists and a heading in a post, and only links beside B/I/U in a comment", () => {
    const { unmount } = renderInput({ kind: "post", formattingOpen: true });
    expect(screen.getByRole("button", { name: "Punktopstilling" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Overskrift" })).toBeTruthy();
    unmount();
    renderInput({ formattingOpen: true });
    expect(screen.queryByRole("button", { name: "Punktopstilling" })).toBeNull();
    expect(screen.getByRole("button", { name: "Link" })).toBeTruthy();
  });

  it("opens a description with the row up, and its Enter starts a new paragraph", () => {
    renderInput({ kind: "description" });
    expect(screen.getByRole("button", { name: "Nummereret liste" })).toBeTruthy();
    const editor = type("Første");
    fireEvent.keyDown(editor, { key: "Enter" });
    editor.append("Anden");
    fireEvent.input(editor);
    expect(getRaw()).toBe("Første\n\nAnden");
  });

  it("keeps a post's Enter a line break, as a description's Shift+Enter is", () => {
    renderInput({ kind: "post" });
    fireEvent.keyDown(type("a"), { key: "Enter" });
    expect(getRaw()).toBe("a\n");
  });

  it("breaks the line on a description's Shift+Enter", () => {
    renderInput({ kind: "description" });
    fireEvent.keyDown(type("a"), { key: "Enter", shiftKey: true });
    expect(getRaw()).toBe("a\n");
  });

  /** R2: a break typed in a link goes after it, never into its text. */
  function inLink(offset: number) {
    const editor = editorEl();
    editor.innerHTML = 'Se <a href="https://x.dk">her</a>';
    fireEvent.input(editor);
    caret(editor.querySelector("a")!.firstChild!, offset);
    return editor;
  }
  function typeOn(editor: HTMLElement) {
    editor.append("Næste");
    fireEvent.input(editor);
  }

  it("puts a description's paragraph break after a link the caret is in or at the end of", () => {
    renderInput({ kind: "description" });
    let editor = inLink(3);
    fireEvent.keyDown(editor, { key: "Enter" });
    typeOn(editor);
    expect(getRaw()).toBe("Se [her](https://x.dk)\n\nNæste");
    editor = inLink(1);
    fireEvent.keyDown(editor, { key: "Enter", shiftKey: true });
    typeOn(editor);
    expect(getRaw()).toBe("Se [her](https://x.dk)\nNæste");
  });

  it("puts a post's line break after the link too, and before it at the link's start", () => {
    renderInput({ kind: "post" });
    let editor = inLink(3);
    fireEvent.keyDown(editor, { key: "Enter" });
    typeOn(editor);
    expect(getRaw()).toBe("Se [her](https://x.dk)\nNæste");
    editor = inLink(0);
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(getRaw()).toBe("Se \n[her](https://x.dk)");
  });

  it("makes a bulleted list from the row's button", () => {
    renderInput({ kind: "post", formattingOpen: true });
    type("Kaffe");
    fireEvent.click(screen.getByRole("button", { name: "Punktopstilling" }));
    expect(getRaw()).toBe("- Kaffe");
    expect(screen.getByRole("button", { name: "Punktopstilling" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("numbers a list from the row's button, and Enter continues it with the next number (OSO-1291)", () => {
    renderInput({ kind: "post", formattingOpen: true });
    const editor = type("Ankomst");
    fireEvent.click(screen.getByRole("button", { name: "Nummereret liste" }));
    expect(getRaw()).toBe("1. Ankomst");
    caret(editor.querySelector("li")!.firstChild!, "Ankomst".length);
    fireEvent.keyDown(editor, { key: "Enter" });
    editor.querySelectorAll("li")[1]!.textContent = "Tale";
    fireEvent.input(editor);
    expect(getRaw()).toBe("1. Ankomst\n2. Tale");
    // Enter on the new, empty item ends the list.
    caret(editor.querySelectorAll("li")[1]!.firstChild!, 4);
    fireEvent.keyDown(editor, { key: "Enter" });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(editor.querySelectorAll("li").length).toBe(2);
  });

  it("inserts a named link over the selected text", () => {
    renderInput({ formattingOpen: true });
    const editor = type("se her");
    const range = document.createRange();
    range.setStart(editor.firstChild!, 3);
    range.setEnd(editor.firstChild!, 6);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect((screen.getByRole("textbox", { name: "Tekst" }) as HTMLInputElement).value).toBe("her");
    fireEvent.change(screen.getByRole("textbox", { name: "Adresse" }), { target: { value: "ogtal.dk" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Adresse" }), { key: "Enter" });
    expect(getRaw()).toBe("se [her](https://ogtal.dk)");
    expect(screen.queryByRole("group", { name: "Indsæt link" })).toBeNull();
  });

  it("says so when the address is not a link, and inserts nothing", () => {
    renderInput({ formattingOpen: true });
    type("x");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Adresse" }), { target: { value: "javascript:x" } });
    fireEvent.click(screen.getByRole("button", { name: "Indsæt link" }));
    expect(screen.getByRole("alert").textContent).toMatch(/ikke ud til at være et link/);
    expect(getRaw()).toBe("x");
  });

  it("keeps a pasted Word list in a description", () => {
    renderInput({ kind: "description" });
    const editor = type("Intro");
    act(() => {
      fireEvent.paste(editor, {
        clipboardData: {
          getData: (type: string) => (type === "text/html" ? "<ul><li>a</li><li>b</li></ul>" : "a\nb"),
          files: [],
          items: [],
        },
      });
    });
    expect(getRaw()).toBe("Intro\n\n- a\n- b");
  });
});
