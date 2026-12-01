import { describe, expect, test } from "vitest";
import { OpenGate } from "./openGate";

/** Whether the promise has settled by the time the microtasks queued now have run. */
async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  return done;
}

describe("when a pane opens its chat (#2768)", () => {
  test("on a desktop the panes of the workspace in front open at once, also the ones it gets later", async () => {
    const gate = new OpenGate(true);
    gate.showView("front");
    expect(await settled(gate.wait("a", "front"))).toBe(true);
    expect(await settled(gate.wait("b", "front"))).toBe(true);
  });

  test("on a desktop a workspace never in front opens nothing until it comes to the front", async () => {
    const gate = new OpenGate(true);
    gate.showView("front");
    const behindA = gate.wait("a", "behind");
    const behindB = gate.wait("b", "behind");
    expect(await settled(behindA)).toBe(false);
    expect(await settled(behindB)).toBe(false);
    gate.showView("behind");
    expect(await settled(behindA)).toBe(true);
    expect(await settled(behindB)).toBe(true);
  });

  test("on a phone a pane waits until it is in front; the pane in front opens, also its next chats", async () => {
    const gate = new OpenGate(false);
    gate.showView("tab");
    const behind = gate.wait("behind", "tab");
    gate.allow("front");
    expect(await settled(gate.wait("front", "tab"))).toBe(true);
    expect(await settled(gate.wait("front", "tab"))).toBe(true);
    expect(await settled(behind)).toBe(false);
    gate.allow("behind");
    expect(await settled(behind)).toBe(true);
  });

  test("leaving the phone layout opens the waiting panes of workspaces shown; a closed pane waits no more", async () => {
    const gate = new OpenGate(false);
    gate.showView("shown");
    const first = gate.wait("first", "shown");
    const closed = gate.wait("closed", "shown");
    const unseen = gate.wait("unseen", "never");
    gate.forget("closed");
    gate.setEveryPane(true);
    expect(await settled(first)).toBe(true);
    expect(await settled(closed)).toBe(false);
    expect(await settled(unseen)).toBe(false);
  });
});
