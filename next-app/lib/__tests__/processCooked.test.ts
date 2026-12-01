import { describe, it, expect } from "vitest";
import {
  cookedToPlainText,
  processCooked,
  extractOneboxes,
  extractOneboxUrls,
  extractAndStripImages,
  extractAndStripFiles,
} from "../processCooked";

/** A resolved onebox exactly as Discourse cooks it. */
const RESOLVED_ASIDE = `<aside class="onebox allowlistedgeneric" data-onebox-src="https://example.com/a">
  <header class="source"><img src="https://example.com/fav.png" class="site-icon" width="32" height="32"><a href="https://example.com/a" target="_blank" rel="noopener">example.com</a></header>
  <article class="onebox-body"><div class="aspect-image"><img src="https://example.com/og.png" class="thumbnail" width="690" height="362"></div>
  <h3><a href="https://example.com/a" target="_blank" rel="noopener">Ost &amp; br&#248;d</a></h3>
  <p>En l&#230;kker beskrivelse &hellip;</p></article></aside>`;

describe("processCooked", () => {
  it("converts lazyYT YouTube divs to iframe embeds", () => {
    const html = '<div class="lazyYT" data-youtube-id="dQw4w9WgXcQ">some content</div>';
    const result = processCooked(html);

    expect(result).toContain("youtube-embed");
    expect(result).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(result).toContain("<iframe");
    expect(result).not.toContain("lazyYT");
  });

  it("converts lazy-video-container YouTube divs to iframe embeds", () => {
    const html =
      '<div class="lazy-video-container" data-video-id="abc123def45" data-provider-name="youtube">video</div>';
    const result = processCooked(html);

    expect(result).toContain("youtube-nocookie.com/embed/abc123def45");
    expect(result).not.toContain("lazy-video-container");
  });

  it("converts bare YouTube links in paragraphs to embeds", () => {
    const html =
      '<p><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">https://www.youtube.com/watch?v=dQw4w9WgXcQ</a></p>';
    const result = processCooked(html);

    expect(result).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
  });

  it("converts YouTube links with zero-width spaces to embeds", () => {
    const html =
      '<p>​<a href="https://youtu.be/g5L0DS2I11Y">https://youtu.be/g5L0DS2I11Y</a></p>';
    const result = processCooked(html);

    expect(result).toContain("youtube-nocookie.com/embed/g5L0DS2I11Y");
  });

  it("converts YouTube links after text and <br> separators to embeds", () => {
    // Exact cooked HTML Discourse produces: text + ZWS lines + YouTube URL all in one <p>
    const html =
      '<p>Den her er fast på mine playlister<br>\n​<br>\n​<a href="https://youtu.be/g5L0DS2I11Y">https://youtu.be/g5L0DS2I11Y</a></p>';
    const result = processCooked(html);

    expect(result).toContain("youtube-nocookie.com/embed/g5L0DS2I11Y");
  });

  it("converts YouTube links inline within text to embeds", () => {
    const html =
      '<p>Tjek denne video: <a href="https://youtu.be/dQw4w9WgXcQ">dQw4w9WgXcQ</a> den er god</p>';
    const result = processCooked(html);

    expect(result).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
  });

  it("keeps non-YouTube onebox links, showing the URL rather than the page title", () => {
    const html =
      '<p><a href="https://example.com/article" class="onebox">Example Article</a></p>';
    const result = processCooked(html);

    expect(result).toBe(
      '<p><a href="https://example.com/article" class="onebox">https://example.com/article</a></p>'
    );
    expect(result).not.toContain("Example Article");
  });

  it("restores the URL as the link text of an inline onebox", () => {
    // Discourse rewrites inline onebox text to the target page title, so every
    // Theta link would otherwise read "Theta".
    const html =
      '<p>Den her er god<br>\n<a href="https://stage.theta.dk/grupper/x" class="inline-onebox">Theta</a></p>';
    const result = processCooked(html);

    expect(result).toContain(
      '<a href="https://stage.theta.dk/grupper/x" class="inline-onebox">https://stage.theta.dk/grupper/x</a>'
    );
    expect(result).toContain("Den her er god");
    expect(result).not.toContain(">Theta<");
  });

  it("keeps target/rel on the rewritten onebox anchor", () => {
    const html =
      '<p><a href="https://example.com/a" class="onebox" target="_blank" rel="noopener">Title</a></p>';
    const result = processCooked(html);

    expect(result).toContain('target="_blank"');
    expect(result).toContain('rel="noopener"');
    expect(result).toContain(">https://example.com/a</a>");
  });

  it("rewrites an inline-onebox-loading link the same way", () => {
    const html =
      '<p>se <a href="https://example.com/b" class="inline-onebox-loading">https://example.com/b</a> her</p>';
    const result = processCooked(html);

    expect(result).toBe(html);
  });

  it("does not strip YouTube onebox links (converts them to embeds instead)", () => {
    const html =
      '<p><a class="onebox" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">YouTube Video</a></p>';
    const result = processCooked(html);

    // The bare-link rule converts this to an embed, so the result should contain the embed
    expect(result).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
  });

  it("removes a resolved onebox card from the body", () => {
    const result = processCooked(`<p>Se her</p>${RESOLVED_ASIDE}`);

    expect(result).toBe("<p>Se her</p>");
    expect(result).not.toContain("<aside");
    expect(result).not.toContain("onebox-body");
    expect(result).not.toContain("Ost");
  });

  it("removes several cards but keeps the text between them", () => {
    const result = processCooked(
      `${RESOLVED_ASIDE}<p>midt imellem</p>${RESOLVED_ASIDE}`
    );

    expect(result).toBe("<p>midt imellem</p>");
  });

  it("still turns a YouTube onebox aside into an embed instead of deleting it", () => {
    // Rule 3 matches this by the img.youtube.com thumbnail inside the aside, so
    // the card-removal rule must run after it.
    const html =
      '<aside class="onebox lazyYT-container" data-onebox-src="https://www.youtube.com/watch?v=dQw4w9WgXcQ">' +
      '<header class="source"><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">YouTube</a></header>' +
      '<article class="onebox-body"><img src="https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg" class="thumbnail">' +
      "<h3>Rick Astley</h3></article></aside>";
    const result = processCooked(html);

    expect(result).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(result).not.toContain("<aside");
  });

  it("keeps the embed when a YouTube aside is only recognised by its link", () => {
    // No img.youtube.com thumbnail, so rule 3 misses and rule 5 converts the
    // inner link. Removing the card must not take the embed with it.
    const html =
      '<aside class="onebox" data-onebox-src="https://youtu.be/dQw4w9WgXcQ">' +
      '<article class="onebox-body"><h3>' +
      '<a href="https://youtu.be/dQw4w9WgXcQ">Rick Astley</a></h3></article></aside>';
    const result = processCooked(html);

    expect(result).toBe(
      '<div class="youtube-embed"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" allow="fullscreen" allowfullscreen loading="lazy"></iframe></div>'
    );
  });

  it("leaves normal HTML untouched", () => {
    const html = "<p>Hello <strong>world</strong></p>";
    const result = processCooked(html);
    expect(result).toBe(html);
  });

  it("leaves an <aside> that is not a onebox alone", () => {
    const html = '<aside class="quote"><blockquote>citat</blockquote></aside>';
    expect(processCooked(html)).toBe(html);
  });
});

describe("extractOneboxes", () => {
  it("reads title, description, image and favicon off a resolved card", () => {
    expect(extractOneboxes(RESOLVED_ASIDE)).toEqual([
      {
        url: "https://example.com/a",
        title: "Ost & brød",
        description: "En lækker beskrivelse …",
        image: "https://example.com/og.png",
        favicon: "https://example.com/fav.png",
      },
    ]);
  });

  it("decodes entities in the URL as well", () => {
    const html =
      '<aside class="onebox" data-onebox-src="https://example.com/s?a=1&amp;b=2">' +
      "<h3>Søg</h3></aside>";

    expect(extractOneboxes(html)[0].url).toBe("https://example.com/s?a=1&b=2");
  });

  it("decodes named, numeric and Latin-1 entities in the text", () => {
    // The Latin-1 names are derived from a packed list, so one missing name
    // silently shifts every character after it. Pin the Danish ones.
    const html =
      '<aside class="onebox" data-onebox-src="https://example.com/a">' +
      "<h3>Nyt om &oslash;konomi &amp; milj&#248; p&aring; &Aring;rhus &AElig;ble &hellip;</h3>" +
      '<article class="onebox-body"><p>5&nbsp;&euro; p&aring; caf&eacute; &frac12;</p></article></aside>';
    const [onebox] = extractOneboxes(html);

    expect(onebox.title).toBe("Nyt om økonomi & miljø på Århus Æble …");
    expect(onebox.description).toBe("5 € på café ½");
  });

  it("leaves an entity it does not know alone rather than swallowing it", () => {
    const html =
      '<aside class="onebox" data-onebox-src="https://example.com/a"><h3>a &frasl; b</h3></aside>';

    expect(extractOneboxes(html)[0].title).toBe("a &frasl; b");
  });

  it("does not double-decode an escaped entity", () => {
    const html =
      '<aside class="onebox" data-onebox-src="https://example.com/a"><h3>&amp;lt;3</h3></aside>';

    expect(extractOneboxes(html)[0].title).toBe("&lt;3");
  });

  it("falls back to the first link inside when there is no data-onebox-src", () => {
    const html =
      '<aside class="onebox allowlistedgeneric">' +
      '<header class="source"><a href="https://example.com/fallback">example.com</a></header>' +
      '<article class="onebox-body"><h3><a href="https://example.com/other">Titlen</a></h3></article></aside>';

    expect(extractOneboxes(html)).toEqual([
      { url: "https://example.com/fallback", title: "Titlen" },
    ]);
  });

  it("reports an unresolved onebox anchor as URL only", () => {
    const html = '<a href="https://example.com/x" class="onebox">Et eller andet</a>';

    expect(extractOneboxes(html)).toEqual([{ url: "https://example.com/x" }]);
  });

  it("reports an inline onebox the same way", () => {
    const html =
      '<p>se <a href="https://example.com/y" class="inline-onebox">Theta</a> her</p>';

    expect(extractOneboxes(html)).toEqual([{ url: "https://example.com/y" }]);
  });

  it("does not report the anchors inside a card as oneboxes of their own", () => {
    expect(extractOneboxes(RESOLVED_ASIDE)).toHaveLength(1);
  });

  it("excludes a YouTube card — it becomes an embed", () => {
    const html =
      '<aside class="onebox" data-onebox-src="https://www.youtube.com/watch?v=dQw4w9WgXcQ">' +
      "<h3>Rick Astley</h3></aside>" +
      RESOLVED_ASIDE;

    expect(extractOneboxes(html).map((o) => o.url)).toEqual([
      "https://example.com/a",
    ]);
  });

  it("keeps a card's metadata when the same link also appears inline", () => {
    const html = `${RESOLVED_ASIDE}<p><a href="https://example.com/a" class="inline-onebox">Ost</a></p>`;
    const oneboxes = extractOneboxes(html);

    expect(oneboxes).toHaveLength(1);
    expect(oneboxes[0].title).toBe("Ost & brød");
  });

  it("leaves the fields it cannot find undefined", () => {
    const html =
      '<aside class="onebox" data-onebox-src="https://example.com/bare"></aside>';

    expect(extractOneboxes(html)).toEqual([{ url: "https://example.com/bare" }]);
  });

  it("keeps document order across both shapes", () => {
    const html = `<a href="https://a.com" class="onebox">A</a>${RESOLVED_ASIDE}<a href="https://b.com" class="onebox">B</a>`;

    expect(extractOneboxes(html).map((o) => o.url)).toEqual([
      "https://a.com",
      "https://example.com/a",
      "https://b.com",
    ]);
  });
});

describe("extractOneboxUrls", () => {
  it("extracts URLs from onebox links", () => {
    const html =
      '<p>Some text</p><a href="https://example.com/page" class="onebox">Link</a>';
    const urls = extractOneboxUrls(html);

    expect(urls).toEqual(["https://example.com/page"]);
  });

  it("extracts URLs when href comes after class", () => {
    const html =
      '<a class="onebox" href="https://example.com/article">Article</a>';
    const urls = extractOneboxUrls(html);

    expect(urls).toEqual(["https://example.com/article"]);
  });

  it("extracts multiple onebox URLs", () => {
    const html =
      '<a href="https://a.com" class="onebox">A</a> <a href="https://b.com" class="onebox">B</a>';
    const urls = extractOneboxUrls(html);

    expect(urls).toEqual(["https://a.com", "https://b.com"]);
  });

  it("excludes YouTube URLs", () => {
    const html =
      '<a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ" class="onebox">YouTube</a>' +
      '<a href="https://example.com" class="onebox">Example</a>';
    const urls = extractOneboxUrls(html);

    expect(urls).toEqual(["https://example.com"]);
  });

  it("returns empty array when no onebox links", () => {
    const html = '<p>No oneboxes here</p><a href="https://example.com">Normal link</a>';
    const urls = extractOneboxUrls(html);

    expect(urls).toEqual([]);
  });
});

describe("extractAndStripImages — onebox cards", () => {
  const ASIDE = `<aside class="onebox allowlistedgeneric" data-onebox-src="https://example.com/a">
  <header class="source"><img src="/uploads/default/original/1X/fav.png" class="site-icon"><a href="https://example.com/a">Example</a></header>
  <article class="onebox-body"><div class="aspect-image"><img src="/uploads/default/optimized/1X/og_2_690x362.png" class="thumbnail"></div>
  <h3><a href="https://example.com/a">Titlen</a></h3><p>Beskrivelse</p></article></aside>`;

  it("leaves a link preview card and its og:image alone", () => {
    const { html, images } = extractAndStripImages(ASIDE);
    // The linked site's logo is not the post's photo.
    expect(images).toEqual([]);
    expect(html).toContain("og_2_690x362.png");
    expect(html).toContain('class="thumbnail"');
    expect(html).toContain("Titlen");
  });

  it("still strips the author's own images alongside a card", () => {
    const { html, images } = extractAndStripImages(
      `<p><img src="/uploads/default/original/1X/mit-foto.png"></p>${ASIDE}`
    );
    expect(images).toEqual(["/uploads/default/original/1X/mit-foto.png"]);
    expect(html).not.toContain("mit-foto.png");
    expect(html).toContain("og_2_690x362.png");
  });

  it("restores several cards in their original order", () => {
    const { html } = extractAndStripImages(
      `${ASIDE}<p>midt imellem</p>${ASIDE.replace("Titlen", "Anden titel")}`
    );
    expect(html.indexOf("Titlen")).toBeLessThan(html.indexOf("midt imellem"));
    expect(html.indexOf("midt imellem")).toBeLessThan(html.indexOf("Anden titel"));
    expect(html).not.toContain("theta-onebox-");
  });
});

describe("extractAndStripFiles", () => {
  it("extracts a plain attachment link and strips it from the body", () => {
    const { html, files } = extractAndStripFiles(
      '<p>Se bilaget</p><p><a class="attachment" href="/uploads/default/original/1X/hash.pdf">rapport.pdf</a></p>'
    );

    expect(html).toBe("<p>Se bilaget</p>");
    expect(files).toEqual([
      { href: "/uploads/default/original/1X/hash.pdf", filename: "rapport.pdf", ext: "pdf" },
    ]);
  });

  it("handles href-before-class attribute order", () => {
    const { files } = extractAndStripFiles(
      '<a href="/uploads/x.docx" class="attachment">kontrakt.docx</a>'
    );

    expect(files).toEqual([
      { href: "/uploads/x.docx", filename: "kontrakt.docx", ext: "docx" },
    ]);
  });

  it("reads the file size Discourse appends after the link", () => {
    const { html, files } = extractAndStripFiles(
      '<p><a class="attachment" href="/uploads/rapport.pdf">rapport.pdf</a> (149 KB)</p>'
    );

    expect(files).toEqual([
      { href: "/uploads/rapport.pdf", filename: "rapport.pdf", ext: "pdf", size: "149 KB" },
    ]);
    // The now-empty paragraph is cleaned up too.
    expect(html).toBe("");
  });

  it("does not swallow unrelated parenthetical text after the link", () => {
    const { html, files } = extractAndStripFiles(
      '<p><a class="attachment" href="/uploads/rapport.pdf">rapport.pdf</a> (se side 3)</p>'
    );

    expect(files).toEqual([
      { href: "/uploads/rapport.pdf", filename: "rapport.pdf", ext: "pdf" },
    ]);
    expect(html).toBe("<p> (se side 3)</p>");
  });

  it("leaves audio attachment links alone — extractAndStripAudio owns those", () => {
    const html = '<a class="attachment" href="/uploads/klip.mp3">klip.mp3</a>';
    const result = extractAndStripFiles(html);

    expect(result.files).toEqual([]);
    expect(result.html).toBe(html);
  });

  it("decodes HTML entities in the filename", () => {
    const { files } = extractAndStripFiles(
      '<a class="attachment" href="/uploads/a.pdf">Ost &amp; br&#248;d.pdf</a>'
    );

    expect(files[0].filename).toBe("Ost & brød.pdf");
  });

  it("decodes a URL-encoded filename derived from the href when the link has no text", () => {
    const { files } = extractAndStripFiles(
      '<a class="attachment" href="/uploads/Årsrapport%202024.pdf"></a>'
    );

    expect(files[0].filename).toBe("Årsrapport 2024.pdf");
    expect(files[0].ext).toBe("pdf");
  });

  it("falls back to the raw name rather than throwing on a malformed % sequence", () => {
    const { files } = extractAndStripFiles(
      '<a class="attachment" href="/uploads/100%off.pdf"></a>'
    );

    expect(files[0].filename).toBe("100%off.pdf");
  });

  it("extracts several files and keeps document order", () => {
    const html =
      '<p><a class="attachment" href="/uploads/a.pdf">a.pdf</a></p>' +
      '<p><a class="attachment" href="/uploads/b.zip">b.zip</a></p>';
    const { files } = extractAndStripFiles(html);

    expect(files.map((f) => f.filename)).toEqual(["a.pdf", "b.zip"]);
  });
});

/**
 * OSO-501. An attachment and a custom emoji are both `<img>` and nothing else
 * about them is alike: the attachment is a file the message carries and the
 * caller draws a chip for it, the emoji is text the author typed. Quoting a
 * message that is only an emoji used to show "📷 Billede" — an image chip for
 * something that is not an image.
 */
describe("cookedToPlainText", () => {
  it("keeps a custom emoji's shortcode", () => {
    expect(
      cookedToPlainText(
        '<p>hej <img class="theta-emoji" src="/api/v1/media/1/full" alt=":brosten:"></p>',
      ),
    ).toBe("hej :brosten:");
  });

  it("is not empty for a message that is ONLY an emoji", () => {
    // The whole defect: empty here is what made the caller fall back to a
    // label about an image.
    expect(
      cookedToPlainText('<p><img class="theta-emoji" src="/x" alt=":sol:"></p>'),
    ).toBe(":sol:");
  });

  /**
   * OSO-569. The class test was `/\bclass="theta-emoji"/` — the whole
   * attribute, and only the newer of the two classes — so the fix worked for
   * emoji this app wrote and not for the ones the migration brought in. Both
   * cases below fell through to the image branch and read "📷 Billede".
   */
  it("keeps a MIGRATED emoji's shortcode, not just a custom one", () => {
    expect(
      cookedToPlainText('<p><img class="emoji" src="/images/emoji/sun.png" alt=":sol:"></p>'),
    ).toBe(":sol:");
  });

  it("keeps it when the class carries more than one token", () => {
    expect(
      cookedToPlainText('<p><img class="theta-emoji only-emoji" src="/x" alt=":sol:"></p>'),
    ).toBe(":sol:");
  });

  it("still drops an ordinary attachment image", () => {
    expect(
      cookedToPlainText('<p>se her <img src="/api/v1/media/9/full" alt="ferie.jpg"></p>'),
    ).toBe("se her");
  });
});
