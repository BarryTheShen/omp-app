import { describe, expect, test } from "bun:test";
import { chatSessionEventStream, ThreadId } from "@omp-app/contracts";
import { EventReplayHub, TURN_SETTLED_MS } from "./replay";

describe("EventReplayHub.moveStream", () => {
  test("carries the history and the sequence to the new key, and leaves the old key empty", () => {
    const hub = new EventReplayHub();
    const before = chatSessionEventStream(ThreadId.parse("thread-before"));
    const after = chatSessionEventStream(ThreadId.parse("thread-after"));
    hub.publish(before, { n: 1 });
    hub.publish(before, { n: 2 });

    hub.moveStream(before, after);

    expect(hub.latestSeq(before)).toBe(0);
    expect(hub.latestSeq(after)).toBe(2);
    expect(hub.replay(after, 0)).toEqual({
      frames: [
        { type: "event", stream: after, seq: 1, payload: { n: 1 } },
        { type: "event", stream: after, seq: 2, payload: { n: 2 } },
      ],
    });
    expect(hub.publish(after, { n: 3 }).seq).toBe(3);
  });

  test("moving a key that has no history changes nothing", () => {
    const hub = new EventReplayHub();
    const empty = chatSessionEventStream(ThreadId.parse("thread-empty"));
    const next = chatSessionEventStream(ThreadId.parse("thread-next"));

    hub.moveStream(empty, next);

    expect(hub.latestSeq(next)).toBe(0);
    expect(hub.publish(next, { n: 1 }).seq).toBe(1);
  });
});

describe("EventReplayHub.letGo", () => {
  const stream = chatSessionEventStream(ThreadId.parse("thread-closed"));

  test("a closed chat's events go; one opening it again gets what came since, and one that was away reads it again", () => {
    const hub = new EventReplayHub(4);
    for (let n = 1; n <= 9; n += 1) hub.publish(stream, { n });
    expect("error" in hub.replay(stream, 0)).toBe(true);

    hub.letGo(stream);
    expect(hub.replay(stream, 0)).toEqual({ frames: [] });
    expect(hub.publish(stream, { n: 10 }).seq).toBe(10);
    const since = hub.replay(stream, 0);
    expect("frames" in since && since.frames.map((frame) => frame.seq)).toEqual([10]);
    expect("error" in hub.replay(stream, 7)).toBe(true);
    // More since than is kept: read again, as before.
    for (let n = 11; n <= 15; n += 1) hub.publish(stream, { n });
    expect("error" in hub.replay(stream, 0)).toBe(true);
  });

  test("a chat still followed keeps them", () => {
    const hub = new EventReplayHub();
    hub.publish(stream, { n: 1 });
    const stop = hub.subscribe(stream, () => undefined);
    hub.letGo(stream);
    const kept = hub.replay(stream, 0);
    expect("frames" in kept && kept.frames).toHaveLength(1);
    stop();
  });
});

describe("a replay leaves out the pieces of what it carries whole", () => {
  const stream = chatSessionEventStream(ThreadId.parse("thread-pieces"));
  const frame = (seq: number, from?: number) => ({
    type: "event" as const,
    stream,
    seq,
    ...(from === undefined ? {} : { from }),
    payload: { n: seq },
  });

  test("a message's updates go when its end is in the replay, and the frame after them says where they began", () => {
    const hub = new EventReplayHub();
    hub.publish(stream, { n: 1 }, { key: "msg-1", whole: false });
    hub.publish(stream, { n: 2 }, { key: "msg-1", whole: false });
    hub.publish(stream, { n: 3 }, { key: "msg-1", whole: true });
    hub.publish(stream, { n: 4 }, { key: "msg-2", whole: false });
    hub.publish(stream, { n: 5 });

    expect(hub.replay(stream, 0)).toEqual({ frames: [frame(3, 1), frame(4), frame(5)] });
    // From the middle of the message: the updates after the cursor go.
    expect(hub.replay(stream, 1)).toEqual({ frames: [frame(3, 2), frame(4), frame(5)] });
  });

  test("live frames, and a message still streaming in a replay, keep every update", () => {
    const hub = new EventReplayHub();
    const live: unknown[] = [];
    hub.subscribe(stream, (sent) => live.push(sent));
    hub.publish(stream, { n: 1 }, { key: "msg-1", whole: false });
    hub.publish(stream, { n: 2 }, { key: "msg-1", whole: true });
    hub.publish(stream, { n: 3 }, { key: "msg-2", whole: false });

    expect(live).toEqual([frame(1), frame(2), frame(3)]);
    expect(hub.replay(stream, 2)).toEqual({ frames: [frame(3)] });
  });

  test("a state comes only as its newest, and a piece after its whole (a job's report after its call ended) stays", () => {
    const hub = new EventReplayHub();
    const commands = { key: "available_commands", whole: true, latest: true } as const;
    hub.publish(stream, { n: 1 }, commands);
    hub.publish(stream, { n: 2 }, { key: "tool:a", whole: false });
    hub.publish(stream, { n: 3 }, { key: "tool:a", whole: true });
    hub.publish(stream, { n: 4 }, { key: "tool:a", whole: false });
    hub.publish(stream, { n: 5 }, commands);
    hub.publish(stream, { n: 6 });

    expect(hub.replay(stream, 0)).toEqual({ frames: [frame(3, 1), frame(4), frame(5), frame(6)] });
  });

  /** A hub on the test's clock, and a chat's turn of three frames (a message, a tool with an update, the end). */
  const turnHub = () => {
    const clock = { now: 1_000 };
    const hub = new EventReplayHub(256, () => clock.now);
    const turn = (tool: string, message: string) => {
      hub.publish(
        stream,
        { n: hub.latestSeq(stream) + 1 },
        { key: message, whole: true, turn: "in" },
      );
      hub.publish(stream, { n: hub.latestSeq(stream) + 1 }, { key: `tool:${tool}`, whole: false });
      hub.publish(
        stream,
        { n: hub.latestSeq(stream) + 1 },
        { key: `tool:${tool}`, whole: true, turn: "in" },
      );
      hub.publish(stream, { n: hub.latestSeq(stream) + 1 }, { turn: "end" });
    };
    return { hub, clock, turn };
  };

  test("a replay from the start leaves out the turns that ended a while ago, and keeps the chat's state and the rest", () => {
    const { hub, clock, turn } = turnHub();
    const commands = { key: "available_commands", whole: true, latest: true } as const;
    turn("a", "msg-1"); // 1-4
    hub.publish(stream, { n: 5 }, commands);
    turn("b", "msg-2"); // 6-9
    hub.publish(stream, { n: 10 }); // a frame of no turn (a widget)
    clock.now += TURN_SETTLED_MS;
    turn("c", "msg-3"); // 11-14, ended just now

    expect(hub.replay(stream, 0)).toEqual({
      frames: [frame(5, 1), frame(10, 6), frame(11), frame(13, 12), frame(14)],
    });
  });

  test("a turn that ended under TURN_SETTLED_MS ago stays whole in a replay from the start", () => {
    const { hub, clock, turn } = turnHub();
    turn("a", "msg-1");
    clock.now += TURN_SETTLED_MS - 1;

    expect(hub.replay(stream, 0)).toEqual({ frames: [frame(1), frame(3, 2), frame(4)] });
  });

  test("a resume keeps the turns that ended while the page was away", () => {
    const { hub, clock, turn } = turnHub();
    turn("a", "msg-1");
    turn("b", "msg-2");
    clock.now += TURN_SETTLED_MS;

    expect(hub.replay(stream, 2)).toEqual({
      frames: [frame(3), frame(4), frame(5), frame(7, 6), frame(8)],
    });
  });
});
