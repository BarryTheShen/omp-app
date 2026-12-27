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
