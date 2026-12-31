// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, test, vi } from "vitest";
import { testPage } from "../../testPage";
import { changeKept, useKeptText } from "./kept";

const device = vi.hoisted(() => new Map<string, string>());
vi.mock("idb-keyval", async () => (await import("../../chat/fakeKeeper")).fakeStore(device));

test("words that come back while the box waits for a line that is gone are in it, and stay as one types on", async () => {
  const port = { get: () => new Promise(() => undefined), subscribe: () => () => undefined };
  const client = { port: () => port } as unknown as AppClient;
  let types: (text: string) => void = () => undefined;
  function Box() {
    const [text, set] = useKeptText(client, "reply:t1");
    types = (next) => set(`${text}${next}`);
    return text;
  }
  const { page, draw } = await testPage(<Box />);
  void changeKept(client, "reply:t1", (held) => `${held}said`);
  await vi.waitFor(() => expect(page.textContent).toBe("said"));
  types(" and typed");
  await draw(<Box />);
  await vi.waitFor(() =>
    expect(JSON.parse(device.get("work:reply:t1") ?? "{}")).toMatchObject({
      text: "said and typed",
    }),
  );
});
