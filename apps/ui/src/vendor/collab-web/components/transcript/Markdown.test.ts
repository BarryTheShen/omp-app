import type { ThreadNames } from "@omp-app/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
	FigureContext,
	headingFor,
	headingIndex,
	headingSlug,
	Markdown,
	renderStreamingMarkdown,
	withThreads,
} from "./Markdown";

/** The transcript's markup for a whole text, as a finished message gets it. */
const render = (text: string): string => renderStreamingMarkdown(text, { source: "", html: "" }).html;

describe("images in a reply", () => {
  test("an image is a link to its address, never one the page fetches by itself", () => {
    const html = render("Done. ![status](https://example.invalid/p.png?d=VALUE)");
    expect(html).not.toContain("<img");
    expect(html).toContain('<a href="https://example.invalid/p.png?d=VALUE"');
    expect(html).toContain('rel="noopener noreferrer">Image: status</a>');
    // With no words for it, the link says what it is.
    expect(render("![](https://example.invalid/q.png)")).toContain(">Image</a>");
  });

  test("an image of a file opens in the app's viewer; one the page may not follow is its words only", () => {
    expect(render("![plot](out/plot.png)")).toContain('data-file="out/plot.png"');
    for (const href of ["javascript:alert(1)", "data:image/png;base64,AAAA"]) {
      const html = render(`![x](${href})`);
      expect(html).not.toContain("<img");
      expect(html).not.toContain("<a");
      expect(html).toContain("Image: x");
    }
  });
});

test("a link by reference finds its address past a figure or a picture, which cuts the text in runs", () => {
  const drawing = {
    Figure: () => "<figure>",
    Picture: () => "<picture>",
    chartsDrawn: () => undefined,
    chartPending: () => undefined,
  };
  const drawn = (text: string): string =>
    renderToStaticMarkup(createElement(FigureContext, { value: drawing }, createElement(Markdown, { text })));
  const words = "As [the docs][1] say.";
  const end = "```sh\n[not]: https://in.code/\n```\n\n[1]: https://example.com/docs\n";
  for (const between of ["```svg\n<svg></svg>\n```", "![plot](out/plot.png)"]) {
    const html = drawn(`${words}\n\n${between}\n\nMore, [again][1].\n\n${end}`);
    expect(html.match(/href="https:\/\/example.com\/docs"/g)).toHaveLength(2);
    expect(html).not.toContain("[1]");
  }
});

describe("references to a SiYuan block", () => {
  test("a block's link is a reference chip the host shows; other siyuan: links stay text", () => {
    const html = render("See [the plan's goal](siyuan://blocks/20261105162647-ghq0f0w).");
    expect(html).toContain('class="tr-ref" data-ref="siyuan://blocks/20261105162647-ghq0f0w"');
    expect(html).toContain(">the plan&#39;s goal</a>");
    expect(html).not.toContain('href="siyuan:');
    for (const href of ["siyuan://notebooks/x", "siyuan://blocks/123", "siyuan://blocks/20261105162647-GHQ0F0W"]) {
      const plain = render(`[x](${href})`);
      expect(plain).not.toContain("<a");
      expect(plain).toContain("x");
    }
  });
});

describe("references to a passage of a web page", () => {
  test("a link with a text fragment is a reference chip; a plain web link stays a link to a new tab", () => {
    const passage = "https://example.com/doc#:~:text=the%20rule,applies";
    const html = render(`As [the docs say](${passage}).`);
    expect(html).toContain(`class="tr-ref" data-ref="${passage}"`);
    expect(html).toContain('title="Show on the page"');
    const plain = render("[the docs](https://example.com/doc#intro)");
    expect(plain).not.toContain("tr-ref");
    expect(plain).toContain('target="_blank"');
    expect(render("[x](javascript:alert(1)#:~:text=x)")).not.toContain("tr-ref");
  });
});

describe("links to a Workbench thread", () => {
  test("an omp-thread: link opens the thread in the app, never as an address; a bad id stays text", () => {
    // A title's brackets come as entities (the briefing writes them so): `\[…\]` would read as a formula.
    const html = render("- [Native desktop &#91;Qt&#93;](omp-thread:mx772rugka1b7v) · omp-app");
    expect(html).toContain('class="tr-thread" data-thread="mx772rugka1b7v"');
    // The page shows the entities as "[Qt]"; no formula is made of them.
    expect(html).toContain(">Native desktop &#91;Qt&#93;</a>");
    expect(html).not.toContain("katex");
    expect(html).not.toContain('href="omp-thread:');
    for (const href of ["omp-thread:", "omp-thread:x/../y", "omp-thread:<b>"]) {
      expect(render(`[x](${href})`)).not.toContain("data-thread");
    }
  });

  const known: ThreadNames = new Map([
    ["mx7y5amsdbdvu2", "Backups & restores"],
    ["mx772rugka1b7v", "The disk is almost full"],
    ["mx1111aaaa2222", null],
  ]);
  const named = (text: string): string => withThreads(known, () => render(text));
  const words = (text: string): string => named(text).replace(/<[^>]*>/g, "").trim();

  test("a known thread's id stands in the text as its name, a link to it", () => {
    expect(named("Fixed (thread mx7y5amsdbdvu2).")).toBe(
      '<p>Fixed (thread <a href="#" class="tr-thread" data-thread="mx7y5amsdbdvu2" title="Open the thread: Backups &amp; restores">Backups &amp; restores</a>).</p>\n',
    );
    // In code, as replies often write ids, and within bold words.
    expect(words("See `mx772rugka1b7v`, **or `mx7y5amsdbdvu2`:**")).toBe(
      "See The disk is almost full, or Backups &amp; restores:",
    );
    expect(named("See `mx772rugka1b7v`.")).not.toContain("<code>");
    // A line that says the name already does not say it twice.
    expect(words('**"The disk is almost full"** (`mx772rugka1b7v`)')).toBe(
      "&quot;The disk is almost full&quot; (thread)",
    );
    // Nor one whose name follows, as the app's notices write it.
    expect(words('Thread mx772rugka1b7v "The disk is almost full": the person wrote:')).toBe(
      "Thread The disk is almost full: the person wrote:",
    );
    // In the chart under a table as in the table.
    const table = named("| Thread | n |\n|---|---|\n| `mx772rugka1b7v` | 5 |\n| other | 7 |");
    expect(table.match(/The disk is almost full/g)?.length).toBeGreaterThanOrEqual(2);
    expect(table.replace(/data-thread="[^"]*"/g, "")).not.toContain("mx772rugka1b7v");
    // Only its id is known: the id, in code where it was.
    expect(named("See `mx1111aaaa2222`.")).toContain(
      'data-thread="mx1111aaaa2222" title="Open the thread"><code>mx1111aaaa2222</code></a>',
    );
  });

  test("unknown ids, parts of words, paths and addresses, code with more in it and link words stay text", () => {
    for (const text of [
      "`mx772rugka1b7v and more`",
      "an unknown id mx0000000000aa",
      "xmx7y5amsdbdvu2 and mx7y5amsdbdvu2z",
      "threads/mx7y5amsdbdvu2.files/e1-1.jpg and id=mx7y5amsdbdvu2",
      "https://example.com/threads/mx7y5amsdbdvu2",
      "a\\_mx7y5amsdbdvu2",
    ])
      expect(named(text)).not.toContain("data-thread");
    // Inside a link's words: the link alone, never a link in a link.
    const inLink = named("[about mx7y5amsdbdvu2](https://example.com/)");
    expect(inLink).not.toContain("data-thread");
    expect(inLink).toContain(">about mx7y5amsdbdvu2</a>");
    expect(named('[`mx772rugka1b7v` "The disk is almost full"](https://example.com/)')).toContain(
      "><code>mx772rugka1b7v</code> &quot;The disk is almost full&quot;</a>",
    );
    // No known threads: the text as before.
    expect(render("thread mx7y5amsdbdvu2")).not.toContain("data-thread");
  });
});

describe("links to a heading of the same text", () => {
  test("headings carry GitHub's anchors, in any script", () => {
    expect(headingSlug("For AI agents")).toBe("for-ai-agents");
    expect(headingSlug("中文")).toBe("中文");
    expect(headingSlug("johnny: your server, and how to reach it with Tailscale")).toBe(
      "johnny-your-server-and-how-to-reach-it-with-tailscale",
    );
    expect(headingSlug("Step 2 — `ssh` in")).toBe("step-2--ssh-in");
    expect(render("## For **AI** agents")).toContain('<h2 data-heading="for-ai-agents">');
  });

  test("a #section link stays in the page, never a new tab", () => {
    const html = render("[中文](#中文) · [For AI agents](#for-ai-agents)");
    expect(html).toContain('<a href="#for-ai-agents" data-anchor="for-ai-agents">For AI agents</a>');
    expect(html).toContain('data-anchor="中文"');
    expect(html).not.toContain('target="_blank"');
  });

  test("the link finds its heading past a figure or a picture, which cuts the text in runs", () => {
    const heading = (slug: string) => ({ getAttribute: () => slug });
    const [contents, setup] = [heading("contents"), heading("setup")];
    const whole = { querySelectorAll: () => [contents, setup] };
    const run = {
      closest: (selector: string) => (selector === ".tr-mdx" ? whole : null),
      querySelectorAll: () => [contents],
    };
    expect(headingFor(run as unknown as Element, "setup")).toBe(setup);
    const alone = { ...run, closest: () => null };
    expect(headingFor(alone as unknown as Element, "contents")).toBe(contents);
  });

  test("the link finds its heading, repeated headings numbered as GitHub numbers them", () => {
    const html = render("# Notes\n\none\n\n# Notes\n\ntwo\n\n## 中文\n\nthree");
    const slugs = [...html.matchAll(/data-heading="([^"]*)"/g)].map((match) => match[1] ?? "");
    expect(slugs).toEqual(["notes", "notes", "中文"]);
    expect(headingIndex(slugs, "notes")).toBe(0);
    expect(headingIndex(slugs, "notes-1")).toBe(1);
    // A browser sends the fragment percent-encoded.
    expect(headingIndex(slugs, encodeURIComponent("中文"))).toBe(2);
    expect(headingIndex(slugs, "missing")).toBe(-1);
  });
});
