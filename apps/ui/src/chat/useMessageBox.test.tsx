// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { beforeEach, expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import type { Attachment } from "./attachments";
import { type MessageBoxState, type Outgoing, useMessageBox } from "./useMessageBox";

/** What this device keeps of the boxes, and how long it takes to answer. */
const kept = vi.hoisted(() => ({
  boxes: new Map<string, unknown>(),
  answers: Promise.resolve() as Promise<unknown>,
}));
vi.mock("idb-keyval", () => ({
  createStore: () => null,
  get: async (key: string) => {
    await kept.answers;
    return kept.boxes.get(key);
  },
  set: async (key: string, value: unknown) => void kept.boxes.set(key, value),
  del: async (key: string) => void kept.boxes.delete(key),
}));
vi.mock("./usePicturesAhead", () => ({ usePicturesAhead: () => undefined }));

const picture: Attachment = {
  id: "p1",
  name: "shot.png",
  bytes: 3,
  size: { width: 8, height: 6 },
  image: { type: "image", data: "AAAA", mimeType: "image/png" },
};
const CLIENT = {} as AppClient;
const TEXT = "[Image #1, 8x6] look";

let box: MessageBoxState;
const sent = vi.fn<(out: Outgoing) => void>();
function Box({ of }: { of: string }) {
  box = useMessageBox({
    client: CLIENT,
    text: TEXT,
    onText: () => undefined,
    links: new Map(),
    keptAs: of,
    names: () => [of],
    folder: null,
    onSend: sent,
  });
  return null;
}

let answer: () => void;
beforeEach(() => {
  sent.mockClear();
  kept.boxes.clear();
  kept.boxes.set("thread:t1", { pictures: [picture], files: [] });
  const answers = Promise.withResolvers<void>();
  kept.answers = answers.promise;
  answer = answers.resolve;
});

it("a message sent before the box has its kept pictures back takes them along", async () => {
  await testPage(<Box of="thread:t1" />);
  box.send("auto");
  box.send("auto");
  expect(sent).not.toHaveBeenCalled();
  answer();
  await vi.waitFor(() => expect(sent).toHaveBeenCalled());
  expect(sent.mock.calls[0]?.[0]).toMatchObject({ text: TEXT, pictures: [{ id: "p1" }] });
});

it("it goes without them when this device does not answer", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await testPage(<Box of="thread:t1" />);
    box.send("auto");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sent).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("another chat shown in the meantime does not send its own", async () => {
  const { draw } = await testPage(<Box of="thread:t1" />);
  box.send("auto");
  await draw(<Box of="thread:t2" />);
  answer();
  await new Promise((done) => setTimeout(done, 20));
  expect(sent).not.toHaveBeenCalled();
});
