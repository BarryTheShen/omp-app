// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it } from "vitest";
import { testPage } from "../testPage";
import { RecentRecordings } from "./RecentRecordings";

const recording = { id: "one", startedAt: 0, text: "Hello there", pieces: [] };

it("no recordings are said to be none before they are read, and one that was not deleted comes back", async () => {
  let list: (rows: unknown) => void = () => undefined;
  let refuse: (why: Error) => void = () => undefined;
  const client = {
    onOutage: () => () => undefined,
    subscribe: async () => ({ onEvent: () => () => undefined }),
    port: () => ({
      list: () => new Promise((resolve) => (list = resolve)),
      discard: () => new Promise((_, reject) => (refuse = reject)),
    }),
  } as unknown as AppClient;
  const { now } = await testPage(
    <RecentRecordings client={client} open onOpenChange={() => undefined} />,
  );
  // The dialog stands in a place of its own, outside the page's element.
  const says = () => document.body.textContent ?? "";
  const press = (label: string) =>
    now(() =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent?.includes(label))
        ?.click(),
    );
  expect(says()).not.toContain("No recordings yet");
  await now(() => list({ recordings: [recording] }));
  expect(says()).toContain("Hello there");
  await press("Delete");
  await press("Confirm delete");
  expect(says()).not.toContain("Hello there");
  await now(() => refuse(new Error("The disk is full.")));
  expect(says()).toContain("Hello there");
  expect(says()).toContain("Could not delete the recording. The disk is full.");
});
