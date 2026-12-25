import { expect } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Desktop, Which } from "./desktop";
import { until } from "./server";
import { world } from "./world";

/** The services a chat starts that are shared by themselves, as the web's `v2-ports` spec checks them. */
const check = world({ size: [1280, 800], server: { env: { OMP_APP_SHARE_ADDRESS: "127.0.0.1" } } });

// What the system opens a link with: it writes the link down.
const bin = mkdtempSync(join(tmpdir(), "desk-links-"));
writeFileSync(join(bin, "xdg-open"), `#!/bin/sh\nprintf '%s\\n' "$1" >> ${bin}/opened\n`);
chmodSync(join(bin, "xdg-open"), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
const opened = (): string[] => {
  const file = join(bin, "opened");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
};

/** A port someone picked, under those the system hands out. */
const picked = (): number => 12_000 + Math.floor(Math.random() * 7_000);
const row = async (app: Desktop): Promise<string[]> => {
  const said = await app.all({
    text: /(?:is|are) listening on ports? \d+/,
    in: await app.transcript(),
  });
  return said.map(({ text }) => text ?? "");
};

check(
  "the services a chat starts are one row, with a link to each, and it goes as the last one stops",
  async ({ app }) => {
    const [first, second] = [picked(), picked()];
    await app.newChat();
    await app.say(`serve_probe ${first} for 60 s`);
    const inRow = async (name: string): Promise<Which> => ({
      name,
      kind: "PanelButton",
      in: await app.transcript(),
    });
    await app.one(await inRow("Open"), 60_000);
    expect(await row(app)).toEqual([
      expect.stringMatching(
        new RegExp(`is listening on port ${first}\\. It opens on your paired devices\\.$`),
      ),
    ]);
    await app.one({ id: "send-button", name: "Send" }, 20_000);
    await app.say(`serve_probe ${second} for 40 s`);
    await app.one(await inRow(`Open port ${second}`), 40_000);
    expect(await row(app)).toEqual([
      expect.stringMatching(
        new RegExp(`is listening on ports ${first} and ${second}\\. They open`),
      ),
    ]);
    await app.one(await inRow(`Open port ${first}`));
    await app.press(await inRow(`Open port ${second}`));
    const link = await until("its link opened", () => opened()[0]);
    // The link signs in to the service's address once, and leads there with the cookie.
    const signed = await fetch(link, { redirect: "manual" });
    const cookie = signed.headers.get("set-cookie")?.split(";")[0] ?? "";
    const page = new URL(signed.headers.get("location") ?? "", link);
    expect(await (await fetch(page, { headers: { cookie } })).text()).toBe("served-by-chat");
    // One stops, then the other.
    await app.one(await inRow("Open"), 60_000);
    expect(await row(app)).toHaveLength(1);
    await until("no row", async () => (await row(app)).length === 0, 60_000);
    expect(await app.all({ name: "Dismiss", in: await app.transcript() })).toEqual([]);
  },
  240_000,
);

check(
  "a closed row of services stays closed, and one that starts later has its own",
  async ({ app }) => {
    const [first, second] = [picked(), picked()];
    await app.newChat();
    await app.say(`serve_probe ${first} for 50 s`);
    const chat = await app.transcript();
    await app.one({ name: "Open", kind: "PanelButton", in: chat }, 60_000);
    await app.press({ name: "Dismiss", in: chat });
    await until("no row", async () => (await row(app)).length === 0, 5_000);
    await app.one({ id: "send-button", name: "Send" }, 20_000);
    await app.say(`serve_probe ${second} for 20 s`);
    await until("the later one's row", async () => (await row(app)).length > 0, 40_000);
    expect((await row(app))[0]).toContain(`is listening on port ${second}.`);
  },
  180_000,
);
