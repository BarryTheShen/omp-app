import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/chat/asks";
import * as webForm from "../../ui/src/chat/form-answer";
import { HalfAnswers, writtenText } from "../../ui/src/chat/keptAnswers";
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

const option = (text, checked = false, disabled = false) => ({ label: [{ text }], checked, disabled });
const choice = (extra) => ({
  kind: "choice", question: "", multi: false, select: false, other: true, label: [], required: true,
  options: [option("A", true), option("B", true), option("C", false, true)], ...extra,
});
const text = (extra) => ({
  kind: "text", question: "", type: "text", multiline: false, label: [], value: "x", placeholder: "", required: false, rows: 1, ...extra,
});

describe("omp's form as the web app's card fills, checks and answers it", () => {
  const choices = [choice({}), choice({ multi: true }), choice({ multi: true, other: false }), choice({ required: false }), choice({ multi: true, options: [option("A")] })];
  const texts = [
    text({}), text({ required: true }), text({ type: "number", min: 1, max: 8 }), text({ type: "range" }), text({ minLength: 3, maxLength: 5 }),
    text({ type: "email" }), text({ type: "url" }), text({ pattern: "[a-z]+" }), text({ pattern: "(" }), text({ pattern: "a{40}|b{40}|c{40}|d{40}|e{40}" }),
  ];
  const typed = ["", "  ", "many", "0", "3", "9", "abc", "abcdef", "abc1", "me", "me@here.org", "here.org", "https://here.org/a?b#c", "http://", "https:// x", "https://me:pw@here.org:80", "mailto:me@here.org", "http:here"];

  test("what the fields open with, and each check", () => {
    const fields = [...choices, ...texts];
    expect(qt.initialValues(fields)).toEqual(webForm.initialValues({ sections: [], fields }));
    for (const field of choices)
      for (const value of [{ checked: [], other: undefined }, { checked: [2], other: " " }, { checked: [], other: "own" }, { checked: [0], other: undefined }])
        expect(qt.fieldError(field, value)).toBe(webForm.fieldError(field, value));
    for (const field of texts)
      for (const words of typed) expect([field, words, qt.fieldError(field, { text: words })]).toEqual([field, words, webForm.fieldError(field, { text: words })]);
  });

  test("what Submit sends, with a deck's verdicts", () => {
    const fields = [choice({}), choice({ other: false }), text({})];
    const values = [{ checked: [], other: "own" }, { checked: [1], other: "gone" }, { text: "words" }];
    const card = { name: "", question: "", blocks: [], yes: "Yes", no: "No" };
    for (const cards of [[], [card, card, card]])
      expect(qt.formAnswer(fields, values, cards, [true, false])).toEqual(webForm.formAnswer({ sections: [], fields, cards }, values, [true, false]));
  });
});

test("an answer of your own is there again after a click on an option beside it", () => {
  const typed = { ...qt.withOther(qt.NOTHING_CHOSEN, true, []), typed: "neither, and here is why" };
  const slipped = qt.withOther(typed, false, ["SQLite"]);
  // It does not go with the option.
  expect(slipped).toMatchObject({ picked: ["SQLite"], typed: undefined });
  expect(qt.withOther(slipped, true, [])).toMatchObject({ picked: [], typed: "neither, and here is why" });
  expect(qt.withOther(qt.NOTHING_CHOSEN, true, []).typed).toBe("");
});

test("so it is in a form, and it does not go beside the option", () => {
  const typed = { ...qt.formOther({ checked: [], other: undefined }, true, []), other: "neither" };
  const slipped = qt.formOther(typed, false, [1]);
  expect(slipped).toMatchObject({ checked: [1], other: undefined });
  expect(qt.formOther(slipped, true, [])).toMatchObject({ checked: [], other: "neither" });
});

test("answers half given are kept as the web keeps them", () => {
  const files = [{ text: "" }, { text: "" }] as const;
  const store = { keptAnswers: () => files[0].text, keepAnswers: (text: string) => (files[0].text = text) };
  const theirs = new HalfAnswers(() => ({
    getItem: () => files[1].text || null,
    setItem: (_key, text) => (files[1].text = text),
  }));
  const question = (chat: string, id: string, asked = "one") => ({ chat, id, asked });
  for (let at = 0; at < 25; at += 1) {
    qt.keepHalf(store, question("c", String(at)), { at, typed: "a" }, { at });
    theirs.keep(question("c", String(at)), { at, typed: "a" }, { at });
  }
  qt.forgetHalf(store, question("c", "24"));
  theirs.forget("c", "24");
  expect(JSON.parse(files[0].text)).toEqual(JSON.parse(files[1].text));
  for (const [chat, id, asked] of [["c", "24", "one"], ["c", "23", "one"], ["c", "23", "two"], ["d", "23", "one"], ["c", "0", "one"]])
    expect(qt.halfGiven(store, question(chat, id, asked))).toEqual(theirs.read(chat, id, asked));
  for (const text of [undefined, "", "a key", "two\nlines", "\none line\n"]) expect(qt.writtenText(text)).toBe(writtenText(text));
});
