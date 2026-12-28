/** The phone's copy of unsent texts, with writes that are done a moment after their call, as iOS does them. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { files, phone } from "./fakeFiles";

await import("../src/draftFiles");
const { deviceKeeper, keepDraftsIn } = await import("../../ui/src/chat/drafts");
const { newChatHome, UnsentMessages } = await import("../../ui/src/chat/unsent");

const keeper = deviceKeeper();

beforeEach(() => {
  files.clear();
  phone.writesLater = true;
  // Another test file may have named its own meanwhile.
  keepDraftsIn(keeper);
});
afterEach(() => {
  phone.writesLater = false;
});

test("a text sent as its last letter is still being written does not come back", async () => {
  void keeper.set("new-chat:phone", "look at the logs");
  await keeper.del("new-chat:phone");
  await Bun.sleep(1);
  expect(await keeper.get("new-chat:phone")).toBeUndefined();
  expect(files.size).toBe(0);
});

test("two messages kept at once are both there at the next start", async () => {
  const home = newChatHome("phone");
  const kept = new UnsentMessages(() => keeper);
  for (const sendId of ["one", "two"])
    kept.keep(home, {
      sendId,
      at: Date.now(),
      text: sendId,
      mode: "auto",
      images: [],
      folder: null,
    });
  await kept.all();
  const next = new UnsentMessages(() => keeper);
  expect((await next.of(home)).map(({ sendId }) => sendId)).toEqual(["one", "two"]);
});
