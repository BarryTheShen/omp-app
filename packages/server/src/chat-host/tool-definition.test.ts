import { expect, test } from "bun:test";
import { HostRequests } from "../chat-program/requests";
import { askServer } from "./tool-definition";

test("a stop ends a call of the app's own tools that the server has not answered yet", async () => {
  const requests = new HostRequests(() => true);
  const stop = new AbortController();
  const list = { agent: "main", action: "list" } as const;
  const call = askServer(requests, "app.todos", list, stop.signal);
  stop.abort();
  await expect(call).rejects.toThrow("The call was stopped.");
});

test("a call that was stopped before it began is not sent, and ends", async () => {
  let sent = 0;
  const requests = new HostRequests(() => {
    sent += 1;
    return true;
  });
  const list = { agent: "main", action: "list" } as const;
  const call = askServer(requests, "app.todos", list, AbortSignal.abort());
  await expect(Promise.race([call, Bun.sleep(50)])).rejects.toThrow("The call was stopped.");
  expect(sent).toBe(0);
});
