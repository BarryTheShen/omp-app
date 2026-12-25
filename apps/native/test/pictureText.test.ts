import { expect, test } from "bun:test";
import { picturesAsLinks, picturesOn } from "../src/pictureText";

test("a line of the folder's own pictures is drawn; any other picture is not", () => {
  expect(picturesOn("![The new page](/home/me/docs/look.png)")).toEqual([
    { href: "/home/me/docs/look.png", alt: "The new page" },
  ]);
  expect(picturesOn('  ![](a.jpg) ![b](<two words.PNG> "a title") ')).toEqual([
    { href: "a.jpg", alt: "" },
    { href: "two words.PNG", alt: "b" },
  ]);
  for (const line of [
    "![elsewhere](https://example.com/look.png)",
    "![a page](docs/look.svg)",
    "See ![this](a.png)",
    "- ![in a list](a.png)",
    "    ![in code](a.png)",
    "![not ended](a.png",
    "",
  ])
    expect(picturesOn(line)).toBeNull();
});

test("what is not drawn is a link: no address in a reply is fetched by itself", () => {
  expect(picturesAsLinks('See ![the map](https://a.test/x.png?key=1 "Map") and ![](b.png).')).toBe(
    'See [Image: the map](https://a.test/x.png?key=1 "Map") and [Image](b.png).',
  );
  // A badge: the picture is a link's words, and the link stays.
  expect(picturesAsLinks("[![Build](https://ci.test/badge.svg)](https://ci.test/run)")).toBe(
    "[Image: Build](https://ci.test/run)",
  );
});

test("pictures written in code stay as they are", () => {
  const code = "```md\n![a](https://a.test/x.png)\n```";
  expect(picturesAsLinks(`${code}\n\nand \`![b](c.png)\` and ![d](e.png)`)).toBe(
    `${code}\n\nand \`![b](c.png)\` and [Image: d](e.png)`,
  );
  // A block still being written.
  const open = "~~~\n![a](https://a.test/x.png)\n";
  expect(picturesAsLinks(open)).toBe(open);
});
