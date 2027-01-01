import { LinkLost } from "@omp-app/client";
import { AppFailure } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { postOnce, runOnce, SEND_TRIES, SEND_WITHIN_MS, sendOnce } from "./sendOnce";

const lost = () => new LinkLost("The connection to the server was closed");
const refused = () =>
  new AppFailure({ code: "invalid_args", message: "No such model", retryable: false });
const server = (sendOnceToo: boolean) => ({
  hasCapability: (key: string) => sendOnceToo && key === "host.send-once",
});

describe("a message sent on a bad link", () => {
  test("an answer lost with the link sends it again with the same id, and its answer ends it", async () => {
    const ids: (string | undefined)[] = [];
    const answer = await sendOnce(server(true), async (sendId) => {
      ids.push(sendId);
      if (ids.length < 3) throw lost();
      return "taken";
    });
    expect(answer).toBe("taken");
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toMatch(/^send-/);
  });

  test("a refusal stands at once: the text goes back to the box", async () => {
    let tries = 0;
    await expect(
      sendOnce(server(true), async () => {
        tries += 1;
        throw refused();
      }),
    ).rejects.toThrow("No such model");
    expect(tries).toBe(1);
  });

  test("a laptop closed for hours right after Send does not end it: it goes again once awake", async () => {
    let now = 0;
    const ids: (string | undefined)[] = [];
    const answer = await sendOnce(
      server(true),
      async (sendId) => {
        ids.push(sendId);
        if (ids.length === 1) {
          now += 8 * 60 * 60_000;
          throw lost();
        }
        // The line drops once more as the network wakes.
        if (ids.length === 2) throw lost();
        return "taken";
      },
      () => now,
    );
    expect(answer).toBe("taken");
    expect(new Set(ids).size).toBe(1);
  });

  test("it gives up after its tries, or a few tries after its time is up", async () => {
    let tries = 0;
    await expect(
      sendOnce(server(true), async () => {
        tries += 1;
        throw lost();
      }),
    ).rejects.toThrow("closed");
    expect(tries).toBe(SEND_TRIES);
    let now = 0;
    tries = 0;
    await expect(
      sendOnce(
        server(true),
        async () => {
          tries += 1;
          now += SEND_WITHIN_MS;
          throw lost();
        },
        () => now,
      ),
    ).rejects.toThrow("closed");
    expect(tries).toBeLessThan(10);
  });

  test("a server that does not take sends once gets one try, without an id", async () => {
    const ids: (string | undefined)[] = [];
    await expect(
      sendOnce(server(false), async (sendId) => {
        ids.push(sendId);
        throw lost();
      }),
    ).rejects.toThrow("closed");
    expect(ids).toEqual([undefined]);
  });
});

describe("a Workbench post sent on a bad link", () => {
  const taking = (capabilities: readonly string[]) => ({
    hasCapability: (key: string) => capabilities.includes(key),
  });

  test("a lost answer sends the post again with the same id, when the server keeps posts once", async () => {
    const sent: { sendId?: string }[] = [];
    const answer = await postOnce(taking(["host.threads-send-once"]), async (once) => {
      sent.push(once);
      if (sent.length < 2) throw lost();
      return "posted";
    });
    expect(answer).toBe("posted");
    expect(sent).toHaveLength(2);
    expect(sent[0]?.sendId).toMatch(/^send-/);
    expect(sent[1]).toEqual(sent[0]);
  });

  test("a server that keeps chat messages once but not posts gets the post once, with no id it would refuse", async () => {
    const sent: { sendId?: string }[] = [];
    await expect(
      postOnce(taking(["host.send-once"]), async (once) => {
        sent.push(once);
        throw lost();
      }),
    ).rejects.toThrow("closed");
    expect(sent).toEqual([{}]);
  });
});

describe("a command that outlives the link it was sent over", () => {
  /** A link that is back a moment after each loss, to the server `servers` names next. */
  const link = (servers: string[]) => {
    const heard = new Set<(event: { state: string }) => void>();
    const client = {
      hasCapability: () => true,
      instanceId: servers.shift(),
      connectionState: "open",
      onConnectionState: (listener: (event: { state: string }) => void) => {
        heard.add(listener);
        return () => heard.delete(listener);
      },
    };
    const drop = () => {
      client.connectionState = "reconnecting";
      setTimeout(() => {
        client.instanceId = servers.shift() ?? client.instanceId;
        client.connectionState = "open";
        for (const listener of [...heard]) listener({ state: "open" });
      }, 0);
      return lost();
    };
    return { client: client as never, drop };
  };

  test("its answer is asked for again once the link is back, as the same command", async () => {
    const { client, drop } = link(["server-1"]);
    const ids: (string | undefined)[] = [];
    const answer = await runOnce(client, async (sendId) => {
      ids.push(sendId);
      if (ids.length < 4) throw drop();
      return "done";
    });
    expect(answer).toBe("done");
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(1);
  });

  test("a server replaced meanwhile does not run it a second time", async () => {
    const { client, drop } = link(["server-1", "server-2"]);
    let runs = 0;
    await expect(
      runOnce(client, async () => {
        runs += 1;
        throw drop();
      }),
    ).rejects.toThrow("The server restarted before it answered");
    expect(runs).toBe(1);
  });
});
