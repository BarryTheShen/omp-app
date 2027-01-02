import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { popups } from "./popup";
import { busSocket } from "./session-bus";

/** What a session bus says, as GLib writes it (`Gio.DBusMessage.to_blob`): answers to calls 1 to 4, and signals. */
const SAYS = {
  Hello:
    "bAIAAQkAAAABAAAAIAAAAAcBcwAEAAAAOjEuOQAAAAAIAWcAAXMAAAUBdQABAAAABAAAADoxLjUA" +
    "bAQAAQkAAAACAAAAfQAAAAcBcwAEAAAAOjEuOQAAAAABAW8AHgAAAC9vcmcvZnJlZWRlc2t0b3AvTm90aWZpY2F0aW9ucwAAAgFzAB0AAABvcmcuZnJlZWRlc2t0b3AuTm90aWZpY2F0aW9ucwAAAAgBZwABcwAAAwFzAAwAAABOYW1lQWNxdWlyZWQAAAAABAAAADoxLjUA",
  AddMatch: "bAIAAQAAAAADAAAAGAAAAAcBcwAEAAAAOjEuOQAAAAAFAXUAAgAAAA==",
  /** Its number is 41. */
  Notify: "bAIAAQQAAAAEAAAAIAAAAAcBcwAEAAAAOjEuOQAAAAAIAWcAAXUAAAUBdQADAAAAKQAAAA==",
  CloseNotification: "bAIAAQAAAAAIAAAAGAAAAAcBcwAEAAAAOjEuOQAAAAAFAXUABAAAAA==",
};
const REFUSED =
  "bAMAAQcAAAAJAAAAOAAAAAcBcwAEAAAAOjEuOQAAAAAEAXMACAAAAG9yZy54Lk5vAAAAAAAAAAAIAWcAAXMAAAUBdQADAAAAAgAAAG5vAA==";
const CLICKED_41 =
  "bAQAARAAAAAFAAAAfgAAAAcBcwAEAAAAOjEuOQAAAAABAW8AHgAAAC9vcmcvZnJlZWRlc2t0b3AvTm90aWZpY2F0aW9ucwAAAgFzAB0AAABvcmcuZnJlZWRlc2t0b3AuTm90aWZpY2F0aW9ucwAAAAgBZwACdXMAAwFzAA0AAABBY3Rpb25JbnZva2VkAAAAKQAAAAcAAABkZWZhdWx0AA==";
const CLICKED_40 = CLICKED_41.replace("AAAAKQAAAAcA", "AAAAKAAAAAcA");
const CLOSED_41 =
  "bAQAAQgAAAAHAAAAgwAAAAcBcwAEAAAAOjEuOQAAAAABAW8AHgAAAC9vcmcvZnJlZWRlc2t0b3AvTm90aWZpY2F0aW9ucwAAAgFzAB0AAABvcmcuZnJlZWRlc2t0b3AuTm90aWZpY2F0aW9ucwAAAAgBZwACdXUAAwFzABIAAABOb3RpZmljYXRpb25DbG9zZWQAAAAAAAApAAAAAgAAAA==";
const bytesOf = (...texts: readonly string[]) =>
  Buffer.concat(texts.map((text) => Buffer.from(text, "base64")));

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** A bus with a desktop behind it; `says`: what it answers to each call. */
async function bus(says: Partial<Record<keyof typeof SAYS, Buffer>> = {}, lets = true) {
  const dir = await mkdtemp(join(tmpdir(), "omp-bus-"));
  stops.push(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "bus");
  const calls: Buffer[] = [];
  const open = new Set<Bun.Socket>();
  const listener = Bun.listen({
    unix: path,
    socket: {
      open: (socket) => void open.add(socket),
      close: (socket) => void open.delete(socket),
      data(socket, bytes) {
        if (bytes.toString("latin1").startsWith("\0AUTH EXTERNAL "))
          return void socket.write(lets ? "OK 1234\r\n" : "REJECTED EXTERNAL\r\n");
        const text = bytes.toString("latin1");
        for (const member of Object.keys(SAYS) as (keyof typeof SAYS)[])
          if (text.includes(`${member}\0`)) {
            calls.push(bytes.subarray(text.startsWith("BEGIN\r\n") ? 7 : 0));
            socket.write(says[member] ?? bytesOf(...SAYS[member].split(/(?<==)(?=b)/)));
          }
      },
    },
  });
  stops.push(() => listener.stop(true));
  const say = async (...texts: readonly string[]) => {
    for (const socket of open) socket.write(bytesOf(...texts));
    await Bun.sleep(30);
  };
  return { path, calls, open, say };
}

describe("a notification of the agent's own", () => {
  test("is shown with its words as text, hears its own click, and is taken away", async () => {
    const { path, calls, open, say } = await bus();
    let clicks = 0;
    const popup = popups(path)("“A & B” asks\n", "the folder ~/a & <b>b</b>", () => {
      clicks += 1;
    });
    await Bun.sleep(50);
    expect(calls).toHaveLength(3);
    // Read by GLib when this was written: `Notify` of `org.freedesktop.Notifications` with ("omp app", 0, "", "“A & B”
    // asks", "the folder ~/a &amp; &lt;b&gt;b&lt;/b&gt;", ["default", "Open Agent access"], {urgency: 2, resident: true,
    // sound-name: "dialog-question", desktop-entry: "omp-app-desktop"}, -1).
    expect(calls[2]?.toString("base64")).toBe(
      "bAEAARABAAADAAAAmwAAAAEBbwAeAAAAL29yZy9mcmVlZGVza3RvcC9Ob3RpZmljYXRpb25zAAACAXMAHQAAAG9yZy5mcmVlZGVza3RvcC5Ob3RpZmljYXRpb25zAAAAAwFzAAYAAABOb3RpZnkAAAYBcwAdAAAAb3JnLmZyZWVkZXNrdG9wLk5vdGlmaWNhdGlvbnMAAAAIAWcADXN1c3NzYXNhe3N2fWkAAAAAAAAHAAAAb21wIGFwcAAAAAAAAAAAAAAAAAAQAAAA4oCcQSAmIELigJ0gYXNrcwAAAAApAAAAdGhlIGZvbGRlciB+L2EgJmFtcDsgJmx0O2ImZ3Q7YiZsdDsvYiZndDsAAAAiAAAABwAAAGRlZmF1bHQAEQAAAE9wZW4gQWdlbnQgYWNjZXNzAAAAfAAAAAAAAAAHAAAAdXJnZW5jeQABeQACCAAAAHJlc2lkZW50AAFiAAEAAAAAAAAACgAAAHNvdW5kLW5hbWUAAXMAAAAPAAAAZGlhbG9nLXF1ZXN0aW9uAA0AAABkZXNrdG9wLWVudHJ5AAFzAAAAAA8AAABvbXAtYXBwLWRlc2t0b3AA/////w==",
    );
    await say(CLICKED_40);
    expect(clicks).toBe(0);
    await say(CLICKED_41, CLICKED_41);
    expect(clicks).toBe(2);
    popup.close();
    popup.close();
    await Bun.sleep(50);
    expect(calls).toHaveLength(4);
    // The connection goes with the last of them.
    expect(open.size).toBe(0);
  });

  test("closed by the person, it is not taken away again; the next one has a connection of its own", async () => {
    const { path, calls, open, say } = await bus();
    const show = popups(path);
    const first = show("One", "", () => undefined);
    await Bun.sleep(50);
    await say(CLOSED_41);
    first.close();
    await Bun.sleep(30);
    expect([calls.length, open.size]).toEqual([3, 0]);
    show("Two", "", () => undefined);
    await Bun.sleep(50);
    expect([calls.length, open.size]).toEqual([6, 1]);
  });

  test("one closed before the desktop gave it a number goes as soon as it has one", async () => {
    const { path, calls } = await bus();
    popups(path)("One", "", () => undefined).close();
    await Bun.sleep(80);
    expect(calls).toHaveLength(4);
  });

  test("a desktop that refuses, a bus that lets nobody in and none at all show nothing, and break nothing", async () => {
    const refuses = await bus({ Notify: bytesOf(REFUSED) });
    const closed = await bus({}, false);
    for (const path of [refuses.path, closed.path, join(tmpdir(), "no-such-bus"), null])
      popups(path)("One", "", () => undefined).close();
    await Bun.sleep(80);
    expect([refuses.calls.length, refuses.open.size]).toEqual([3, 0]);
    expect([closed.calls.length, closed.open.size]).toEqual([0, 0]);
  });

  test("the bus is where its address says, or in the person's runtime folder", () => {
    const at = (address?: string) =>
      busSocket({ DBUS_SESSION_BUS_ADDRESS: address, XDG_RUNTIME_DIR: "/run/user/7" });
    expect(at("unix:path=/run/user/7/a%20b,guid=12")).toBe("/run/user/7/a b");
    expect(at("tcp:host=x;unix:guid=12,path=/tmp/bus")).toBe("/tmp/bus");
    expect(at()).toBe("/run/user/7/bus");
    expect(busSocket({})).toBeNull();
  });
});
