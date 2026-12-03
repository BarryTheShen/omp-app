import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/chat/asks";
import * as qt from "../qml/asks.mjs";

// The desktop app's question card follows the web app's rules: each function of `qml/asks.mjs` gives what the web
// app's `asks.ts` gives, on questions and answers of every kind.

const one = [{ id: "color", question: "Which colour?", options: [{ label: "Red" }, { label: "Blue" }] }];
const lone = [{ ...one[0], multi: true }];
const three = [
  { id: "a", header: "Colour", question: "Which colour?", options: [{ label: "Red" }, { label: "Blue" }] },
  { id: "b", question: "Which sizes?", options: [{ label: "S" }, { label: "M" }], multi: true },
  { id: " ", question: "Anything else?", options: [] },
];
const nothing = { picked: [], typed: undefined, note: undefined };
const answers = [
  [],
  [nothing, nothing, nothing],
  [{ picked: ["Red"], typed: undefined, note: undefined }, nothing, nothing],
  [{ picked: [], typed: "  green  ", note: " why not " }, { picked: ["S", "M"], typed: undefined, note: "" }, nothing],
  [
    { picked: ["Blue"], typed: undefined, note: undefined },
    { picked: ["M"], typed: "XL", note: undefined },
    { picked: [], typed: "no", note: undefined },
  ],
  [{ picked: [], typed: "   ", note: undefined }, nothing, nothing],
];

describe("omp's questions as the web app's card asks them", () => {
  test("what counts as an answer, and its summary", () => {
    for (const all of answers)
      for (const chosen of [...all, undefined]) {
        expect(qt.isAnswered(chosen)).toBe(web.isAnswered(chosen));
        if (chosen !== undefined) expect(qt.answerSummary(chosen)).toBe(web.answerSummary(chosen));
      }
  });

  test("names, Review's line and what Submit sends", () => {
    for (const questions of [one, lone, three]) {
      questions.forEach((question, index) => {
        expect(qt.questionName(question, index)).toBe(web.questionName(question, index));
      });
      for (const all of answers) {
        expect(qt.reviewLine(questions, all)).toEqual(web.reviewLine(questions, all));
        expect(qt.askAnswer(questions, all)).toEqual(web.askAnswer(questions, all));
        expect(qt.canSubmitAsk(questions, all)).toBe(web.canSubmitAsk(questions, all));
      }
    }
  });

  test("the button to go on on every tab", () => {
    for (const questions of [one, lone, three])
      for (const all of answers)
        for (let tab = 0; tab <= questions.length; tab += 1)
          expect(qt.goOnStep(questions, all, tab)).toEqual(web.goOnStep(questions, all, tab));
  });

  test("the countdown", () => {
    for (const seconds of [0, 5, 59, 60, 61, 600, 3599]) expect(qt.clock(seconds)).toBe(web.clock(seconds));
  });
});
