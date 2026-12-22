import { AppFailure } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { postOnce, SEND_TRIES, SEND_WITHIN_MS, sendOnce } from "./sendOnce";

const lost = () =>
  new AppFailure({
    code: "unavailable",
    message: "Connection to the app server closed",
    retryable: true,
  });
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

  test("it gives up after its tries, or once its time is up", async () => {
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
    expect(tries).toBe(1);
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
