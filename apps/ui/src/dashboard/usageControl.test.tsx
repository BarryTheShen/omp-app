// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { RunningChat } from "@omp-app/contracts";
import { beforeEach, expect, it } from "vitest";
import { forgetLastSeen } from "../lastSeen";
import { testPage } from "../testPage";
import { useUsageControl } from "./usageControl";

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
