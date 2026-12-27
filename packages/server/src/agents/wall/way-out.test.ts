import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { lead } from "./relay";
import { addressesFor, type HostAsked, isPrivateAddress, openWayOut, readHead } from "./way-out";

const ends: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

describe("what a list of hosts allows", () => {
  const to = (host: string, port = 443): HostAsked => ({ host, port });
  /** Names as the system would resolve them. */
  const resolve = async (host: string) =>
    ({ "a.example.org": ["203.0.113.7"], "inside.example.org": ["192.168.1.4"] })[host] ?? [
      "203.0.113.9",
      "127.0.0.1",
    ];
  const reached = (asked: HostAsked, list: string[]) => addressesFor(asked, list, resolve);

  test("a name means itself on the web's ports, a pattern what ends in it, a port only itself", async () => {
    expect(await reached(to("a.example.org"), ["a.example.org"])).toEqual(["203.0.113.7"]);
    expect(await reached(to("a.example.org", 80), ["A.Example.org "])).toEqual(["203.0.113.7"]);
    expect(await reached(to("a.example.org", 22), ["a.example.org"])).toBeNull();
    expect(await reached(to("a.example.org", 22), ["a.example.org:22"])).toEqual(["203.0.113.7"]);
    expect(await reached(to("a.example.org"), ["a.example.org:22"])).toBeNull();
    expect(await reached(to("a.example.org"), ["*.example.org"])).toEqual(["203.0.113.7"]);
    expect(await reached(to("example.org"), ["*.example.org"])).toBeNull();
    expect(await reached(to("notexample.org"), ["*.example.org", "example.org"])).toBeNull();
    expect(await reached(to("a.example.org"), [])).toBeNull();
  });

  test("a pattern never means a computer of the person's own, however its name resolves; its own name does", async () => {
    expect(await reached(to("inside.example.org"), ["*.example.org"])).toBeNull();
    expect(await reached(to("inside.example.org"), ["*"])).toBeNull();
    expect(await reached(to("inside.example.org"), ["inside.example.org"])).toEqual([
      "192.168.1.4",
    ]);
    // Two addresses, one of them this computer: only the other is tried.
    expect(await reached(to("both.example.org"), ["*"])).toEqual(["203.0.113.9"]);
    expect(await reached(to("127.0.0.1", 8888), ["*:8888"])).toBeNull();
    expect(await reached(to("127.0.0.1", 8888), ["127.0.0.1:8888"])).toEqual(["127.0.0.1"]);
  });

  test("the addresses that are no one's on the internet", () => {
    for (const address of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.9",
      "127.0.0.53",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.1",
      "192.168.0.1",
      "198.18.0.1",
      "224.0.0.1",
      "::1",
      "::ffff:127.0.0.1",
      "fd7a:115c:a1e0::1",
      "fe80::1",
      "2002:7f00:1::",
    ])
      expect([address, isPrivateAddress(address)]).toEqual([address, true]);
    for (const address of [
      "203.0.113.7",
      "100.63.0.1",
      "100.128.0.1",
      "172.32.0.1",
      "2606:4700::1",
    ])
      expect([address, isPrivateAddress(address)]).toEqual([address, false]);
  });
});

describe("what a request to the proxy asks for", () => {
  test("a tunnel, by name or address", () => {
    expect(readHead("CONNECT Example.org:443 HTTP/1.1\r\nHost: example.org\r\n\r\n")).toEqual({
      asked: { host: "example.org", port: 443 },
      onward: null,
      body: Number.POSITIVE_INFINITY,
    });
    expect(readHead("CONNECT [2606:4700::1]:443 HTTP/1.1\r\n\r\n")?.asked.host).toBe(
      "2606:4700::1",
    );
  });

  test("a plain page goes on without what was meant for the proxy, one request a connection", () => {
    const head =
      "GET http://example.org:8080/a?b=1 HTTP/1.1\r\nHost: example.org:8080\r\nProxy-Authorization: x\r\nConnection: keep-alive\r\nAccept: */*\r\n\r\n";
    expect(readHead(head)).toEqual({
      asked: { host: "example.org", port: 8080 },
      onward:
        "GET /a?b=1 HTTP/1.1\r\nHost: example.org:8080\r\nAccept: */*\r\nConnection: close\r\n\r\n",
      body: 0,
    });
  });

  test("how much after its first lines is its own", () => {
    const sent = (line: string) =>
      readHead(`POST http://example.org/ HTTP/1.1\r\nHost: example.org\r\n${line}\r\n\r\n`)?.body;
    expect(sent("content-length: 5")).toBe(5);
    expect(sent("Transfer-Encoding: chunked")).toBe(Number.POSITIVE_INFINITY);
    expect(sent("X-Content-Length: 7")).toBe(0);
  });

  test("nothing else", () => {
    for (const head of [
      "GET / HTTP/1.1\r\n\r\n",
      "GET file:///etc/passwd HTTP/1.1\r\n\r\n",
      "CONNECT example.org HTTP/1.1\r\n\r\n",
      "hello\r\n\r\n",
    ])
      expect([head, readHead(head)]).toEqual([head, null]);
  });
});

/** The way out runs in the chat host, on the Bun that is compiled with; the server's older one aborts on these uploads. */
const HOSTS_BUN = Bun.semver.order(Bun.version, "1.5.0") >= 0;

describe.skipIf(!HOSTS_BUN)("the way out", () => {
  /** A web page of the person's own computer, and a proxy that may reach what `hosts` names of it. */
  async function rig(hosts: (port: number) => string[]) {
    const folder = await mkdtemp(join(tmpdir(), "way-"));
    ends.push(() => removeTree(folder));
    const asked: string[] = [];
    const page = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        asked.push(new URL(request.url).pathname);
        return request.method === "POST"
          ? new Response(new Uint8Array(await request.arrayBuffer()).reverse())
          : new Response("here");
      },
    });
    ends.push(() => page.stop(true));
    const refused: string[] = [];
    const path = join(folder, "net.sock");
    const way = openWayOut({
      path,
      hosts: hosts(page.port as number),
      onRefused: ({ host, port }) => refused.push(`${host}:${port}`),
    });
    ends.push(() => way.close());
    // As behind the wall: programs know a port, which leads to the socket. (One the system just had free: a port picked
    // by chance was another program's on GitHub, Dec 27.)
    const free = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => undefined } });
    const port = free.port;
    free.stop(true);
    lead({ hostname: "127.0.0.1", port }, { unix: path });
    const get = (url: string, init: RequestInit = {}) =>
      fetch(url, { ...init, proxy: `http://127.0.0.1:${port}` });
    return { asked, refused, get, port, page: `http://127.0.0.1:${page.port}` };
  }

  test("reaches what is named and refuses what is not, with words for the agent and a note for the person", async () => {
    const named = await rig((port) => [`127.0.0.1:${port}`]);
    const answer = await named.get(`${named.page}/hello`);
    expect([answer.status, await answer.text()]).toEqual([200, "here"]);
    const other = await named.get("http://127.0.0.1:1/x");
    expect(other.status).toBe(403);
    expect(await other.text()).toContain("has not allowed this agent to reach 127.0.0.1 (port 1)");
    expect(named.refused).toEqual(["127.0.0.1:1"]);
    expect(named.asked).toEqual(["/hello"]);
  });

  test("a large file goes through whole, both ways", async () => {
    const { get, page } = await rig((port) => [`127.0.0.1:${port}`]);
    const sent = crypto.getRandomValues(new Uint8Array(65_536)).toBase64().repeat(200);
    const answer = await get(`${page}/large`, { method: "POST", body: sent });
    const got = new Uint8Array(await answer.arrayBuffer());
    expect(got.length).toBe(sent.length);
    expect(Bun.hash(got.reverse())).toBe(Bun.hash(sent));
  });

  test.each([
    ["a page asked for", "GET", "", "here"],
    ["words sent", "POST", "hello", "olleh"],
  ])(
    "after %s, a second request on the connection does not reach the first one's host",
    async (_what, method, body, answer) => {
      const { asked, port, page } = await rig((own) => [`127.0.0.1:${own}`]);
      const host = page.slice("http://".length);
      let said = "";
      await new Promise<void>((resolve, reject) => {
        Bun.connect({
          hostname: "127.0.0.1",
          port,
          socket: {
            open: (socket) =>
              void socket.write(
                `${method} ${page}/one HTTP/1.1\r\nHost: ${host}\r\nContent-Length: ${body.length}\r\n\r\n${body}GET http://elsewhere.example/two HTTP/1.1\r\nHost: elsewhere.example\r\n\r\n`,
              ),
            data: (_socket, chunk) => {
              said += chunk.toString();
            },
            close: () => resolve(),
          },
        }).catch(reject);
      });
      expect(said).toContain(answer);
      expect(asked).toEqual(["/one"]);
    },
  );
});
