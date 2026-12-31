// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { RunningChat, ThreadId } from "@omp-app/contracts";
import type { ReactNode } from "react";
import { beforeEach, expect, it } from "vitest";
import { forgetLastSeen } from "../lastSeen";
import { testPage } from "../testPage";
import { ActivitySection, HeldSection, PaceSection } from "./DashboardPage";
import { useUsageControl } from "./usageControl";

beforeEach(forgetLastSeen);

const NONE_RUNS: readonly RunningChat[] = [];
const chat = "chat-held-0001" as ThreadId;

/** A server whose line drops when the test says so; what is asked while it is down fails. */
function droppingLine() {
  let isDown = false;
  const back = new Set<() => void>();
  let changed = (): void => undefined;
  const says = (answer: unknown) => async () => {
    if (isDown) throw new Error("The line dropped");
    return answer;
  };
  const client = {
    port: () => ({
      usageRules: says({ rules: [], timeZone: "UTC" }),
      usageQueue: says({
        chats: [{ id: chat, hold: { providerId: "anthropic", until: null }, continuesAt: null }],
      }),
      usageActivity: says({
        entries: [{ at: 1, id: chat, action: "paused", reason: null, rule: null }],
      }),
      pace: says({
        windows: [
          {
            providerId: "anthropic",
            label: "5h",
            perHour: 5,
            fullAt: null,
            atReset: 60,
            readings: 9,
          },
        ],
      }),
    }),
    subscribe: async () => ({
      onEvent: (listener: () => void) => {
        changed = listener;
        return () => undefined;
      },
    }),
    onOutage: (listener: () => void) => {
      back.add(listener);
      return () => back.delete(listener);
    },
    noteEvent: () => undefined,
    quietMs: () => 10_000,
    callsWaiting: 0,
  } as unknown as AppClient;
  return {
    client,
    down: () => {
      isDown = true;
    },
    up: () => {
      isDown = false;
      for (const listener of [...back]) listener();
    },
    change: () => changed(),
  };
}

it("one failed read leaves the held chats and the activity as they are, says so under them, and is over when the line is back", async () => {
  const line = droppingLine();
  let reload = (): void => undefined;
  const Usage = (): ReactNode => {
    const control = useUsageControl(line.client, NONE_RUNS);
    reload = control.reload;
    return (
      <>
        <HeldSection
          client={line.client}
          running={NONE_RUNS}
          held={control.held}
          rules={[]}
          problem={control.heldProblem}
          reload={control.reload}
        />
        <ActivitySection
          activity={control.activity}
          running={NONE_RUNS}
          rules={[]}
          problem={control.activityProblem}
        />
      </>
    );
  };
  const { page, now } = await testPage(<Usage />);
  await now(() => undefined);
  const known = page.textContent;
  expect(known).toContain("Continue now");
  expect(page.querySelectorAll("ol li")).toHaveLength(1);
  line.down();
  await now(() => reload());
  expect(page.textContent).toContain("Continue now");
  expect(page.querySelectorAll("ol li")).toHaveLength(1);
  expect(page.textContent.match(/The line dropped/g)).toHaveLength(2);
  await now(line.up);
  await now(() => undefined);
  expect(page.textContent).toBe(known);
});

it("the pace stays after a failed read too, and is read again when the line is back", async () => {
  const line = droppingLine();
  const { page, now } = await testPage(<PaceSection client={line.client} />);
  await now(() => undefined);
  const known = page.textContent;
  expect(known).toContain("anthropic, 5h");
  line.down();
  await now(line.change);
  expect(page.textContent).toContain("anthropic, 5h");
  expect(page.textContent).toContain("The line dropped");
  await now(line.up);
  await now(() => undefined);
  expect(page.textContent).toBe(known);
});
