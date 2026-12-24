import { expect, test } from "bun:test";
import { chatSessionEventStream, type ServerFrame, ThreadId } from "@omp-app/contracts";
import { PacedLink } from "./paced-link";
import { EventReplayHub } from "./replay";
import { behindOf, OpenLinks, whereMissing } from "./shown-check";

const threadId = ThreadId.parse("chat-1");
const stream = chatSessionEventStream(threadId);

/** A chat with `events` said a second apart, followed after `from`, over a link that has given `arrived` of them. */
function setUp() {
  let now = 100_000;
  const replay = new EventReplayHub(256, () => now);
  const link = new PacedLink({
    write: (frame: ServerFrame) => JSON.stringify(frame).length,
    // Not answered but where a test does it (`mark`, `pong`).
    ping: () => undefined,
    now: () => now,
  });
  link.open();
  const follow = () => {
    link.follows(stream, replay.latestSeq(stream));
    replay.subscribe(stream, (frame) => link.send(frame));
  };
  const say = (text: string) => replay.publish(stream, { text });
  const behind = (shown: number, arrived = shown) =>
    behindOf(
      { device: "browser", chats: [{ threadId, shown, arrived }] },
      replay,
      () => link.placeOf(stream),
      now,
    );
  return {
    link,
    follow,
    say,
    behind,
    pass: (ms: number) => (now += ms),
  };
}

test("a chat that shows all, or misses something said a moment ago, is not behind", () => {
  const chat = setUp();
  for (let each = 0; each < 5; each += 1) chat.say("before it was opened");
  chat.follow();
  chat.pass(60_000);
  // What was said before it was opened comes with the chat's file.
  expect(chat.behind(0)).toEqual([]);
  chat.say("new");
  chat.pass(2_000);
  expect(chat.behind(5)).toEqual([]);
  chat.pass(60_000);
  expect(chat.behind(6)).toEqual([]);
});

test("says where the missing events are, and since when", () => {
  const chat = setUp();
  chat.follow();
  chat.say("one");
  chat.say("two");
  chat.pass(12_000);
  // Written to the link, whose pings have not been answered.
  expect(chat.behind(0)).toEqual([{ threadId, where: "on-the-way", by: 2, ms: 12_000 }]);
  chat.link.mark("p1");
  chat.link.pong("p1");
  // At the device, but not in the chat; in the chat, but not on the screen.
  expect(chat.behind(0)[0]).toMatchObject({ where: "lost" });
  expect(chat.behind(0, 2)[0]).toMatchObject({ where: "not-drawn" });
});

test("events held back for a full link wait on the server", () => {
  const chat = setUp();
  chat.follow();
  chat.say("x".repeat(60_000));
  chat.say("held back");
  chat.pass(12_000);
  chat.link.mark("p1");
  expect(chat.behind(1)[0]).toMatchObject({ where: "waiting", by: 1 });
});

test("a chat the server does not take the app to follow", () => {
  const chat = setUp();
  chat.say("nobody asked for it");
  chat.pass(12_000);
  expect(chat.behind(0)[0]).toMatchObject({ where: "not-followed" });
  expect(
    whereMissing({ shown: 1, arrived: 1 }, 4, { from: null, waiting: 0, sent: 0, arrived: 0 }),
  ).toBe("not-followed");
});

test("a chat that stays behind is told of when it is new, moves elsewhere, or has doubled", () => {
  const links = new OpenLinks();
  const place = { from: 0, waiting: 0, sent: 0, arrived: 0 };
  links.set("c", { placeOf: () => place });
  const news = (where: "waiting" | "lost", ms: number) =>
    links.news("c", [{ threadId, where, by: 1, ms }]).length;
  expect([news("waiting", 12_000), news("waiting", 20_000), news("waiting", 25_000)]).toEqual([
    1, 0, 1,
  ]);
  expect(news("lost", 26_000)).toBe(1);
  expect(links.news("c", [])).toEqual([]);
  // Put right meanwhile: the next time is a new one.
  expect(news("lost", 11_000)).toBe(1);
  links.set("c", undefined);
  expect(news("lost", 90_000)).toBe(0);
});

test("a link that stops answering its pings is silent, one that was never asked is not; a chat's shown place only goes on", () => {
  const { link } = setUp();
  const links = new OpenLinks();
  links.set("phone", link);
  links.set("old page", link);
  links.heard("phone", 1_000);
  expect(links.silent("phone", 21_000)).toBe(false);
  expect(links.silent("phone", 21_001)).toBe(true);
  expect(links.silent("old page", 900_000)).toBe(false);
  links.heard("phone", 30_000);
  expect(links.silent("phone", 31_000)).toBe(false);
  links.show([{ threadId, shown: 12, arrived: 12 }]);
  // Another device is further back.
  links.show([{ threadId, shown: 7, arrived: 9 }]);
  expect(links.shownOf(threadId)).toBe(12);
  expect(links.shownOf("chat-2")).toBe(0);
});
