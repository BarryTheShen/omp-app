// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { watchView } from "./page";

afterEach(() => vi.restoreAllMocks());

test("a very long page is read in short stretches, all of it, and what else the page does goes on in between", async () => {
  const lines = 200;
  document.body.innerHTML = `${Array.from({ length: lines }, () => "<p>far below</p>").join("")}<dialog>Sure?</dialog>`;
  // Each look at where a line stands takes a millisecond; only the dialog's shows.
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  Range.prototype.getClientRects = function () {
    clock += 1;
    const top = this.startContainer.parentElement?.tagName === "DIALOG" ? 10 : 90_000;
    return [{ width: 9, height: 9, top, bottom: top + 9 }] as unknown as DOMRectList;
  };
  const heard: { visible: string }[] = [];
  const sendMessage = async (message: { visible: string }) => heard.push(message);
  vi.stubGlobal("browser", { runtime: { sendMessage } });
  let longest = 0;
  let last = 0;
  const frame = (): void => {
    longest = Math.max(longest, clock - last);
    last = clock;
  };
  const frames = setInterval(frame);
  watchView([], 6_000);
  await vi.waitFor(() => expect(heard).toHaveLength(1));
  clearInterval(frames);
  frame();
  expect(heard[0]?.visible).toBe("On screen now, 0% down the page:\nSure?");
  expect(longest).toBeLessThan(lines / 2);
});
