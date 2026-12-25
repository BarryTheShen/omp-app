import { expect, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { join, resolve } from "node:path";
import { chatSessionEventStream, definePort, ThreadId } from "@omp-app/contracts";
import { z } from "zod";
import { removeTree } from "./modules/A1/fs/remove-tree";
import { createPortRegistry } from "./registry/ports";
import { createAppServer } from "./server";

const ChatsPort = definePort({
  name: "A0.chatSession",
  methods: { ask: { args: z.object({}).strict(), result: z.string() } },
  events: { event: { payload: z.object({ text: z.string() }) } },
});

/** Passes a connection on, the server's side at `bytesPerSecond` only: a link that is slow and has room for little. */
async function slowLine(port: number, bytesPerSecond: number) {
  const sockets = new Set<Socket>();
  const line = createServer((page) => {
    const server = connect(port, "127.0.0.1");
    for (const socket of [page, server]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
    }
    page.pipe(server);
    server.on("data", (chunk) => {
      server.pause();
      page.write(chunk);
      setTimeout(() => server.resume(), (chunk.length / bytesPerSecond) * 1000);
    });
    server.on("close", () => page.destroy());
    page.on("close", () => server.destroy());
  });
  await new Promise<void>((ready) => line.listen(0, "127.0.0.1", ready));
  return {
    port: (line.address() as { port: number }).port,
    close: () => {
      for (const socket of sockets) socket.destroy();
      line.close();
    },
  };
}

test("over a real, slow link an answer passes the megabytes a busy chat has waiting, which all arrive in order", async () => {
  const scratch = resolve(import.meta.dir, "../../../.data");
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "paced-link-"));
  const app = createAppServer({
    port: 0,
    uiRoot: root,
    origins: ["http://allowed.test"],
    registry: createPortRegistry([{ port: ChatsPort, handlers: { ask: () => "here" } }]),
  });
  const line = await slowLine(app.port, 1_500_000);
  const stream = chatSessionEventStream(ThreadId.parse("chat-1"));
  const got: ({ type: string; id?: string; seq?: number } & Record<string, unknown>)[] = [];
  const until = async (met: () => boolean): Promise<void> => {
    for (let waited = 0; !met() && waited < 20_000; waited += 10) await Bun.sleep(10);
    expect(met()).toBe(true);
  };
  const events = () => got.filter((frame) => frame.type === "event" && frame.stream === stream);
  try {
    const socket = new WebSocket(`ws://127.0.0.1:${line.port}/ws?token=${app.token}`, {
      headers: { origin: "http://allowed.test", host: `127.0.0.1:${app.port}` },
    } as never);
    socket.onmessage = (message) => got.push(JSON.parse(String(message.data)));
    await new Promise((opened, failed) => {
      socket.onopen = opened;
      socket.onerror = () => failed(new Error("WebSocket upgrade failed"));
    });
    const send = (frame: object) => socket.send(JSON.stringify(frame));
    send({
      type: "hello",
      protocols: ["omp-app/1"],
      client: { name: "test-client", version: "1.0.0" },
    });
    send({ type: "subscribe", id: "follow", stream });
    await until(() => got.some((frame) => frame.id === "follow"));
    // 8 MB that compress to nothing smaller: over 5 s of this link.
    const noise = () => Buffer.from(crypto.getRandomValues(new Uint8Array(30_000))).toString("hex");
    for (let at = 0; at < 134; at += 1) app.publish(stream, { text: noise() });
    await until(() => events().length > 3);
    send({ type: "call", id: "opened", port: "A0.chatSession", method: "ask", args: {} });
    await until(() => got.some((frame) => frame.id === "opened"));
    expect(events().length).toBeLessThan(60);
    await until(() => events().length === 134);
    expect(events().map((frame) => frame.seq)).toEqual(
      Array.from({ length: 134 }, (_, at) => at + 1),
    );
    socket.close();
  } finally {
    line.close();
    await app.stop();
    await removeTree(root);
  }
}, 40_000);
