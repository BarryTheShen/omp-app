import { describe, expect, test } from "bun:test";
import {
  AppFailure,
  CapabilityMap,
  definePort,
  pictureAhead,
  type ServerFrame,
  serializeFrame,
  WelcomeFrame,
} from "@omp-app/contracts";
import { z } from "zod";
import { Dispatcher } from "../dispatcher";
import { createPortRegistry } from "../registry/ports";
import { EventReplayHub } from "../replay";
import { PicturesAhead } from "./ahead";

const ID = "picture-1";
const image = (data: string) => ({ type: "image", data, mimeType: "image/png" });

describe("pictures that went ahead of their message", () => {
  test("a picture is whole once every part is here, in whatever order they came", () => {
    const pictures = new PicturesAhead();
    expect(pictures.part({ id: ID, at: 2, parts: 3, data: "C" })).toEqual({ whole: false });
    expect(pictures.part({ id: ID, at: 0, parts: 3, data: "A" })).toEqual({ whole: false });
    // The answer was lost, and the app asked again.
    expect(pictures.part({ id: ID, at: 0, parts: 3, data: "A" })).toEqual({ whole: false });
    expect(pictures.part({ id: ID, at: 1, parts: 3, data: "B" })).toEqual({ whole: true });
    const post = { id: "thread", text: "look", images: [image(pictureAhead(ID)), image("inside")] };
    expect(pictures.filled(post)).toEqual({ ...post, images: [image("ABC"), image("inside")] });
  });

  test("a chat's request has them in its message, and is given back as it is when it names none", () => {
    const pictures = new PicturesAhead();
    pictures.part({ id: ID, at: 0, parts: 1, data: "A" });
    const params = { text: "look", images: [image(pictureAhead(ID))] };
    const request = { threadId: "chat", method: "prompt", params };
    expect(pictures.filled(request)).toEqual({
      ...request,
      params: { ...params, images: [image("A")] },
    });
    for (const asked of [
      undefined,
      null,
      "text",
      { images: [image("inside")] },
      { params: { images: [image("inside")] } },
      { params: null, images: "none" },
    ])
      expect(pictures.filled(asked)).toBe(asked);
  });

  test("one that is not whole, or was let go, is refused by a reason the app knows", () => {
    const pictures = new PicturesAhead();
    pictures.part({ id: ID, at: 0, parts: 2, data: "A" });
    for (const id of [ID, "never-came"]) {
      let failure: unknown;
      try {
        pictures.filled({ images: [image(pictureAhead(id))] });
      } catch (thrown) {
        failure = thrown;
      }
      expect(failure).toBeInstanceOf(AppFailure);
      expect((failure as AppFailure).appError.notFoundReason).toBe("picture_gone");
    }
  });

  test("over the limit the one that was longest unused goes, and never the one that is coming", () => {
    const pictures = new PicturesAhead({ most: 10 });
    const there = (id: string): boolean => {
      try {
        pictures.filled({ images: [image(pictureAhead(id))] });
        return true;
      } catch {
        return false;
      }
    };
    for (const id of ["picture-a", "picture-b"])
      pictures.part({ id, at: 0, parts: 1, data: "1234" });
    pictures.part({ id: "picture-c", at: 0, parts: 1, data: "1234" });
    expect(["picture-a", "picture-b", "picture-c"].map(there)).toEqual([false, true, true]);
    pictures.part({ id: "picture-d", at: 0, parts: 1, data: "x".repeat(20) });
    expect(["picture-b", "picture-c", "picture-d"].map(there)).toEqual([false, false, true]);
  });
});

test("a call that names one has it back before its arguments are checked; one that is gone is the call's refusal", async () => {
  const pictures = new PicturesAhead();
  const Post = definePort({
    name: "A0.picturestest",
    methods: {
      // As a thread's post checks its pictures: a name is none.
      say: {
        args: z.strictObject({ images: z.array(z.strictObject({ data: z.string().max(2) })) }),
        result: z.string(),
      },
    },
    events: {},
  });
  const frames: ServerFrame[] = [];
  let answered: () => void = () => undefined;
  const both = new Promise<void>((resolve) => {
    answered = resolve;
  });
  const dispatcher = new Dispatcher({
    registry: createPortRegistry([
      pictures.registration,
      {
        port: Post,
        context: undefined,
        handlers: {
          say: async (args) =>
            (args as { images: { data: string }[] }).images.map(({ data }) => data).join(),
        },
      },
    ]),
    replay: new EventReplayHub(2),
    welcome: WelcomeFrame.parse({
      type: "welcome",
      protocol: "omp-app/1",
      instanceId: "instance-1",
      serverVersion: "test",
      omp: null,
      capabilities: CapabilityMap.parse({}),
    }),
    filled: (args) => pictures.filled(args),
  });
  const session = dispatcher.open({
    id: "abcdef12-3456-7890-abcd-ef1234567890",
    send: (frame) => {
      frames.push(frame);
      if (frames.filter(({ type }) => type === "result").length === 3) answered();
    },
    close: () => undefined,
  });
  session.receive(
    serializeFrame({
      type: "hello",
      protocols: ["omp-app/1"],
      client: { name: "test", version: "1" },
    }),
  );
  const call = (id: string, port: string, method: string, args: unknown): void =>
    session.receive(JSON.stringify({ type: "call", id, port, method, args }));
  call("part", "A0.pictures", "part", { id: ID, at: 0, parts: 1, data: "AB" });
  call("there", "A0.picturestest", "say", { images: [{ data: pictureAhead(ID) }] });
  call("gone", "A0.picturestest", "say", { images: [{ data: pictureAhead("never-came") }] });
  await both;
  const answer = (id: string) => frames.find((frame) => frame.type === "result" && frame.id === id);
  expect(answer("part")).toMatchObject({ ok: true, value: { whole: true } });
  expect(answer("there")).toMatchObject({ ok: true, value: "AB" });
  expect(answer("gone")).toMatchObject({
    ok: false,
    error: { code: "not_found", notFoundReason: "picture_gone" },
  });
});
