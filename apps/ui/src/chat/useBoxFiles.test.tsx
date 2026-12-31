// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { testPage } from "../testPage";
import type { Attachment } from "./attachments";
import { keptBoxes } from "./keptBoxes";
import { useBoxFiles } from "./useBoxFiles";
import type { BoxText } from "./useBoxText";

const kept = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  createStore: () => null,
  get: async (key: string) => kept.get(key),
  set: async (key: string, value: unknown) => void kept.set(key, value),
  del: async (key: string) => void kept.delete(key),
}));

const picture: Attachment = {
  id: "p1",
  name: "shot.png",
  bytes: 3,
  image: { type: "image", data: "AAAA", mimeType: "image/png" },
};
const CLIENT = {} as AppClient;
const TEXT = {} as BoxText;
const nothing = () => undefined;

let add: (files: readonly File[]) => void = nothing;
function Box({
  names,
  onLate = nothing,
}: {
  names: readonly string[];
  onLate?: (pictures: readonly Attachment[]) => void;
}) {
  const { pictures, ...box } = useBoxFiles({
    client: CLIENT,
    box: TEXT,
    keptAs: CLIENT,
    names: () => names,
    folder: null,
    onProblem: nothing,
    onLate,
    onStuck: nothing,
  });
  add = box.add;
  return pictures.map(({ name }) => name).join(" ");
}

it("a picture put in before the chat had an id is the chat's once it was begun", async () => {
  await keptBoxes().keep(["new-chat:pane"], { pictures: [picture], files: [] });
  const { page, draw } = await testPage(<Box names={["new-chat:pane"]} />);
  await vi.waitFor(() => expect(page.textContent).toBe("shot.png"));
  await draw(<Box names={["thread:t1", "new-chat:pane"]} />);
  await draw(<Box names={["thread:t1"]} />);
  await draw(null);
  expect((await keptBoxes().load(["thread:t1"]))?.pictures).toEqual([picture]);
  // Nor in the next new chat as well.
  expect(await keptBoxes().load(["new-chat:pane"])).toBeUndefined();
});

it("a picture that was read with the box gone is given back to it, not put in as it was then", async () => {
  const read = Promise.withResolvers<void>();
  vi.stubGlobal("createImageBitmap", async () => {
    await read.promise;
    return { width: 8, height: 6, close: nothing };
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  const onLate = vi.fn();
  const { draw } = await testPage(<Box names={["reply:t2"]} onLate={onLate} />);
  add([new File(["dot"], "late.png", { type: "image/png" })]);
  await draw(null);
  read.resolve();
  await vi.waitFor(() => expect(onLate).toHaveBeenCalledOnce());
  expect(onLate.mock.calls[0]?.[0]).toMatchObject([{ name: "late.png" }]);
  expect(await keptBoxes().load(["reply:t2"])).toBeUndefined();
});
