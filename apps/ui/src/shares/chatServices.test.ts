import type { AppClient } from "@omp-app/client";
import { AppFailure, type ThreadId } from "@omp-app/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type ChatService, followChatServices, servicesWords } from "./chatServices";

const CHAT = "chat-1" as ThreadId;
const service = (port: number, program: string | null = "python3"): ChatService => ({
  id: `s${port}`,
  program,
  port,
  url: null,
});

describe("what a chat's row says of its services", () => {
  test("one by its port; several in one sentence, the newest three by their ports", () => {
    expect(servicesWords([service(3000)])).toBe(
      "python3 is listening on port 3000. It opens on your paired devices.",
    );
    expect(servicesWords([service(3000, null)])).toBe(
      "A service is listening on port 3000. It opens on your paired devices.",
    );
    expect(servicesWords([service(3000), service(3001)])).toBe(
      "python3 is listening on ports 3000 and 3001. They open on your paired devices.",
    );
    expect(servicesWords([service(3000), service(3001, "node"), service(3002)])).toBe(
      "3 services are listening on ports 3000, 3001 and 3002. They open on your paired devices.",
    );
    expect(servicesWords([3000, 3001, 3002, 3003, 3004].map((port) => service(port)))).toBe(
      "python3 is listening on ports 3002, 3003, 3004 and 2 more. They open on your paired devices.",
    );
  });
});

/** An app client whose shares are `live`, that tells what the shares port publishes, and how often a link was asked for. */
function shares(live: Set<string>) {
  const heard = new Map<string, (payload: unknown) => void>();
  let asked = 0;
  const client = {
    port: () => ({
      open: async ({ id }: { id: string }) => {
        asked += 1;
        if (live.has(id)) return { url: `https://a/${id}/${asked}` };
        throw new AppFailure({ code: "not_found", message: "Ended.", retryable: false });
      },
    }),
    subscribe: async (_port: unknown, event: string) => ({
      onEvent: (listener: (payload: unknown) => void) => {
        heard.set(event, listener);
        return () => heard.delete(event);
      },
      unsubscribe: async () => undefined,
    }),
  } as unknown as AppClient;
  const start = (port: number, threadId: ThreadId = CHAT): void => {
    live.add(`s${port}`);
    heard.get("sharedForChat")?.({
      threadId,
      share: { id: `s${port}`, port },
      program: "python3",
    });
  };
  return { client, start, changed: () => heard.get("changed")?.({ at: 0 }), asked: () => asked };
}

describe("a chat's services, followed", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("one that stopped goes, the others stay with their links; another chat's never comes", async () => {
    const live = new Set<string>();
    const { client, start, changed, asked } = shares(live);
    const seen: (readonly ChatService[])[] = [];
    const followed = followChatServices(
      client,
      () => CHAT,
      (services) => seen.push(services),
    );
    await vi.advanceTimersByTimeAsync(0);
    start(3000);
    start(3001);
    start(9000, "chat-2" as ThreadId);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)?.map(({ port, url }) => [port, url])).toEqual([
      [3000, "https://a/s3000/1"],
      [3001, "https://a/s3001/2"],
    ]);

    // Many changes at once have each link looked at once.
    live.delete("s3000");
    for (let times = 0; times < 20; times += 1) changed();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(asked()).toBe(4);
    expect(seen.at(-1)?.map(({ port }) => port)).toEqual([3001]);
    live.delete("s3001");
    changed();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen.at(-1)).toEqual([]);
    followed.stop();
  });

  test("a closed row's services do not come back; one that starts later does", async () => {
    const live = new Set<string>();
    const { client, start, changed } = shares(live);
    const seen: (readonly ChatService[])[] = [];
    const followed = followChatServices(
      client,
      () => CHAT,
      (services) => seen.push(services),
    );
    await vi.advanceTimersByTimeAsync(0);
    start(3000);
    await vi.advanceTimersByTimeAsync(0);
    followed.close();
    const shown = seen.length;
    changed();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen.length).toBe(shown);
    start(3002);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)?.map(({ port }) => port)).toEqual([3002]);
    followed.stop();
  });
});
