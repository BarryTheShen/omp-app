// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it } from "vitest";
import { testPage } from "../../testPage";
import { useWhatRan } from "./machines";

it("what ran on a computer is not said to be nothing while it is read, nor another computer's", async () => {
  const answers = new Map<string, (command: string) => void>();
  const client = {
    port: () => ({
      history: ({ machineId }: { machineId: string }) =>
        new Promise((resolve) =>
          answers.set(machineId, (command) =>
            resolve({ activity: [{ record: { machineId, seq: 1, endedAt: null, command } }] }),
          ),
        ),
    }),
  } as unknown as AppClient;
  let now = {} as ReturnType<typeof useWhatRan>;
  function Panel() {
    now = useWhatRan(client, () => undefined);
    return null;
  }
  const page = await testPage(<Panel />);
  await page.now(() => now.toggle("laptop"));
  expect(now.history).toBeNull();
  await page.now(() => now.toggle("server"));
  await page.now(() => answers.get("server")?.("uptime"));
  await page.now(() => answers.get("laptop")?.("ls"));
  expect(now.open).toBe("server");
  expect(now.history?.map((each) => each.record.command)).toEqual(["uptime"]);
  await page.now(() => now.toggle("server"));
  expect(now.open).toBeNull();
});

it("a list that could not be read does not go on being read: its row folds, and the next press asks again", async () => {
  let asked = 0;
  const client = {
    port: () => ({
      history: () => {
        asked += 1;
        return asked === 1
          ? Promise.reject(new Error("The line is gone."))
          : Promise.resolve({ activity: [] });
      },
    }),
  } as unknown as AppClient;
  const failures: unknown[] = [];
  let now = {} as ReturnType<typeof useWhatRan>;
  function Panel() {
    now = useWhatRan(client, (failure) => failures.push(failure));
    return null;
  }
  const page = await testPage(<Panel />);
  await page.now(() => now.toggle("laptop"));
  expect(failures).toHaveLength(1);
  expect(now.open).toBeNull();
  await page.now(() => now.toggle("laptop"));
  expect(now.open).toBe("laptop");
  expect(now.history).toEqual([]);
});
