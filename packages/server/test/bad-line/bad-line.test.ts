import { afterEach, describe, expect, test } from "bun:test";
import { connect, createServer, type Server, type Socket } from "node:net";
import { BadLine, type Weather } from "./bad-line";

const open: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close();
});

/** A server that answers `size\n` with that many bytes, each the low byte of its place, and the line to it. */
async function lined(weather: Weather, seed?: number): Promise<{ line: BadLine; port: number }> {
  const server: Server = createServer((socket) => {
    socket.on("error", () => undefined);
    socket.on("data", (asked) => {
      const size = Number(asked.toString().trim());
      socket.write(Buffer.from(Array.from({ length: size }, (_, index) => index & 255)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const to = { host: "127.0.0.1", port: (server.address() as { port: number }).port };
  const spare = createServer();
  await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
  const { port } = spare.address() as { port: number };
  await new Promise<void>((resolve) => spare.close(() => resolve()));
  const line = await BadLine.start({
    listen: { host: "127.0.0.1", port },
    to,
    weather,
    ...(seed === undefined ? {} : { seed }),
  });
  open.push(() => void server.close());
  open.push(() => line.close());
  return { line, port };
}

async function joined(port: number): Promise<Socket> {
  const socket = connect({ host: "127.0.0.1", port });
  socket.on("error", () => undefined);
  open.push(() => void socket.destroy());
  await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
  return socket;
}

/** Asks for `size` bytes; what came and how long it took. */
function ask(socket: Socket, size: number): Promise<{ data: Buffer; ms: number }> {
  const started = Date.now();
  const parts: Buffer[] = [];
  return new Promise((resolve) => {
    const read = (part: Buffer) => {
      parts.push(part);
      const data = Buffer.concat(parts);
      if (data.length < size) return;
      socket.off("data", read);
      resolve({ data, ms: Date.now() - started });
    };
    socket.on("data", read);
    socket.write(`${size}\n`);
  });
}

const right = (data: Buffer): boolean => data.every((byte, index) => byte === (index & 255));

describe("a bad line", () => {
  test("an answer takes a round trip, and the first one the making of the connection too", async () => {
    const { port } = await lined({ delayMs: 50, bytesPerSecond: 1_000_000 });
    const socket = await joined(port);
    const first = await ask(socket, 10);
    const second = await ask(socket, 10);
    expect(first.ms).toBeGreaterThanOrEqual(290);
    expect(first.ms).toBeLessThan(450);
    expect(second.ms).toBeGreaterThanOrEqual(95);
    expect(second.ms).toBeLessThan(200);
  });

  test("connections share its speed", async () => {
    const { port, line } = await lined({ delayMs: 1, bytesPerSecond: 100_000 });
    const [one, two] = await Promise.all([joined(port), joined(port)]);
    const started = Date.now();
    const both = await Promise.all([ask(one, 30_000), ask(two, 30_000)]);
    const took = Date.now() - started;
    expect(took).toBeGreaterThan(550);
    expect(took).toBeLessThan(900);
    expect(both.every(({ data }) => right(data))).toBe(true);
    expect(line.bytes.down).toBe(60_000);
  });

  test("lost packets cost time and never a byte, the same in every run", async () => {
    const weather = { delayMs: 20, jitterMs: 10, bytesPerSecond: 200_000, loss: 0.2 };
    // Beside each other: a busy computer moves the packets of all late, and not only those of one.
    const sockets = [
      await joined((await lined({ ...weather, loss: 0 })).port),
      await joined((await lined(weather, 7)).port),
      await joined((await lined(weather, 7)).port),
    ] as const;
    const [clean, one, two] = await Promise.all([
      ask(sockets[0], 60_000),
      ask(sockets[1], 60_000),
      ask(sockets[2], 60_000),
    ]);
    expect(right(one.data)).toBe(true);
    expect(one.ms).toBeGreaterThan(clean.ms * 1.1);
    expect(Math.abs(one.ms - two.ms)).toBeLessThan(120);
  });

  test("a dead line says nothing and loses nothing: what was sent arrives once it is back", async () => {
    const { port, line } = await lined({ delayMs: 5, bytesPerSecond: 1_000_000 });
    const socket = await joined(port);
    await ask(socket, 10);
    line.die();
    let closed = false;
    socket.once("close", () => {
      closed = true;
    });
    const waiting = ask(socket, 5_000);
    const early = await Promise.race([waiting, Bun.sleep(400).then(() => "nothing" as const)]);
    expect(early).toBe("nothing");
    expect(closed).toBe(false);
    line.recover();
    const late = await waiting;
    expect(right(late.data)).toBe(true);
    expect(late.ms).toBeLessThan(1_200);
  });

  test("it drops out by itself, again and again", async () => {
    const outages = { everyMs: 150, forMs: 200 };
    const { port } = await lined({ delayMs: 2, bytesPerSecond: 1_000_000, outages });
    const socket = await joined(port);
    let [held, quick] = [0, 0];
    // Until both came twice: a slow computer fits few answers between two drops (Windows' runner had one in 1.2 s, and
    // once not two in 5 s).
    while (held < 2 || quick < 2) {
      const { ms } = await ask(socket, 10);
      if (ms > 100) held += 1;
      if (ms < 60) quick += 1;
    }
  }, 60_000);

  test("a cut breaks every connection, and the next one works", async () => {
    const { port, line } = await lined({ delayMs: 2, bytesPerSecond: 1_000_000 });
    const socket = await joined(port);
    await ask(socket, 10);
    const broken = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    line.cut();
    await broken;
    expect((await ask(await joined(port), 10)).data.length).toBe(10);
  });
});
