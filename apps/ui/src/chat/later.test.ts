import { expect, test } from "vitest";
import { laterChoices, limitReset } from "./later";

const now = new Date(2026, 10, 16, 15, 10).getTime();
const labels = (what: { working: boolean; tasks: boolean; resets?: boolean }) =>
  laterChoices({ resets: true, ...what, now, resetsAt: null }).map((each) => each.label);

test("a message with a picture can go after the reply, but not wait as a task", () => {
  expect(labels({ working: true, tasks: false })).toEqual(["After this reply"]);
  expect(labels({ working: false, tasks: false })).toEqual([]);
});

test("a chat whose accounts the app does not know has no limit to wait for", () => {
  expect(labels({ working: false, tasks: true, resets: false })).not.toContain(
    "When the limit resets",
  );
});

test("the times stand beside their choices, and Tomorrow is at nine", () => {
  const choices = laterChoices({
    working: false,
    tasks: true,
    resets: true,
    now,
    resetsAt: new Date(2026, 10, 16, 18, 40).toISOString(),
  });
  expect(choices.map((each) => [each.label, each.detail])).toEqual([
    ["When this chat is idle", null],
    ["When the limit resets", "6:40 PM"],
    ["In 1 hour", "4:10 PM"],
    ["Tomorrow", "Tue 9:00 AM"],
  ]);
  expect(choices.at(-1)?.when).toEqual({
    kind: "at",
    at: new Date(2026, 10, 17, 9).getTime(),
  });
});

test("the limit that resets is the chat's provider's 5-hour window", () => {
  const window = (label: string, hours: number, resetsAt: string) => ({
    label,
    usedPercent: 10,
    resetsAt,
    accounts: 1,
    durationMs: hours * 3_600_000,
  });
  const limits = {
    state: "ready",
    fetchedAt: "",
    providers: [
      { providerId: "openai", windows: [window("5 hours", 5, "other")] },
      {
        providerId: "anthropic",
        windows: [window("Weekly", 168, "week"), window("5 Hour", 5, "mine")],
      },
    ],
  } as const;
  expect(limitReset({ ...limits, providers: [...limits.providers] } as never, "anthropic")).toBe(
    "mine",
  );
  expect(limitReset(limits as never, "google")).toBeNull();
});
