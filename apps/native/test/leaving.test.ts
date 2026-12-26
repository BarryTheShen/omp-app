/** What stays on the phone once it is paired with no server, and what the next server never gets (`leaving.ts`). */
import { beforeEach, expect, test } from "bun:test";
import { files } from "./fakeFiles";
import "./fakeReactNative";

const { enterServer, leaveServer } = await import("../src/leaving");
const { lastSeenFiles } = await import("../src/lastSeenFiles");
const { keepLastSeenIn, lastSeen } = await import("../../ui/src/lastSeen");
const { statusKeep } = await import("../src/statusKeep");

const HERE = "https://one.example";
const RECORDER = "documents/flight-recorder.json";
/** What lies on the phone, the recorder aside: it is written anew, with nothing in it. */
const kept = () => [...files.keys()].filter((file) => file !== RECORDER).sort();

beforeEach(() => {
  files.clear();
  for (const file of [
    "documents/chat-cache/index.json",
    "documents/chat-cache/a-chat.json",
    "documents/thread-cache/a-chat.json",
    "documents/last-seen/usage.json",
    "documents/last-chat.json",
    "documents/drafts/chat-outbox.txt",
    "documents/voice-recordings/r.recording.json",
    "documents/look-prefs.json",
    "caches/pictures/p.png",
    "caches/com.apple.WebKit/w",
  ])
    files.set(file, "{}");
});

test("a server that ended the pairing leaves no chat behind; what was not sent waits for that server alone", () => {
  statusKeep.save("global" as never, { chats: ["a"] });
  leaveServer(HERE, false);
  expect(kept()).toEqual([
    "caches/com.apple.WebKit/w",
    "documents/drafts/chat-outbox.txt",
    "documents/left-server.json",
    "documents/look-prefs.json",
    "documents/voice-recordings/r.recording.json",
  ]);
  // Nor in memory, from where the next save would write it back.
  expect(statusKeep.load("global" as never)).toBeNull();
  // The same server again: it is still there to be sent.
  enterServer(HERE);
  expect(kept()).toContain("documents/drafts/chat-outbox.txt");
  // Another one next time: gone before the app connects.
  leaveServer(HERE, false);
  enterServer("https://two.example");
  expect(kept()).toEqual(["caches/com.apple.WebKit/w", "documents/look-prefs.json"]);
});

// The simulator's run of 2026-12-26: the folder of what the views showed last was there again after the phone was removed.
test("a number that comes once the phone left its server is not written any more", () => {
  const written = () => [...files.keys()].filter((file) => file.startsWith("documents/last-seen/"));
  files.clear();
  keepLastSeenIn(lastSeenFiles(HERE));
  const usage = lastSeen<number>("usage", (stored) => stored as number);
  usage.set(1);
  expect(written()).toHaveLength(1);
  leaveServer(HERE, false);
  usage.set(2);
  expect(written()).toEqual([]);
});

test("Forget takes what was not sent too, and leaves how the app looks", () => {
  files.set(RECORDER, '{"pending":[{"message":"of a chat"}]}');
  leaveServer(HERE, true);
  expect(kept()).toEqual(["caches/com.apple.WebKit/w", "documents/look-prefs.json"]);
  expect(files.get(RECORDER)).toContain('"pending":[]');
});
