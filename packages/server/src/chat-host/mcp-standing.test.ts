import { expect, test } from "bun:test";
import { settledConnection } from "./mcp-standing";

type Status = "connected" | "connecting" | "disconnected";

/** A server that stands so at each look, and as at the last one from then on. */
const server = (...looks: [Status, ...Status[]]) => ({
  getConnectionStatus: (): Status => (looks.length > 1 ? looks.shift() : looks[0]) as Status,
});
const soon = { connectingMs: 300, goneMs: 100 };

test("a server that connects once more as the sign-in ends is connected", async () => {
  const again = server("connecting", "disconnected", "connecting", "connected");
  expect(await settledConnection(again, "web", soon)).toBe("connected");
});

test("one that does not come back is said to be as it is", async () => {
  expect(await settledConnection(server("disconnected"), "web", soon)).toBe("disconnected");
  expect(await settledConnection(server("connecting"), "web", soon)).toBe("connecting");
});
