import { describe, expect, test } from "bun:test";
import { findPlaces, guideText, pageOf } from "./guide";

const page = pageOf(
  [
    "# Using the app",
    "",
    "What it is for.",
    "",
    "## Chats",
    "",
    "- **Rename** gives a chat another name every time.",
    "- **Pin** keeps a chat on top; see [the list](#the-list).",
    "  - A pinned one stays every day.",
    "",
    "### Reminders",
    "",
    "A chat wakes at a time you set.",
    "",
    "```bash",
    "# no heading",
    "omp-app every day",
    "```",
    "",
    "## Files",
    "",
    "| File | What |",
    "| --- | --- |",
    "| `pins.json` | The pinned chats of every day. |",
  ].join("\n"),
);

describe("omp-app guide", () => {
  test("a page is its paragraphs, list items with what stands in them, table rows and code, under their headings", () => {
    expect(page.title).toBe("Using the app");
    expect(page.parts).toEqual(["Chats", "Files"]);
    expect(page.places.map(({ under, text }) => [under.join(" › "), text])).toEqual([
      ["Using the app", "What it is for."],
      ["Using the app › Chats", "- Rename gives a chat another name every time."],
      [
        "Using the app › Chats",
        "- Pin keeps a chat on top; see the list.\n  - A pinned one stays every day.",
      ],
      ["Using the app › Chats › Reminders", "A chat wakes at a time you set."],
      ["Using the app › Chats › Reminders", "```bash\n# no heading\nomp-app every day\n```"],
      ["Using the app › Files", "| File | What |"],
      ["Using the app › Files", "| `pins.json` | The pinned chats of every day. |"],
    ]);
  });

  test("a rare word counts more than a common one, in any of its forms", () => {
    expect(findPlaces([page], ["wakes", "up", "every"])[0]?.text).toBe(
      "A chat wakes at a time you set.",
    );
    expect(findPlaces([page], ["renamed"])[0]?.text).toContain("Rename");
    expect(findPlaces([page], ["the", "a"])).not.toEqual([]);
    // What only stands under a heading that has it says something else.
    expect(findPlaces([page], ["reminders"])).toEqual([]);
  });

  test("a theme is not looked for as them", () => {
    const look = pageOf("# Look\n\nKeep them.\n\nChoose a theme among many others here.\n");
    for (const word of ["theme", "themes"])
      expect(findPlaces([look], [word]).map(({ text }) => text)).toEqual([
        "Choose a theme among many others here.",
      ]);
  });

  test("words it does not have say what it covers instead, and so do none", () => {
    expect(guideText(["microwave"], [page])).toBe(
      "Nothing in the guide has “microwave”. Other words may find it; this is what it covers:\n\nUsing the app: Chats · Files",
    );
    expect(guideText([], [page])).toEndWith("Using the app: Chats · Files");
  });

  test("places that have only some of the words are said to be the nearest, not the answer", () => {
    const nearest = guideText(["rename", "microwave"], [page]);
    expect(nearest).toStartWith("No place in the guide has all of “rename microwave”.");
    expect(nearest).toContain("Rename gives a chat another name");
    expect(guideText(["rename", "chat"], [page])).toStartWith("Using the app › Chats\n");
  });

  test("a long paragraph shows what stands around the words", () => {
    const long = pageOf(
      `# Long\n\n${"Something else. ".repeat(200)}The wake-up stands here. ${"More. ".repeat(500)}`,
    );
    const text = guideText(["wake-up"], [long]);
    expect(text).toContain("The wake-up stands here.");
    expect(text.length).toBeLessThan(2_000);
  });

  test("a page with the line ends of Windows has the same headings and places", () => {
    const page = "# Chats\n\n## Pause\n\nIt waits.\n\n- one\n- two\n";
    expect(pageOf(page.replaceAll("\n", "\r\n"))).toEqual(pageOf(page));
    expect(pageOf(page).parts).toEqual(["Pause"]);
  });

  test("the app's own pages answer", () => {
    expect(guideText(["pause", "a", "chat"])).toContain("Pause a chat");
    expect(guideText(["pair", "device"])).toContain("Other devices");
    expect(guideText(["feature", "requests"])).toContain("Takes feature requests");
    expect(guideText(["plan", "yes", "before", "build"])).toContain("Your yes before a build");
  });
});
