import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { accountAt } from "../ports/A0/shares/listening";
import { RemoteRelay } from "./remote-relay";

test("the browser of another computer answers this account's programs by this computer's own name, and nobody else", async () => {
  const asked: string[] = [];
  const [app, news] = [{ url: "https://app.example/#a" }, { url: "https://news.example/" }];
  const carrier = {
    send: (data: string | Uint8Array) => {
      const { id, path } = JSON.parse(data as string) as { id: string; path: string };
      asked.push(path);
      const answer = { status: 200, contentType: "text/plain", body: JSON.stringify([app, news]) };
      relay.receive(JSON.stringify({ t: "http", id, ...answer }));
    },
    close: () => undefined,
  };
  const relay = new RemoteRelay(carrier, (url) => url.startsWith("https://app.example/"));
  try {
    const list = (headers: Record<string, string> = {}) =>
      fetch(`${relay.address()}/json/list`, { headers });
    // Without the app's own page.
    expect(await (await list()).json()).toEqual([news]);
    // A web page names itself, and one whose own name was pointed here is known by that name.
    expect((await list({ origin: "https://example.com" })).status).toBe(403);
    expect((await list({ host: `example.com:${relay.port}` })).status).toBe(403);
    expect(asked).toEqual(["/json/list"]);
  } finally {
    relay.close();
  }
});

test("whose program is at the other end of a connection is read from the system's own list", async () => {
  const root = await mkdtemp(join(tmpdir(), "omp-app-proc-"));
  try {
    await mkdir(join(root, "net"));
    const line = (local: string, remote: string, state: string, uid: number) =>
      `   0: ${local} ${remote} ${state} 00000000:00000000 00:00000000 00000000 ${uid} 0 1 1 0 20 4 30 10 -1`;
    const head =
      "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid";
    // Port 8080 is 1F90; 40000 and 40001 are 9C40 and 9C41.
    await writeFile(
      join(root, "net/tcp"),
      [
        head,
        line("0100007F:1F90", "00000000:0000", "0A", 1000),
        line("0100007F:1F90", "0100007F:9C40", "01", 1000),
        line("0100007F:9C40", "0100007F:1F90", "01", 1001),
        "",
      ].join("\n"),
    );
    const mapped = "0000000000000000FFFF00000100007F";
    await writeFile(
      join(root, "net/tcp6"),
      [head, line(`${mapped}:9C41`, `${mapped}:1F90`, "01", 1002), ""].join("\n"),
    );
    const proc = { root, ticksPerSecond: 100 };
    expect(await accountAt(40_000, 8_080, proc)).toBe(1001);
    expect(await accountAt(40_001, 8_080, proc)).toBe(1002);
    expect(await accountAt(40_002, 8_080, proc)).toBeNull();
  } finally {
    await removeTree(root);
  }
});
