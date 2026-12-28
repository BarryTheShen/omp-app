// @vitest-environment jsdom
import { expect, it } from "vitest";
import { runCard } from "./sandbox";

it("starts every card's program from one address, kept once for the page", () => {
  runCard("", [], () => undefined);
  const page = document.querySelector("iframe")?.srcdoc ?? "";
  const script = page.slice(page.indexOf("<script>") + 8, page.lastIndexOf("</script>"));
  const parent = { postMessage: () => undefined };
  let hear = (_event: unknown): void => undefined;
  let made = 0;
  const started: string[] = [];
  new Function("addEventListener", "parent", "URL", "Worker", script)(
    (_type: string, listener: typeof hear) => {
      hear = listener;
    },
    parent,
    { createObjectURL: () => `blob:${++made}` },
    class {
      constructor(address: string) {
        started.push(address);
      }
      postMessage(): void {}
    },
  );
  for (const id of [1, 2, 3])
    hear({ source: parent, data: { kind: "start", id, code: "", names: [] } });
  expect(started).toEqual(["blob:1", "blob:1", "blob:1"]);
  expect(made).toBe(1);
});
