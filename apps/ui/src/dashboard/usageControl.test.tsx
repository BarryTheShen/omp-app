// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { RunningChat, ThreadId, UsageQueueResult } from "@omp-app/contracts";
import { beforeEach, expect, it } from "vitest";
import { forgetLastSeen } from "../lastSeen";
import { testPage } from "../testPage";
import { useHeldPresses, useUsageControl } from "./usageControl";

beforeEach(forgetLastSeen);

it("the held chats show although a chat began a turn before they were read, and are read again once one is paused", async () => {
  const answers: ((held: unknown) => void)[] = [];
  const never = () => new Promise(() => undefined);
  const client = {
    noteEvent: () => undefined,
    onOutage: () => () => undefined,
    port: () => ({
      usageRules: never,
      usageActivity: never,
      usageQueue: () => new Promise((answer) => answers.push(answer)),
    }),
  } as unknown as AppClient;
  const chats = (state: RunningChat["state"]) => [{ threadId: "one", state } as RunningChat];
  const Held = ({ running }: { readonly running: readonly RunningChat[] }) =>
    useUsageControl(client, running).held?.chats.map(({ id }) => id);
  const { page, now, draw } = await testPage(<Held running={chats("idle")} />);
  await draw(<Held running={chats("working")} />);
  await now(() => answers[0]?.({ chats: [{ id: "held" }] }));
  expect(page.textContent).toBe("held");
  await draw(<Held running={chats("paused")} />);
  expect(answers).toHaveLength(2);
});

it("a press on a held chat stands until a list read after its answer is here", async () => {
  const chat = "held" as ThreadId;
  const answer = Promise.withResolvers<void>();
  const client = {
    port: () => ({ continueHeld: () => answer.promise }),
  } as unknown as AppClient;
  let presses: ReturnType<typeof useHeldPresses>;
  let reads = 0;
  const Held = ({ held }: { readonly held: UsageQueueResult }) => {
    presses = useHeldPresses(client, held, () => {
      reads += 1;
    });
    return presses.pressed(chat) ?? "none";
  };
  const list = () => ({ chats: [] }) as unknown as UsageQueueResult;
  const { page, now, draw } = await testPage(<Held held={list()} />);
  await now(() => presses.press(chat, "continueHeld"));
  // Read for another chat meanwhile.
  const other = list();
  await draw(<Held held={other} />);
  expect(page.textContent).toBe("continueHeld");
  await now(() => answer.resolve());
  await draw(<Held held={other} />);
  expect([page.textContent, reads]).toEqual(["continueHeld", 1]);
  await draw(<Held held={list()} />);
  expect(page.textContent).toBe("none");
});
