/** The place each chat was left at, kept on the phone (`readingPlaces`), and found again in rows made anew. */
import { beforeEach, expect, test } from "bun:test";
import type { RowSource } from "../../ui/src/chat/rows";
import { TranscriptRows } from "../../ui/src/chat/transcriptRows";
import { files } from "./fakeFiles";

const { forgetReadPlaces, keepReadingPlace, placeIn, readingPlaceOf, rowOfPlace } = await import(
  "../src/readingPlaces"
);

beforeEach(() => {
  files.clear();
  forgetReadPlaces();
});

const call = (id: string) => ({ type: "toolCall", id, name: "bash", arguments: {} });
const said = (text: string) => ({ type: "text", text });
const reply = (at: number, ...content: unknown[]) => ({
  type: "message",
  id: `e${at}`,
  parentId: null,
  timestamp: "",
  message: { role: "assistant", timestamp: at, stopReason: "stop", content },
});
/** The rows of a chat just opened with these entries. */
const opened = (entries: unknown[], stream: unknown = null) =>
  new TranscriptRows().update(
    {
      entries,
      stream,
      streamDone: false,
      activeTools: new Map(),
      working: stream !== null,
      shell: null,
      notices: [],
      hasOlder: true,
    } as unknown as RowSource,
    true,
  );

test("a place is there after iOS ended the app; a chat left at its end has none", () => {
  keepReadingPlace("t-1", { key: "m:assistant:5", into: 120 });
  keepReadingPlace("t-2", { key: "m:user:9", into: 0 });
  keepReadingPlace("t-2", null);
  forgetReadPlaces();
  expect(readingPlaceOf("t-1")).toEqual({ key: "m:assistant:5", into: 120 });
  expect(readingPlaceOf("t-2")).toBeNull();
});

test("the places of the last twenty chats are kept", () => {
  for (let chat = 0; chat < 25; chat++) keepReadingPlace(`t-${chat}`, { key: "k", into: chat });
  // Read on in: it is among the last again.
  keepReadingPlace("t-5", { key: "k", into: 1 });
  keepReadingPlace("t-25", { key: "k", into: 1 });
  forgetReadPlaces();
  expect([
    readingPlaceOf("t-6"),
    readingPlaceOf("t-5")?.into,
    readingPlaceOf("t-24")?.into,
  ]).toEqual([null, 1, 24]);
});

test("a run of calls is found by a call of it, whatever part of the run is read by then", () => {
  const run = [1, 2, 3, 4].map((n) => reply(n, call(`c${n}`)));
  const end = reply(9, said("Done."));
  const [group] = opened([...run, end]);
  if (group === undefined) throw new Error("no rows");
  const place = placeIn(group, 30);
  // Its first calls are not read yet: older messages have to come first.
  expect(rowOfPlace(opened([...run.slice(2), end]), place)).toBe(-1);
  expect(rowOfPlace(opened([reply(0, said("Go.")), ...run, end]), place)).toBe(1);
});

test("a reply left while it was written is found once it is finished", () => {
  const words = { role: "assistant", timestamp: 7, content: [said("Half")] };
  const live = opened([reply(1, said("Go."))], words).find((row) => row.kind === "stream");
  if (live === undefined) throw new Error("no reply");
  expect(rowOfPlace(opened([reply(1, said("Go.")), reply(7, said("All"))]), placeIn(live, 4))).toBe(
    1,
  );
});

test("a chat left at a notice by an app from before opens there", () => {
  const notice = {
    type: "custom_message",
    id: "e5",
    parentId: null,
    timestamp: "2026-01-05T08:00:00.000Z",
    customType: "app-notice",
    content: "The build is done.",
    display: true,
  };
  const rows = opened([reply(1, said("Go.")), notice, reply(9, said("Done."))]);
  expect(rows[1]?.key).not.toBe("e5");
  expect(rowOfPlace(rows, { key: "e5", into: 0 })).toBe(1);
});
