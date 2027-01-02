import { type BrowserUse, ThreadId } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { cardOf, shownUses } from "./uses";

const use = (chat: string, more: Partial<BrowserUse> = {}): BrowserUse => ({
  chat: ThreadId.parse(chat),
  title: `The ${chat}`,
  state: "works",
  always: false,
  at: "one",
  doing: "Typing in “Rule name”",
  tabs: [{ id: "one", url: "https://mail.test/", title: "Mail" }],
  finished: null,
  ...more,
});

test("a card offers what fits what its chat does now", () => {
  const offers = (more: Partial<BrowserUse>) => cardOf(use("mail", more), "Edge on laptop").does;
  expect(offers({ state: "asked" })).toEqual(["deny", "always", "allow"]);
  expect(offers({})).toEqual(["take", "stop"]);
  expect(offers({ state: "paused" })).toEqual(["give", "stop"]);
  // Busy with something else, and at rest, there is nothing to take over.
  expect(offers({ doing: null })).toEqual(["end"]);
  expect(offers({ state: "rests", doing: null })).toEqual(["end"]);
  expect(offers({ state: "stopped", always: true, tabs: [] })).toEqual(["end"]);
});

test("a finished chat's card names what it kept for the person, and has nothing to close without it", () => {
  const finished = { at: Date.UTC(2027, 0, 1, 12), closed: 2 };
  const kept = cardOf(use("mail", { state: "finished", finished }), "Edge on laptop");
  expect(kept.tabs).toEqual({ title: "Kept for you", folded: false });
  expect(kept.does).toEqual(["close", "end"]);
  expect(kept.lines.at(-1)).toContain("2 tabs closed.");
  const all = cardOf(use("mail", { state: "finished", finished, tabs: [] }), "Edge on laptop");
  expect(all).toMatchObject({ tabs: null, does: ["end"] });
});

test("a request says why, and what it waits for while the browser is away", () => {
  const asks = use("mail", { state: "asked", doing: "Opening the mail rules" });
  expect(cardOf(asks, "Edge on laptop").lines[0]).toBe(
    "Edge on laptop. Reason: Opening the mail rules.",
  );
  expect(cardOf(asks, null).lines[0]).toBe(
    "Your browser is not connected now. The chat continues when you open it. Reason: Opening the mail rules.",
  );
});

test("what needs the person stands first, and a press shows before the server answers", () => {
  const [mail, forms, notes] = [
    use("mail", { state: "rests", doing: null }),
    use("forms"),
    use("notes", { state: "asked" }),
  ];
  const shown = (...presses: Parameters<typeof shownUses>[1][number][]) =>
    shownUses([mail, forms, notes], presses).map(({ chat, state }) => `${chat} ${state}`);
  expect(shown()).toEqual(["notes asked", "forms works", "mail rests"]);
  expect(shown({ on: notes.chat, as: "deny" })).toEqual(["forms works", "mail rests"]);
  expect(shown({ on: notes.chat, as: "deny" }, { on: forms.chat, as: "take" })).toEqual([
    "forms paused",
    "mail rests",
  ]);
  // A chat that is always allowed may come back after Stop: its card stays.
  expect(shown({ on: forms.chat, as: "stop" })).toEqual(["notes asked", "mail rests"]);
  expect(
    shownUses([{ ...forms, always: true }], [{ on: forms.chat, as: "stop" }]).map(
      ({ state }) => state,
    ),
  ).toEqual(["stopped"]);
});
