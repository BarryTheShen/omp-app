/**
 * Codes a paired device's screen shows (`showCode`), scanned by a new device through a running server: a scan only asks,
 * and each way to get in past the person at that screen is tried.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import {
  DEVICE_COOKIE,
  PAIRING_PATHS,
  PairingClaimed,
  PairingScanned,
  readScanLink,
  SHOWN_CODE_MS,
  scanProofs,
  toBase64Url,
} from "@omp-app/contracts";
import { createLogger } from "../logging";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { type AppServer, createAppServer } from "../server";
import { type DevicePairing, openDevicePairing } from "./index";
import { SHOWN_CODE_QUIET_MS } from "./shown-codes";

const DATA = join(import.meta.dir, "../../../../.data");
const REMOTE = { origin: "https://devbox.tail1234.ts.net", host: "devbox.tail1234.ts.net" };
const sha256 = (bytes: Uint8Array): Uint8Array => createHash("sha256").update(bytes).digest();

const roots: string[] = [];
const apps: AppServer[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.stop();
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

/** A server whose clock the test moves, and what its log says. */
async function serve() {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "shown-codes-"));
  roots.push(root);
  let now = Date.now();
  const logger = createLogger({ dir: join(root, "log") });
  const pairing = await openDevicePairing({ appDataDir: root, now: () => now, logger });
  const app = createAppServer({
    port: 0,
    token: "launch-token",
    uiRoot: `${join(import.meta.dir, "..", "test-fixtures")}/ui`,
    remote: REMOTE,
    devices: pairing,
    logger,
  });
  apps.push(app);
  return {
    app,
    pairing,
    show: () => pairing.shown.show(REMOTE.origin),
    log: () => Bun.file(join(root, "log", "omp-app.log")).text(),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function post(app: AppServer, path: string, body: unknown) {
  return fetch(`${app.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: REMOTE.origin, host: REMOTE.host },
    body: JSON.stringify(body),
  });
}

/** A new device, with bytes of its own. */
class NewDevice {
  readonly bytes = toBase64Url(randomBytes(32));
  readonly by = toBase64Url(sha256(Buffer.from(this.bytes, "base64url")));
  requestId = "";

  constructor(
    readonly app: AppServer,
    readonly name = "iPhone",
  ) {}

  async scan(link: string): Promise<PairingScanned> {
    const read = readScanLink(link);
    if (read === null) throw new Error("no link");
    const proofs = scanProofs(sha256, read.secret);
    const response = await post(this.app, PAIRING_PATHS.scan, {
      scan: await proofs.id(),
      proof: await proofs.scanned(this.by),
      by: this.by,
      name: this.name,
      kind: "iphone-app",
    });
    const answer = PairingScanned.parse(await response.json());
    if (answer.status === "waiting") this.requestId = answer.requestId;
    return answer;
  }

  async claim(scanner: string | null = this.bytes): Promise<PairingClaimed> {
    const response = await post(this.app, PAIRING_PATHS.claim, {
      requestId: this.requestId,
      keep: "host",
      ...(scanner === null ? {} : { scanner }),
    });
    return PairingClaimed.parse(await response.json());
  }
}

/** What the screen shows of the device that asks. */
function asking(pairing: DevicePairing, id: string) {
  const state = pairing.shown.state(id);
  if (state.state !== "asks") throw new Error(`the screen shows ${state.state}`);
  return state;
}

describe("a code that a paired device's screen shows", () => {
  test("a scan only asks; the key comes once that screen allows it, and both show the same number", async () => {
    const { app, pairing, show } = await serve();
    const code = await show();
    const phone = new NewDevice(app);
    const answer = await phone.scan(code.link);
    if (answer.status !== "waiting") throw new Error(answer.status);
    const link = readScanLink(code.link);
    const proofs = scanProofs(sha256, link?.secret ?? "");
    expect(answer.proof).toBe(await proofs.server(phone.by));
    // The number is not sent: the device works it out, for the host it was asked for.
    expect(answer).not.toHaveProperty("number");
    const asks = asking(pairing, code.id);
    expect(asks).toMatchObject({ name: "iPhone", kind: "iphone-app" });
    expect(asks.number).toBe(await proofs.number(phone.by, REMOTE.host));
    expect(await phone.claim()).toEqual({ status: "waiting" });
    expect(pairing.store.list()).toHaveLength(0);
    // Pages that show no code are told nothing of it.
    expect(pairing.desk.waiting()).toHaveLength(0);

    expect(pairing.shown.answer(code.id, asks.requestId, true)).toEqual({
      state: "allowed",
      name: "iPhone",
    });
    const paired = await phone.claim();
    expect(paired).toMatchObject({ status: "paired", key: expect.any(String) });
    // An answer lost with the line is the same when asked for again.
    expect(await phone.claim()).toEqual(paired);
    expect(pairing.store.list().map((device) => device.name)).toEqual(["iPhone"]);
  });

  test("the key goes to the scanner's own bytes alone", async () => {
    const { app, pairing, show } = await serve();
    const code = await show();
    const phone = new NewDevice(app);
    await phone.scan(code.link);
    pairing.shown.answer(code.id, asking(pairing, code.id).requestId, true);
    expect(await phone.claim(null)).toEqual({ status: "expired" });
    expect(await phone.claim(new NewDevice(app).bytes)).toEqual({ status: "expired" });
    expect(await phone.claim()).toMatchObject({ status: "paired" });
  });

  test("a second device ends a code nobody allowed yet, for both", async () => {
    const { app, pairing, show } = await serve();
    const code = await show();
    const [first, second] = [new NewDevice(app, "Mallory"), new NewDevice(app)];
    await first.scan(code.link);
    const { requestId } = asking(pairing, code.id);
    // Its answer was lost and it asks again: still the one device.
    expect(await first.scan(code.link)).toMatchObject({ status: "waiting" });
    expect(await second.scan(code.link)).toEqual({ status: "twice" });
    expect(pairing.shown.state(code.id)).toEqual({ state: "twice" });
    expect(pairing.shown.answer(code.id, requestId, true)).toEqual({ state: "twice" });
    expect(await first.claim()).toEqual({ status: "twice" });
    expect(await first.scan(code.link)).toEqual({ status: "twice" });
    expect(pairing.store.list()).toHaveLength(0);
  });

  test("allowed or turned down, a code is used up", async () => {
    const { app, pairing, show } = await serve();
    for (const allow of [true, false]) {
      const code = await show();
      const phone = new NewDevice(app);
      await phone.scan(code.link);
      const answered = pairing.shown.answer(code.id, asking(pairing, code.id).requestId, allow);
      expect(answered.state).toBe(allow ? "allowed" : "denied");
      expect(await new NewDevice(app).scan(code.link)).toEqual({ status: "expired" });
      expect(await phone.claim()).toMatchObject({ status: allow ? "paired" : "denied" });
    }
  });

  test("only the screen that shows it answers: another one knows no such code", async () => {
    const { app, pairing, show } = await serve();
    const [code, other] = [await show(), await show()];
    const phone = new NewDevice(app);
    await phone.scan(code.link);
    const { requestId } = asking(pairing, code.id);
    expect(pairing.shown.answer(other.id, requestId, true)).toEqual({ state: "shown" });
    expect(pairing.shown.answer("guessed", requestId, true)).toEqual({ state: "over" });
    expect(pairing.desk.allow(requestId)).toBe(false);
    expect(await phone.claim()).toEqual({ status: "waiting" });
  });

  test("it ends when its window closes, when nobody asks after it, after its two minutes, and with a removed device", async () => {
    const { app, pairing, show, advance } = await serve();
    const closed = await show();
    pairing.shown.hide(closed.id);
    expect(await new NewDevice(app).scan(closed.link)).toEqual({ status: "expired" });

    const quiet = await show();
    const early = new NewDevice(app);
    await early.scan(quiet.link);
    advance(SHOWN_CODE_QUIET_MS + 1);
    expect(await early.claim()).toEqual({ status: "expired" });
    expect(await new NewDevice(app).scan(quiet.link)).toEqual({ status: "expired" });

    const old = await show();
    for (let waited = 0; waited < SHOWN_CODE_MS; waited += 10_000) {
      expect(pairing.shown.state(old.id)).toEqual({ state: "shown" });
      advance(10_000);
    }
    expect(await new NewDevice(app).scan(old.link)).toEqual({ status: "expired" });
    expect(pairing.shown.state(old.id)).toEqual({ state: "over" });

    // A lost phone that showed a code, and allowed a friend with it, is removed.
    const lost = (await pairing.store.add("Lost phone", "iphone-app", {})).device;
    const left = await show();
    const friend = new NewDevice(app);
    await friend.scan(left.link);
    pairing.shown.answer(left.id, asking(pairing, left.id).requestId, true);
    const next = await show();
    await pairing.store.remove(lost.id);
    expect(await friend.claim()).toEqual({ status: "expired" });
    expect(await new NewDevice(app).scan(next.link)).toEqual({ status: "expired" });
    expect(pairing.store.list()).toHaveLength(0);
  });

  test("a scan without the secret, and a page from elsewhere, get nothing", async () => {
    const { app, pairing, show } = await serve();
    const code = await show();
    const secret = readScanLink(code.link)?.secret ?? "";
    const phone = new NewDevice(app);
    const asked = (proof: string) =>
      scanProofs(sha256, secret)
        .id()
        .then((scan) =>
          post(app, PAIRING_PATHS.scan, {
            scan,
            proof,
            by: phone.by,
            name: "x",
            kind: "browser",
          }),
        );
    expect(await (await asked(phone.by)).json()).toEqual({ status: "expired" });
    const elsewhere = await fetch(`${app.url}${PAIRING_PATHS.scan}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: "{}",
    });
    expect(elsewhere.status).toBe(403);
    expect(pairing.shown.state(code.id)).toEqual({ state: "shown" });
  });

  test("nothing of a code gets into the log", async () => {
    const { app, pairing, show, log } = await serve();
    const code = await show();
    const phone = new NewDevice(app, "Phone of a person");
    await phone.scan(code.link);
    const asks = asking(pairing, code.id);
    pairing.shown.answer(code.id, asks.requestId, true);
    const paired = await phone.claim();
    await Bun.sleep(50);
    const text = await log();
    expect(text).toContain("device.code_scanned");
    for (const word of [
      readScanLink(code.link)?.secret,
      code.id,
      phone.bytes,
      phone.by,
      phone.requestId,
      asks.number,
      paired.status === "paired" ? paired.key : "no key",
      DEVICE_COOKIE,
    ])
      expect(text).not.toContain(word ?? "nothing");
  });
});

describe("what both sides work out of a code", () => {
  test("the proofs are HMAC-SHA-256 under the hash of the secret, and another host has another number", async () => {
    const secret = toBase64Url(randomBytes(16));
    const proofs = scanProofs(sha256, secret);
    const hmac = (...parts: string[]) =>
      createHmac("sha256", createHash("sha256").update(secret).digest()).update(
        ["omp-app scan", ...parts].join("\n"),
      );
    expect(await proofs.id()).toBe(hmac("id").digest("base64url"));
    expect(await proofs.scanned("by")).toBe(hmac("scanned", "by").digest("base64url"));
    expect(await proofs.server("by")).toBe(hmac("server", "by").digest("base64url"));
    const numbers = await Promise.all(
      ["a.example", "b.example", "c.example"].map((host) => proofs.number("by", host)),
    );
    expect(new Set(numbers).size).toBe(3);
    for (const number of numbers) expect(number).toMatch(/^\d{6}$/);
    for (const count of [1, 2, 3, 16, 32]) {
      const bytes = randomBytes(count);
      expect(toBase64Url(bytes)).toBe(bytes.toString("base64url"));
    }
  });

  test("only an encrypted address with nothing beside the secret is a link; this computer itself may do without", () => {
    const secret = "A".repeat(22);
    expect(readScanLink(` https://Devbox.Example.net:8443/#scan=${secret}\n`)).toEqual({
      origin: "https://devbox.example.net:8443",
      host: "devbox.example.net:8443",
      secret,
    });
    expect(readScanLink(`http://127.0.0.1:41000/#scan=${secret}`)?.host).toBe("127.0.0.1:41000");
    for (const refused of [
      `http://devbox.example.net/#scan=${secret}`,
      `http://127.0.0.1.example.net/#scan=${secret}`,
      `https://devbox.example.net@evil.example/#scan=${secret}`,
      `https://devbox.example.net/path#scan=${secret}`,
      `https://devbox.example.net/?x=1#scan=${secret}`,
      `https://devbox.example.net/#scan=${secret}&more=1`,
      `https://devbox.example.net/#scan=${"A".repeat(21)}`,
      `https://dévbox.example.net/#scan=${secret}`,
      `ompapp-native://devbox.example.net/#scan=${secret}`,
      "K7F3-QX9M",
      "",
    ])
      expect(readScanLink(refused)).toBeNull();
  });
});
