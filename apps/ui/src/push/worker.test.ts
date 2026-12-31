import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";

/** The service worker (`public/sw.js`) in a stand-in for a browser's: what it listens to, and what it shows. */
function worker() {
  const heard = new Map<string, (event: unknown) => void>();
  const showNotification = vi.fn(async (_title: string, _options: Record<string, unknown>) => {});
  const self = {
    location: { origin: "https://omp.test" },
    registration: { showNotification },
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      void heard.set(type, listener),
  };
  const source = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  new Function("self", source)(self);
  const push = (message: unknown): void =>
    heard.get("push")?.({ data: { json: () => message }, waitUntil: () => {} });
  return { push, shown: () => showNotification.mock.calls.map(([, options]) => options) };
}

test("a chat's newer notification takes the older one's place, and is heard as a new one", () => {
  const { push, shown } = worker();
  push({ title: "Fix the build", body: "Complete", chat: "t-1", tag: "chat-t-1" });
  push({ title: "Fix the build", body: "Waiting for you", chat: "t-1", tag: "chat-t-1" });
  // Without a tag a browser refuses `renotify`, and shows nothing.
  push({ title: "omp app", body: "Hello" });
  expect(shown()).toMatchObject([
    { body: "Complete", tag: "chat-t-1", renotify: true },
    { body: "Waiting for you", tag: "chat-t-1", renotify: true },
    { body: "Hello" },
  ]);
  expect(shown()[2]).not.toHaveProperty("renotify");
});
