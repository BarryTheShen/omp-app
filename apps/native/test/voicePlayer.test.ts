/**
 * Playing a voice recording made on another device (`voicePlayer.ts`): fetched once, whole and in order, and what
 * happens when it is stopped, gone, or iOS takes the sound. iOS's player and files are stand-ins.
 */
import { beforeEach, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import { AppFailure, type SpeechRecording } from "@omp-app/contracts";
import { players } from "./fakeAudio";
import { files } from "./fakeFiles";
import "./fakeReactNative";

const { VoicePlayer } = await import("../src/voicePlayer");

const CHUNK = 500_000;
const recordingOf = (id: string, pieces: number): SpeechRecording => ({
  id,
  startedAt: 1,
  pieceCount: pieces,
  pieces: Array.from({ length: pieces }, (_, index) => ({ index, state: "done", ms: 1_000 })),
  text: "",
});
/** A piece's bytes, each value among them, longer than one chunk; its length needs base64's padding. */
const bytesOf = (index: number) =>
  Uint8Array.from({ length: CHUNK + 1_000 + index }, (_, at) => (at * 7 + index) % 256);

function server() {
  const state = { asked: [] as string[], gone: false, hold: Promise.resolve() };
  const port = {
    audio: async ({ index, offset }: { index: number; offset: number }) => {
      state.asked.push(`${index}@${offset}`);
      await state.hold;
      if (state.gone)
        throw new AppFailure({
          code: "not_found",
          message: "The audio of this part was not found.",
          retryable: false,
        });
      const all = bytesOf(index);
      return {
        data: Buffer.from(all.subarray(offset, offset + CHUNK)).toString("base64"),
        size: all.length,
      };
    },
  };
  return { state, player: new VoicePlayer({ port: () => port } as unknown as AppClient) };
}

const until = async (holds: () => boolean): Promise<void> => {
  for (let tries = 0; !holds(); tries += 1) {
    if (tries > 200) throw new Error("It did not happen.");
    await new Promise((done) => setTimeout(done, 5));
  }
};
const NAME = (id: string, index: number) => `caches/voice-heard/${id}-${index}.wav`;

beforeEach(() => {
  players.length = 0;
  files.clear();
});

test("its pieces play one after another, whole, and a second play fetches nothing", async () => {
  const { state, player } = server();
  player.play(recordingOf("far", 2));
  expect(player.getSnapshot()).toEqual({ id: "far", fetching: true, problem: null });
  await until(() => players[0]?.playing === true);
  expect(player.getSnapshot()).toEqual({ id: "far", fetching: false, problem: null });
  expect(players[0]?.source.uri).toContain("far-0.wav");
  // The second is on its way while the first plays, and does not play over it.
  await until(() => files.has(NAME("far", 1)));
  expect(players).toHaveLength(1);
  for (const index of [0, 1])
    expect(Buffer.from(files.get(NAME("far", index)) ?? "", "latin1").equals(bytesOf(index))).toBe(
      true,
    );
  await players[0]?.finish();
  await until(() => players[1]?.playing === true);
  expect([players[0]?.removed, players[1]?.source.uri.includes("far-1.wav")]).toEqual([true, true]);
  await players[1]?.finish();
  await until(() => player.getSnapshot().id === null);
  expect(state.asked).toEqual(["0@0", `0@${CHUNK}`, "1@0", `1@${CHUNK}`]);

  player.play(recordingOf("far", 2));
  await until(() => players[2]?.playing === true);
  expect(state.asked).toHaveLength(4);
  player.stop();
});

test("a recording that is gone from the server says so, and leaves nothing half fetched", async () => {
  const { state, player } = server();
  state.gone = true;
  player.play(recordingOf("lost", 1));
  await until(() => player.getSnapshot().id === null);
  expect(player.getSnapshot().problem).toEqual({
    id: "lost",
    words: "The audio of this part was not found.",
  });
  expect([players.length, files.has(NAME("lost", 0))]).toEqual([0, false]);
  // It is there after all: the next tap plays it.
  state.gone = false;
  player.play(recordingOf("lost", 1));
  await until(() => players[0]?.playing === true);
  expect(player.getSnapshot().problem).toBe(null);
  player.stop();
});

test("stopped while it is fetched, it never plays; stopped while it plays, it is silent at once", async () => {
  const { state, player } = server();
  let go: () => void = () => undefined;
  state.hold = new Promise((done) => {
    go = done;
  });
  player.play(recordingOf("far", 1));
  player.stop();
  go();
  await until(() => files.has(NAME("far", 0)));
  await new Promise((done) => setTimeout(done, 10));
  expect(players).toHaveLength(0);

  player.play(recordingOf("far", 1));
  await until(() => players[0]?.playing === true);
  player.stop();
  expect([players[0]?.playing, players[0]?.removed, player.getSnapshot().id]).toEqual([
    false,
    true,
    null,
  ]);
});

test("a call that takes the sound ends it, and a sound iOS cannot play says why", async () => {
  const { player } = server();
  player.play(recordingOf("far", 2));
  await until(() => players[0]?.playing === true);
  players[0]?.pause();
  await until(() => player.getSnapshot().id === null);
  expect([players.length, players[0]?.removed]).toEqual([1, true]);

  player.play(recordingOf("far", 1));
  await until(() => players[1]?.playing === true);
  players[1]?.tell({ playing: false, error: "Cannot open" });
  await until(() => player.getSnapshot().problem !== null);
  expect(player.getSnapshot().problem).toEqual({ id: "far", words: "Cannot open" });
});

test("a recording deleted on another device stops, and its audio goes from the phone", async () => {
  const { player } = server();
  player.play(recordingOf("a-b", 1));
  await until(() => players[0]?.playing === true);
  files.set(NAME("kept", 0), "sound");
  player.keepOnly(new Set(["a-b", "kept"]));
  expect(player.getSnapshot().id).toBe("a-b");
  player.keepOnly(new Set(["kept"]));
  expect([player.getSnapshot().id, players[0]?.removed]).toEqual([null, true]);
  expect([...files.keys()]).toEqual([NAME("kept", 0)]);
});
