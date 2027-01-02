// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { testPage } from "./testPage";
import { UndoLine } from "./UndoLine";
import { closeUndo, offerUndo, UNDO_MS } from "./undoOffer";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  closeUndo();
  vi.useRealTimers();
});

const button = (page: HTMLElement) => page.querySelector("button");

it("a newer line takes the older one's place and has its own eight seconds", async () => {
  const { page, now } = await testPage(<UndoLine />);
  await now(() => offerUndo("Deleted a.txt", async () => undefined));
  await now(() => vi.advanceTimersByTime(UNDO_MS - 1000));
  await now(() => offerUndo("Deleted b.txt", async () => undefined));
  await now(() => vi.advanceTimersByTime(UNDO_MS - 1000));
  expect(page.textContent).toBe("Deleted b.txtUndo");
  await now(() => vi.advanceTimersByTime(1000));
  expect(page.textContent).toBe("");
});

it("an undo that fails says why, and has no second Undo", async () => {
  const { page, now } = await testPage(<UndoLine />);
  await now(() => offerUndo("Deleted a.txt", () => Promise.reject(new Error("The disk is full"))));
  await now(() => button(page)?.click());
  expect(page.textContent).toBe("Could not undo. The disk is full.");
  expect(button(page)).toBeNull();
});

it("an undo that fails late leaves the newer line its Undo, and says so after it", async () => {
  const { page, now } = await testPage(<UndoLine />);
  let fail: (why: Error) => void = () => undefined;
  await now(() => offerUndo("Deleted a.txt", () => new Promise((_, no) => (fail = no))));
  await now(() => button(page)?.click());
  await now(() => offerUndo("Deleted b.txt", async () => undefined));
  await now(() => fail(new Error("The disk is full")));
  expect(page.textContent).toBe("Deleted b.txtUndo");
  await now(() => vi.advanceTimersByTime(UNDO_MS));
  expect(page.textContent).toBe("Could not undo. The disk is full.");
  await now(() => vi.advanceTimersByTime(UNDO_MS));
  expect(page.textContent).toBe("");
});

it("a page over the others draws the line, and they have it back once it closes", async () => {
  const Pages = ({ over }: { readonly over: boolean }) => (
    <>
      <main>
        <UndoLine />
      </main>
      {over && (
        <dialog>
          <UndoLine />
        </dialog>
      )}
    </>
  );
  const { page, now, draw } = await testPage(<Pages over />);
  await now(() => offerUndo("2 chats paused", async () => undefined));
  expect(page.querySelector("dialog")?.textContent).toBe("2 chats pausedUndo");
  expect(page.querySelector("main")?.textContent).toBe("");
  await draw(<Pages over={false} />);
  expect(page.querySelector("main")?.textContent).toBe("2 chats pausedUndo");
});
