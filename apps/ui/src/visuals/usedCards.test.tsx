import { figureKey, type UiReply, type UiTree } from "@omp-app/visuals";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FigureContext, Markdown } from "../vendor/collab-web/components/transcript/Markdown";
import { Figure } from "./Figure";
import type { CardRun } from "./sandbox";
import { UsedCards, usedCards } from "./usedCards";

const drawing = {
  Figure,
  Picture: () => null,
  chartsDrawn: () => undefined,
  chartPending: () => undefined,
};
const field = (value: string): UiTree => ({ type: "Input", props: { value }, children: [] });

function program(): CardRun & { say(reply: UiReply): void; ended: boolean } {
  let listen: (reply: UiReply) => void = () => undefined;
  return {
    ended: false,
    say: (reply) => listen(reply),
    call: () => undefined,
    hear(next) {
      listen = next;
    },
    stop() {
      this.ended = true;
    },
  };
}

it("draws a card scrolled back to with what was typed into it, in its own reply only", () => {
  const source = '<Input label="Where to?" />';
  usedCards.keep(`17:1 ${figureKey("ui", source)}`, { run: program(), tree: field("the lake") });
  const reply = (began: number) =>
    renderToStaticMarkup(
      <FigureContext value={drawing}>
        <Markdown text={`Pick one:\n\n\`\`\`ui\n${source}\n\`\`\``} reply={began} />
      </FigureContext>,
    );
  expect(reply(17)).toContain('value="the lake"');
  expect(reply(18)).toContain("Building…");
});

it("ends the program of the card left longest ago, and of one that fails out of sight", () => {
  const cards = new UsedCards();
  const programs = Array.from({ length: 7 }, program);
  programs.forEach((run, at) => {
    cards.keep(String(at), { run, tree: field("") });
  });
  expect(programs.map((run) => run.ended)).toEqual([true, ...Array(6).fill(false)]);
  programs[1]?.say({ kind: "tree", tree: field("late") });
  programs[2]?.say({ kind: "error", message: "The card stopped responding" });
  expect(cards.take("1")?.tree).toEqual(field("late"));
  expect(cards.take("2")).toBeUndefined();
  expect(programs[2]?.ended).toBe(true);
});
