// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetLastSeen } from "../../lastSeen";
import { testPage } from "../../testPage";
import { BRIEFING_READ_MS, useBriefingFold } from "./briefingFold";

let open: boolean;
function Briefing({ at }: { readonly at: number }) {
  [open] = useBriefingFold(at);
  return null;
}
beforeEach(() => {
  forgetLastSeen();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it("a briefing stays open while it is read, is folded the next time, and the next day's is open again", async () => {
  const first = await testPage(<Briefing at={1} />);
  expect(open).toBe(true);
  await first.now(() => vi.advanceTimersByTime(BRIEFING_READ_MS));
  await first.draw(<Briefing at={1} />);
  expect(open).toBe(true);
  await testPage(<Briefing at={1} />);
  expect(open).toBe(false);
  await testPage(<Briefing at={2} />);
  expect(open).toBe(true);
});
