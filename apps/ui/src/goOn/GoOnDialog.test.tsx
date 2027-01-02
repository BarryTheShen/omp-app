// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { HarnessInfo, ThreadId } from "@omp-app/contracts";
import { expect, it } from "vitest";
import { testPage } from "../testPage";
import { GoOnDialog } from "./GoOnDialog";
import { goOn } from "./goOn";

const PI: HarnessInfo = { id: "pi", name: "pi", version: null };

/** A page where the summary of the roof's chat is hidden, and fails once `fail` says so. */
async function hidden(canToast: boolean) {
  let fail: (why: Error) => void = () => undefined;
  const client = {
    harnesses: [PI],
    hasCapability: () => true,
    noteEvent: () => undefined,
    port: () => ({
      look: async () => ({
        threads: 0,
        requests: false,
        messages: 0,
        wakeUps: 0,
        working: false,
        jobs: 0,
        toAll: false,
      }),
      begin: () =>
        new Promise((_done, no) => {
          fail = no;
        }),
    }),
  } as unknown as AppClient;
  const said: string[] = [];
  const toast = (words: string): boolean => canToast && said.push(words) > 0;
  const { now } = await testPage(
    <GoOnDialog client={client} onOpen={() => undefined} onToast={toast} />,
  );
  const on = goOn(client);
  await now(() => on.ask("roof" as ThreadId, "The roof", PI));
  const button = (name: string) =>
    [...document.querySelectorAll("button")].findLast((each) => each.textContent === name);
  await now(() => button("Continue")?.click());
  await now(() => button("Hide")?.click());
  return {
    on,
    said,
    ask: () => now(() => on.ask("shed" as ThreadId, "The shed", PI)),
    fail: () => now(() => fail(new Error("The plan is used up."))),
  };
}

it("a hidden one that fails leaves another that is asked about alone, and is told in passing", async () => {
  const { on, said, ask, fail } = await hidden(true);
  await ask();
  await fail();
  expect(said).toEqual(["Continue in pi: “The roof”: The plan is used up."]);
  expect(on.getSnapshot()).toMatchObject({ title: "The shed", problem: null });
});

it("it comes back where nothing is asked just then, and where nothing on the screen can tell it", async () => {
  const alone = await hidden(true);
  await alone.fail();
  expect(alone.said).toEqual([]);
  expect(alone.on.getSnapshot()).toMatchObject({ title: "The roof" });
  const untold = await hidden(false);
  await untold.ask();
  await untold.fail();
  expect(untold.on.getSnapshot()).toMatchObject({
    title: "The roof",
    problem: "The plan is used up.",
  });
});
