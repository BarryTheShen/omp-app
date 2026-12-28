import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { type Desktop, type Item, pick, type Which } from "./desktop";
import { readQr } from "./qr";
import { type Server, serverHas, until } from "./server";
import { world } from "./world";

/**
 * A second device paired by the code the app shows, against a real server: the code is read off the screen, as its camera
 * does, and the device is let in where the code stood (Settings → App → Devices). Each check leaves Settings closed.
 */
const PICTURE: Which = { name: "QR code for the new device to scan" };
const button = (says: string): Which => ({ says, kind: /Button/, top: true });

async function post(server: Server, path: string, body: object): Promise<Record<string, string>> {
  const { origin } = server;
  const answer = await fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  });
  expect(answer.ok).toBe(true);
  return (await answer.json()) as Record<string, string>;
}

/** Another device: what it sends for a code it scanned, and the digits on its screen (`contracts` `scan-code.ts`). */
class Scanner {
  readonly #own = randomBytes(32);
  readonly #link: URL;
  #request = "";
  constructor(
    readonly server: Server,
    link: string,
  ) {
    this.#link = new URL(link);
  }
  #made(...parts: readonly string[]): Buffer {
    const secret = this.#link.hash.replace("#scan=", "");
    const key = createHash("sha256").update(secret).digest();
    return createHmac("sha256", key)
      .update(["omp-app scan", ...parts].join("\n"))
      .digest();
  }
  get #by(): string {
    return createHash("sha256").update(this.#own).digest("base64url");
  }
  get digits(): string {
    const number = this.#made("number", this.#by, this.#link.host).readUInt32BE(0) % 1_000_000;
    return String(number)
      .padStart(6, "0")
      .replace(/(?=...$)/, " ");
  }
  /** Scans the code; how the server took it. */
  async scan(name: string): Promise<string | undefined> {
    const answer = await post(this.server, "/pair/scan", {
      scan: this.#made("id").toString("base64url"),
      proof: this.#made("scanned", this.#by).toString("base64url"),
      by: this.#by,
      name,
      kind: "browser",
    });
    this.#request = answer.requestId ?? "";
    return answer.status;
  }
  /** Asks for its key. */
  async claim(): Promise<string | undefined> {
    const scanner = this.#own.toString("base64url");
    const body = { requestId: this.#request, scanner, keep: "host" };
    return (await post(this.server, "/pair/claim", body)).status;
  }
}

/** Scrolls Settings until all of it is in sight. */
async function reach(app: Desktop, which: Which): Promise<Item> {
  const page = await app.one({ id: "settings-page" });
  return until("it in sight", async () => {
    const found = (await app.all(which)).at(0);
    if (found !== undefined && found.seen === undefined) return found;
    // It may stand above: a slow computer's turn of the wheel went past it.
    const above = pick(await app.see("whole"), which).some(({ y }) => y < page.y);
    app.wheel(page, above ? -2 : 2);
    await app.settle();
    return undefined;
  });
}
async function openDevices(app: Desktop): Promise<void> {
  await app.press({ name: "Settings" });
  await app.press(await reach(app, button("Pair a new device")));
}
/** What the code on the screen holds. */
async function shownLink(app: Desktop): Promise<string> {
  await reach(app, PICTURE);
  const { x, y, w, h } = await app.still(PICTURE);
  // Without its round corners, where the page shows.
  const [wide, tall] = [Math.round(w) - 16, Math.round(h) - 16];
  const part = `${wide}x${tall}+${Math.round(x) + 8}+${Math.round(y) + 8}`;
  const file = app.picture("shown-code");
  const { status, stdout } = spawnSync("convert", [file, "-crop", part, "-depth", "8", "gray:-"]);
  expect(status).toBe(0);
  return readQr(stdout, wide);
}

const checks = world({ size: [1400, 1000] });
const check: typeof checks = serverHas("host.shown-codes") ? checks : () => undefined;

check(
  "a device that scanned the code is let in where the code stood; what the code holds is told nowhere",
  async ({ app, server }) => {
    await openDevices(app);
    const link = await shownLink(app);
    expect(link).toMatch(/^https?:\/\/[^/]+\/#scan=[A-Za-z0-9_-]{22}$/);
    const phone = new Scanner(server, link);
    expect(await phone.scan("Kitchen tablet")).toBe("waiting");
    await app.one({ text: /^Kitchen tablet \(browser\) scanned the code/ });
    expect(await app.all(PICTURE)).toEqual([]);
    await reach(app, { text: phone.digits });
    // The digits stand here alone, not in the prompt over the page too.
    expect(await app.all({ text: /asks to pair with this app/ })).toEqual([]);
    expect(await phone.claim()).toBe("waiting");
    await app.press(await reach(app, button("Allow")));
    await app.one({ text: "Kitchen tablet is paired." });
    expect(await phone.claim()).toBe("paired");
    await app.one({ name: "Kitchen tablet", kind: "Label" });
    const secret = link.split("#scan=")[1] as string;
    expect(JSON.stringify(await app.see("whole"))).not.toContain(secret);
    // Neither its log nor any other file of the app holds it. (2 is a file that went while grep read the others.)
    expect(spawnSync("grep", ["-rqaF", secret, app.root]).status).not.toBe(0);
    app.key("Escape");
  },
);

check("one turned down, and a code that two devices scanned", async ({ app, server }) => {
  await openDevices(app);
  const first = new Scanner(server, await shownLink(app));
  expect(await first.scan("Old phone")).toBe("waiting");
  await app.press(await reach(app, button("Deny")));
  await app.one({ text: "Old phone was turned down." });
  expect(await first.claim()).toBe("denied");
  await app.press(await reach(app, button("New code")));
  const link = await shownLink(app);
  expect(await new Scanner(server, link).scan("Mine")).toBe("waiting");
  expect(await new Scanner(server, link).scan("A stranger's")).toBe("twice");
  await app.one({ text: /^Two devices scanned this code, so neither was let in\./ });
  expect(await app.all(button("Allow"))).toEqual([]);
  app.key("Escape");
});

check(
  "a code to type takes its place and ends it, and so does closing Settings",
  async ({ app, server }) => {
    await openDevices(app);
    const first = await shownLink(app);
    await app.press(await reach(app, button("Type a code instead")));
    await app.one({ text: /^[A-Z0-9]{4}-[A-Z0-9]{4}$/ });
    expect(await app.all(PICTURE)).toEqual([]);
    expect(await new Scanner(server, first).scan("Too late")).toBe("expired");
    await app.press(await reach(app, button("Scan a code instead")));
    const second = await shownLink(app);
    expect(second).not.toBe(first);
    app.key("Escape");
    await app.gone({ id: "settings-page" });
    expect(await new Scanner(server, second).scan("Too late")).toBe("expired");
  },
);
