import { describe, expect, test } from "bun:test";
import { PAIRING_CODE_TRIES, PAIRING_REQUEST_MS } from "@omp-app/contracts";
import { DENIED_MAX, DENIED_MS, PairingDesk, WAITING_REQUESTS_MAX } from "./pairing";

/** A desk on a clock the test moves. */
function deskAt(start = 1_000_000) {
  let now = start;
  const desk = new PairingDesk({ now: () => now });
  return {
    desk,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("pairing by a paired device's answer", () => {
  test("a request waits, is listed with its 6 digits, and once allowed gives the asking device its name and kind, for as long as it lasts", () => {
    const { desk, advance } = deskAt();
    const asked = desk.ask("iPhone · Home Screen app", "home-screen-app");
    if (typeof asked === "string") throw new Error(asked);
    expect(asked.code).toMatch(/^\d{6}$/);
    expect(desk.claim(asked.requestId)).toEqual({ status: "waiting" });
    const [listed] = desk.waiting();
    expect(listed).toMatchObject({ name: "iPhone · Home Screen app", code: asked.code });
    // The list shows a request by its id, never by the secret that collects the key.
    expect(listed?.id).not.toBe(asked.requestId);

    expect(desk.allow(listed?.id ?? "")).toBe(true);
    expect(desk.waiting()).toEqual([]);
    const allowed = {
      status: "allowed" as const,
      name: "iPhone · Home Screen app",
      kind: "home-screen-app" as const,
      framing: {},
    };
    expect(desk.claim(asked.requestId)).toEqual(allowed);
    // Asked again, as the answer was lost.
    expect(desk.claim(asked.requestId)).toEqual(allowed);
    advance(PAIRING_REQUEST_MS);
    expect(desk.claim(asked.requestId)).toEqual({ status: "expired" });
  });

  test("a denied request says so to the asking device once; an answered request takes no second answer", () => {
    const { desk } = deskAt();
    const asked = desk.ask("Laptop", "browser");
    if (typeof asked === "string") throw new Error(asked);
    const id = desk.waiting()[0]?.id ?? "";
    expect(desk.deny(id)).toBe(true);
    expect(desk.allow(id)).toBe(false);
    expect(desk.claim(asked.requestId)).toEqual({ status: "denied" });
    expect(desk.claim(asked.requestId)).toEqual({ status: "expired" });
  });

  test("an unanswered request ends after 5 minutes: it leaves the list and can no longer be allowed or collected", () => {
    const { desk, advance } = deskAt();
    const asked = desk.ask("Laptop", "browser");
    if (typeof asked === "string") throw new Error(asked);
    const id = desk.waiting()[0]?.id ?? "";
    advance(PAIRING_REQUEST_MS);
    expect(desk.waiting()).toEqual([]);
    expect(desk.allow(id)).toBe(false);
    expect(desk.claim(asked.requestId)).toEqual({ status: "expired" });
    desk.dispose();
  });

  test("three requests of an address wait at once, and what a stranger fills keeps no other from asking", () => {
    const { desk } = deskAt();
    const asks = (name: string, from: string) => desk.ask(name, "browser", {}, from);
    for (let n = 0; n < WAITING_REQUESTS_MAX; n++)
      expect(asks(`d${n}`, "1.1.1.1")).not.toBe("busy");
    expect(asks("one more", "1.1.1.1")).toBe("busy");
    expect(asks("the owner's phone", "2.2.2.2")).toMatchObject({ code: expect.any(String) });
    // Turned down, what else it asked goes with it, and it may ask once more; after the second time it waits.
    expect(desk.deny(desk.waiting()[0]?.id ?? "")).toBe(true);
    expect(desk.waiting().map(({ name }) => name)).toEqual(["the owner's phone"]);
    expect(asks("again", "1.1.1.1")).toMatchObject({ code: expect.any(String) });
    expect(desk.deny(desk.waiting().find(({ name }) => name === "again")?.id ?? "")).toBe(true);
    expect(asks("and again", "1.1.1.1")).toBe("denied");
    desk.dispose();
  });

  test("an address turned down twice asks again after 5 minutes", () => {
    const { desk, advance } = deskAt();
    for (let n = 0; n < DENIED_MAX; n++) {
      desk.ask("Phone", "browser");
      desk.deny(desk.waiting()[0]?.id ?? "");
    }
    expect(desk.ask("Phone", "browser")).toBe("denied");
    advance(DENIED_MS);
    expect(desk.ask("Phone", "browser")).toMatchObject({ code: expect.any(String) });
    desk.dispose();
  });

  test("a device's name is one plain line, whatever it says of itself", () => {
    const { desk } = deskAt();
    desk.ask("iPhone\n\nYour own\u202e enohPi", "browser");
    expect(desk.waiting()[0]?.name).toBe("iPhone Your own enohPi");
    desk.dispose();
  });

  test("the paired devices hear each new request and each answer", () => {
    const { desk } = deskAt();
    let heard = 0;
    desk.subscribe(() => {
      heard += 1;
    });
    desk.ask("Laptop", "browser");
    desk.allow(desk.waiting()[0]?.id ?? "");
    expect(heard).toBe(2);
    desk.dispose();
  });

  test("a request from a panel carries its frame to the list and to the answer; a paired-before name is looked up for a known origin only", () => {
    const KNOWN = "moz-extension://1a2b3c4d-0000-4000-8000-000000000001";
    const NEW = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
    const desk = new PairingDesk({
      now: () => 1_000_000,
      framedBefore: (origin) => (origin === KNOWN ? "Zen sidebar on my-laptop" : null),
    });
    desk.ask("Again", "browser", { framed: true, framedBy: KNOWN });
    desk.ask("First", "browser", { framed: true, framedBy: NEW });
    const unknown = desk.ask("Unnamed", "browser", { framed: true });
    desk.ask("Page", "browser", {}, "1.1.1.1");
    if (typeof unknown === "string") throw new Error(unknown);

    const rows = new Map(desk.waiting().map((row) => [row.name, row]));
    expect(rows.get("Again")).toMatchObject({
      framed: true,
      framedBy: KNOWN,
      framedBefore: "Zen sidebar on my-laptop",
    });
    expect(rows.get("First")).toMatchObject({ framed: true, framedBy: NEW, framedBefore: null });
    // A frame that did not say whose it is is a panel all the same, and matches no earlier device.
    const unnamed = rows.get("Unnamed");
    expect(unnamed).toMatchObject({ framed: true });
    expect(unnamed).not.toHaveProperty("framedBy");
    expect(unnamed).not.toHaveProperty("framedBefore");
    // A page of its own says nothing of a frame.
    const page = rows.get("Page");
    expect(page).toBeDefined();
    expect(page).not.toHaveProperty("framed");
    expect(page).not.toHaveProperty("framedBy");
    expect(page).not.toHaveProperty("framedBefore");

    desk.allow(unnamed?.id ?? "");
    expect(desk.claim(unknown.requestId)).toEqual({
      status: "allowed",
      name: "Unnamed",
      kind: "browser",
      framing: { framed: true },
    });
    desk.dispose();
  });
});

describe("pairing with a one-time code", () => {
  test("the code pairs once, typed in any case, with or without its dash", () => {
    const { desk } = deskAt();
    const { code } = desk.newCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const typed = `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`;
    expect(desk.enterCode(typed)).toEqual({ status: "ok" });
    expect(desk.enterCode(code)).toEqual({ status: "expired" });
  });

  test("5 wrong entries end the code; it then fails even when right", () => {
    const { desk } = deskAt();
    const { code } = desk.newCode();
    const wrong = code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA";
    for (let left = PAIRING_CODE_TRIES - 1; left >= 0; left--) {
      expect(desk.enterCode(wrong)).toEqual({ status: "wrong", triesLeft: left });
    }
    expect(desk.enterCode(code)).toEqual({ status: "expired" });
    // They were one address's tries: it is still good for the device it was made for.
    expect(desk.enterCode(code, true, "2.2.2.2")).toEqual({ status: "ok" });
  });

  test("a code ends after 10 minutes, and a new one replaces the one before", () => {
    const { desk, advance } = deskAt();
    const first = desk.newCode().code;
    const second = desk.newCode().code;
    if (first !== second)
      expect(desk.enterCode(first)).toEqual({ status: "wrong", triesLeft: PAIRING_CODE_TRIES - 1 });
    advance(10 * 60_000);
    expect(desk.enterCode(second)).toEqual({ status: "expired" });
  });

  test("with no code made, every entry is expired and uses nothing up", () => {
    const { desk } = deskAt();
    expect(desk.enterCode("K7F3-QX9M")).toEqual({ status: "expired" });
  });
});
