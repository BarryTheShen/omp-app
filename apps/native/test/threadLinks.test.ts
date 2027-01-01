import { expect, test } from "bun:test";
import "./fakeReactNative";
import type { AppClient } from "@omp-app/client";
import { sharedListOf } from "../../ui/src/panels/workbench/threads";
import type { ThreadToOpen } from "../src/threadLinks";
import { Part } from "./threads/hooks";

// After the stand-in for react-native.
const { useThreadLinks } = await import("../src/threadLinks");

test("a thread closed long ago opens under the name that was tapped", () => {
  const client = { hasCapability: () => true } as unknown as AppClient;
  const list = {
    threads: [],
    left: [{ owner: null, ids: ["mx772rugka1b7v", "mx1111aaaa2222"] }],
    names: { mx772rugka1b7v: "The disk is almost full" },
  };
  Object.assign(sharedListOf(client), {
    subscribe: () => () => undefined,
    getSnapshot: () => ({ list, missing: false }),
  });
  const opened: ThreadToOpen[] = [];
  const text = new Part(() => useThreadLinks(client, (thread) => opened.push(thread)));
  text.now.open("mx772rugka1b7v");
  // Of this one the app has the id alone: its page reads the rest.
  text.now.open("mx1111aaaa2222");
  expect(opened.map(({ title }) => title)).toEqual(["The disk is almost full", ""]);
  text.leaves();
});
