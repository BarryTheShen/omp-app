import {
  chatMention,
  expandMentions,
  type ThreadId,
  withAttached,
  withChatsNamed,
} from "@omp-app/contracts";
import { expect, it } from "vitest";
import { withLabels, wordsOf } from "./mentionLabels";
import { type Browsing, stepThroughSent } from "./sentBefore";

/** A box whose Up and Down are pressed. */
function boxOf(sent: string[], value = "") {
  let at: Browsing | null = null;
  const links = new Map<string, string>();
  const box = {
    value,
    goesOut: () => expandMentions(box.value, links),
    press(step: 1 | -1) {
      const next = stepThroughSent(sent, at, box.value, step, links);
      if (next === null) return false;
      at = next.at;
      box.value = next.value;
      return true;
    },
  };
  return box;
}

it("Up after a message found with Up was sent brings that message, not the one before it", () => {
  const sent = ["build", "run the tests"];
  const box = boxOf(sent);
  box.press(-1);
  expect(box.value).toBe("run the tests");
  sent.push(box.value);
  box.value = "";
  box.press(-1);
  expect(box.value).toBe("run the tests");
});

it("goes back through what was sent and down to what was typed, also as older messages are read in", () => {
  const sent = ["b", "c"];
  const box = boxOf(sent, "typed");
  expect(box.press(1)).toBe(false);
  box.press(-1);
  box.press(-1);
  sent.unshift("a");
  box.press(-1);
  expect(box.value).toBe("a");
  expect(box.press(-1)).toBe(true);
  expect(box.value).toBe("a");
  for (const _ of sent) box.press(1);
  expect(box.value).toBe("typed");
  expect(box.press(1)).toBe(false);
});

it("a sent message found again shows the chat it names by its name, and goes out saying which chat that is", () => {
  const chat = "01a2a1c6-9d81-74e2-a0b2-286c66ddb2b0" as ThreadId;
  const typed = `ask ${chatMention(chat, "Home servers")} what it changed`;
  const sent = withAttached(typed, [{ name: "log.txt", size: "1 KB" }]);
  const box = boxOf(["build", wordsOf(withChatsNamed(sent))]);
  box.press(-1);
  expect(box.value).toBe("ask @Home servers what it changed");
  expect(withLabels(typed)).toBe(box.value);
  expect(box.goesOut()).toBe(typed);
  box.press(-1);
  expect(box.value).toBe("build");
});
