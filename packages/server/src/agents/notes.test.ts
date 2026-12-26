import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_NOTES_MAX, type WorkThreadId } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { answerNotesCall, NotesPage } from "./notes";

const DATA = join(import.meta.dir, "../../../../.data");
const NOW = Date.parse("2026-12-26T09:00:00Z");
const ends: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});

async function page(dir?: string) {
  await Bun.write(join(DATA, ".keep"), "");
  const folder = dir ?? (await mkdtemp(join(DATA, "notes-")));
  if (dir === undefined) ends.push(() => removeTree(folder));
  const unreadable: string[] = [];
  const notes = new NotesPage(
    join(folder, "notes.json"),
    () => NOW,
    (why) => unreadable.push(why),
  );
  let calls = 0;
  const say = async (call: unknown, as = `call-${++calls}`) => {
    const from = { thread: "mxjob00000001" as WorkThreadId, call: as };
    const { content, isError } = await answerNotesCall(notes, call, from);
    const [said] = content;
    return `${isError === true ? "NO: " : ""}${said?.type === "text" ? said.text : ""}`;
  };
  const texts = async () => (await notes.lines()).map(({ id, text }) => `${id} ${text}`);
  return { folder, notes, say, texts, unreadable };
}

describe("the notes one job leaves for the next", () => {
  test("lines are added, changed and dropped by their id, and are there after a restart", async () => {
    const { folder, say, texts, notes } = await page();
    expect(await say({ action: "add", text: "  The board asks\n  for a sign-in. " })).toBe(
      "Kept as n1. The page now:\n\n- n1 (2026-12-26, thread mxjob00000001): The board asks for a sign-in.",
    );
    await say({ action: "add", text: "Ask Kim about dates." });
    expect(await say({ action: "change", id: "n1", text: "The board is open now." })).toStartWith(
      "n1 is changed. The page now:",
    );
    expect(await say({ action: "drop", id: "n2" })).toStartWith("n2 is gone.");
    expect(await notes.lines()).toEqual([
      {
        id: "n1",
        text: "The board is open now.",
        at: NOW,
        thread: "mxjob00000001" as WorkThreadId,
      },
    ]);

    const after = await page(folder);
    // A number that was given once is never another line's.
    await after.say({ action: "add", text: "Third." });
    expect(await after.texts()).toEqual(["n1 The board is open now.", "n3 Third."]);
    await after.say({ action: "drop", id: "n1" });
    expect(await after.say({ action: "drop", id: "n3" })).toBe(
      "n3 is gone. There are no notes now.",
    );
    expect(await texts()).toEqual(["n1 The board is open now."]);
  });

  test("two jobs writing at once lose nothing, and a call asked again writes no second line", async () => {
    const { say, texts } = await page();
    await Promise.all(["a", "b", "c", "d"].map((text) => say({ action: "add", text })));
    expect(await texts()).toEqual(["n1 a", "n2 b", "n3 c", "n4 d"]);
    await say({ action: "add", text: "once" }, "same");
    expect(await say({ action: "add", text: "once" }, "same")).toStartWith("Kept as n5.");
    expect((await texts()).length).toBe(5);
  });

  test("what has no room or says nothing is refused, with why, and changes nothing", async () => {
    const { say, texts } = await page();
    expect(await say({ action: "add", text: " \n " })).toBe(
      "NO: Say what the line should hold (text).",
    );
    expect(await say({ action: "add", text: "x".repeat(501) })).toContain("this one has 501");
    expect(await say({ action: "change", text: "x" })).toBe('NO: "change" needs the line\'s id.');
    expect(await say({ action: "drop", id: "n9" })).toStartWith("NO: There is no line n9.");
    expect(await say({ action: "wipe" })).toBe("NO: The call was not understood.");
    for (let left = AGENT_NOTES_MAX; left > 0; left -= 500)
      await say({ action: "add", text: "y".repeat(500) });
    const full = await say({ action: "add", text: "one more" });
    expect(full).toStartWith("NO: The page is full: 8 characters too many.");
    // A shorter line in place of a long one has room.
    expect(await say({ action: "change", id: "n1", text: "short" })).toStartWith("n1 is changed.");
    expect(await say({ action: "add", text: "one more" })).toStartWith("Kept as n9.");
    expect((await texts()).length).toBe(9);
  });

  test("a file that cannot be read is put aside and said, and the page begins anew", async () => {
    const { folder, say, texts, unreadable } = await page();
    await writeFile(join(folder, "notes.json"), "{ not json");
    expect(await texts()).toEqual([]);
    expect(unreadable).toHaveLength(1);
    await say({ action: "add", text: "new" });
    expect((await readdir(folder)).filter((name) => name.includes("unreadable"))).toHaveLength(1);
  });
});
