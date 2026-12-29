import { expect, test } from "bun:test";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { withAppNotice } from "@omp-app/contracts";
import { LAST_MESSAGES_TYPE, lastMessages, lastMessagesText } from "./last-messages";

const START = Date.parse("2026-12-28T10:00:00Z");
let made = 0;

const entry = (rest: object): SessionEntry => {
  made += 1;
  const timestamp = new Date(START + made * 60_000).toISOString();
  return { id: `e${made}`, parentId: null, timestamp, ...rest } as unknown as SessionEntry;
};
const person = (text: string): SessionEntry =>
  entry({ type: "message", message: { role: "user", content: [{ type: "text", text }] } });
/** The chat's words with a tool call after them, as at a step. */
const step = (text: string): SessionEntry =>
  entry({
    type: "message",
    message: {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "hm" },
        ...(text === "" ? [] : [{ type: "text", text }]),
        { type: "toolCall", id: "t", name: "bash", arguments: {} },
      ],
    },
  });
const result = (): SessionEntry =>
  entry({
    type: "message",
    message: { role: "toolResult", content: [{ type: "text", text: "ok" }] },
  });
const done = (text: string): SessionEntry =>
  entry({ type: "message", message: { role: "assistant", content: [{ type: "text", text }] } });
const said = (entries: readonly SessionEntry[], keptFrom = "none"): string[] =>
  lastMessages(entries, keptFrom).map(({ by, text }) => `${by}: ${text}`);

test("what the person wrote, the chat's first words after it and its last ones; not its steps, nor what programs sent", () => {
  const entries = [
    person("Mend the sync"),
    step(""),
    result(),
    step("I look at the log first."),
    result(),
    step("Now the tests."),
    result(),
    done("It is mended."),
    person(withAppNotice("gpu-queue", "Job 7 ended.")),
    step("Job 7 is over."),
    result(),
    done("Its numbers are in the table."),
    person(withAppNotice("thread", "In thread t1 the user wrote:\n\n  Which table?")),
    done("The one in the report."),
    entry({
      type: "message",
      message: { role: "user", synthetic: true, content: [{ type: "text", text: "Go on." }] },
    }),
    // As a plugin says it in a pi chat.
    entry({
      type: "message",
      message: { role: "user", attribution: "agent", content: [{ type: "text", text: "Go on." }] },
    }),
  ];
  expect(said(entries)).toEqual([
    "user: Mend the sync",
    "chat: I look at the log first.",
    "chat: It is mended.",
    "chat: Its numbers are in the table.",
    "thread: In thread t1 the user wrote:\n\n  Which table?",
    "chat: The one in the report.",
  ]);
  // A message written while the chat worked, each with the words that answered it.
  const steered = [person("One"), step("On one."), person("Two"), step("On two."), done("Both.")];
  expect(said(steered)).toEqual([
    "user: One",
    "chat: On one.",
    "user: Two",
    "chat: On two.",
    "chat: Both.",
  ]);
});

test("what the page added to a message stays out; one that is only that is none", () => {
  const context =
    '\n\n<host-context host="browser" kind="page" title="T" uri="https://example.com">\n</host-context>';
  expect(said([person(`Look at this${context}`)])).toEqual(["user: Look at this"]);
});

test("those that stand in the chat as they were are left out, and count for how far it goes back", () => {
  const entries = Array.from({ length: 12 }, (_, at) => [
    person(`Question ${at}`),
    done(`Answer ${at}`),
  ]).flat();
  // The last two exchanges were kept.
  const kept = entries.at(-4)?.id ?? "";
  expect(said(entries, kept)).toEqual([
    "user: Question 7",
    "chat: Answer 7",
    "user: Question 8",
    "chat: Answer 8",
    "user: Question 9",
    "chat: Answer 9",
  ]);
  // All of it was summarised.
  expect(said(entries)).toHaveLength(10);
  expect(said(entries, entries[0]?.id)).toEqual([]);
});

test("a long job reaches back to three messages of the person's, however much the chat said since", () => {
  const entries = [
    ...["First", "Second", "Third", "Fourth"].map(person),
    ...Array.from({ length: 30 }, (_, at) => done(`Report ${at}`)),
  ];
  const last = said(entries);
  expect(last.filter((each) => each.startsWith("user"))).toEqual([
    "user: Second",
    "user: Third",
    "user: Fourth",
  ]);
  expect(last).toHaveLength(33);
});

test("a long message keeps its beginning and its end, and all of them together have a limit", () => {
  const long = `BEGIN${"x".repeat(50_000)}END`;
  const [first] = lastMessages([person(long)], "none");
  expect(first?.text.length).toBeLessThan(6_100);
  expect(first?.text).toStartWith("BEGIN");
  expect(first?.text).toEndWith("END");
  expect(first?.text).toContain("[… 44,008 characters left out …]");
  const many = Array.from({ length: 9 }, () => person(long));
  const all = lastMessages(many, "none");
  expect(all).toHaveLength(3);
  expect(all.reduce((sum, { text }) => sum + text.length, 0)).toBeLessThan(24_000);
});

test("a second summary goes on from the messages the first one left", () => {
  const first = [
    person("Mend the sync"),
    step("I look."),
    done("Mended."),
    person("And the list?"),
  ];
  const left = lastMessages(first, "none");
  const block = entry({
    type: "custom_message",
    customType: LAST_MESSAGES_TYPE,
    content: "",
    display: false,
    details: { messages: left },
  });
  const entries = [...first, block, done("The list too."), person("Good.")];
  expect(said(entries)).toEqual([
    "user: Mend the sync",
    "chat: I look.",
    "chat: Mended.",
    "user: And the list?",
    "chat: The list too.",
    "user: Good.",
  ]);
  // Its times stay those of the messages.
  expect(lastMessages(entries, "none")[0]?.at).toBe(left[0]?.at as number);
});

test("the words the chat reads", () => {
  expect(
    lastMessagesText([
      { by: "user", at: START, text: "Mend it\n\nsoon" },
      { by: "thread", at: START + 60_000, text: "Which?" },
      { by: "chat", at: START + 120_000, text: "Both." },
    ]),
  ).toBe(
    [
      "This chat was summarised while it was quiet. These are its last messages before that, word for word, the oldest first; what came after them you still have as it was. Nobody waits for an answer to this.",
      "The user, 2026-12-28 10:00 UTC:\n\n  Mend it\n\n  soon",
      "The user, in a Workbench thread, 2026-12-28 10:01 UTC:\n\n  Which?",
      "You, 2026-12-28 10:02 UTC:\n\n  Both.",
    ].join("\n\n"),
  );
});
