/**
 * The desktop's notifications, over a connection to the person's session bus of this agent's own. `notify-send` cannot do
 * it: Ubuntu 26.10 confines it so that it may neither offer a click nor hear of one, and GNOME takes a notification away
 * with the program that sent it. Little of D-Bus is here, only what these calls need (D-Bus specification, "Type system",
 * "Message Protocol" and "Authentication Protocol"; Desktop Notifications Specification, "D-BUS Protocol").
 */

import { connect, type Socket } from "node:net";
import { brand } from "@omp-app/contracts/brand";

const SERVICE = "org.freedesktop.Notifications";
const PATH = "/org/freedesktop/Notifications";
const BUS = "org.freedesktop.DBus";

/** The socket of the session bus, from its address (`unix:path=…`, parts escaped as in an address of the web). */
export function busSocket(env: Readonly<Record<string, string | undefined>>): string | null {
  for (const address of (env.DBUS_SESSION_BUS_ADDRESS ?? "").split(";")) {
    const path = /^unix:(?:.*,)?path=([^,]+)/.exec(address)?.[1];
    if (path !== undefined) return decodeURIComponent(path);
  }
  return env.XDG_RUNTIME_DIR === undefined ? null : `${env.XDG_RUNTIME_DIR}/bus`;
}

/** Values of a message, each at a multiple of its own size. */
class Values {
  readonly bytes: number[] = [];

  align(size: number): this {
    while (this.bytes.length % size !== 0) this.bytes.push(0);
    return this;
  }

  byte(value: number): this {
    this.bytes.push(value);
    return this;
  }

  /** 32 bits, as the types `u` and `i` have them. */
  number(value: number): this {
    this.align(4);
    for (let shift = 0; shift < 32; shift += 8) this.bytes.push((value >> shift) & 0xff);
    return this;
  }

  text(value: string): this {
    const text = Buffer.from(value);
    this.number(text.length);
    this.bytes.push(...text, 0);
    return this;
  }

  /** What the next value is: a type is one letter here. */
  type(value: string): this {
    this.bytes.push(value.length, ...Buffer.from(value), 0);
    return this;
  }

  /** An array, whose length counts from its first part on. */
  list(size: number, write: (values: Values) => void): this {
    this.number(0);
    const length = this.bytes.length - 4;
    this.align(size);
    const start = this.bytes.length;
    write(this);
    this.bytes.splice(length, 4, ...new Values().number(this.bytes.length - start).bytes);
    return this;
  }
}

/** A message that calls `member`, whose arguments are of the types in `types`. */
function callOf(
  serial: number,
  on: { readonly service: string; readonly path: string },
  member: string,
  types: string,
  args: Values,
): Buffer {
  const head = new Values().byte(0x6c).byte(1).byte(0).byte(1);
  head.number(args.bytes.length).number(serial);
  head.list(8, (fields) => {
    fields.align(8).byte(1).type("o").text(on.path);
    fields.align(8).byte(2).type("s").text(on.service);
    fields.align(8).byte(3).type("s").text(member);
    fields.align(8).byte(6).type("s").text(on.service);
    if (types !== "") fields.align(8).byte(8).type("g").type(types);
  });
  return Buffer.from([...head.align(8).bytes, ...args.bytes]);
}

interface Heard {
  readonly kind: number;
  readonly member: string | null;
  /** The call it answers. */
  readonly answers: number | null;
  /** Its first value, a number in every message that matters here, and the text after it. */
  readonly number: number | null;
  readonly text: string | null;
}

const RETURNED = 2;
const FAILED = 3;
const SIGNAL = 4;

/** The first whole message of what came, and its size; null while it is not whole. */
function messageIn(bytes: Buffer): { readonly message: Heard; readonly size: number } | null {
  if (bytes.length < 16) return null;
  const little = bytes[0] === 0x6c;
  const numberAt = (at: number) => (little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
  const textAt = (at: number) => bytes.toString("utf8", at + 4, at + 4 + numberAt(at));
  const fieldsEnd = 16 + numberAt(12);
  const start = Math.ceil(fieldsEnd / 8) * 8;
  const size = start + numberAt(4);
  if (bytes.length < size) return null;
  let member: string | null = null;
  let answers: number | null = null;
  for (let at = 16; at < fieldsEnd; ) {
    at = Math.ceil(at / 8) * 8;
    const [field, types] = [bytes[at], bytes[at + 1] ?? 0];
    const type = String.fromCharCode(bytes[at + 2] ?? 0);
    at += types + 3;
    if (type === "g") {
      at += (bytes[at] ?? 0) + 2;
      continue;
    }
    at = Math.ceil(at / 4) * 4;
    if (field === 3) member = textAt(at);
    if (field === 5) answers = numberAt(at);
    at += type === "u" ? 4 : numberAt(at) + 5;
  }
  const number = size - start >= 4 ? numberAt(start) : null;
  const text = size - start >= 8 && bytes[1] === SIGNAL ? textAt(start + 4) : null;
  return { message: { kind: bytes[1] ?? 0, member, answers, number, text }, size };
}

/** One connection to the session bus, for its notifications. */
export class Notifications {
  readonly #socket: Socket;
  readonly #heard: (signal: string, id: number, action: string | null) => void;
  /** The calls that wait for their answer, by their number. */
  readonly #waiting = new Map<
    number,
    { readonly resolve: (first: number) => void; readonly reject: (why: Error) => void }
  >();
  readonly #signedIn = Promise.withResolvers<void>();
  #serial = 0;
  #open = false;
  #rest = Buffer.alloc(0);

  /** `heard`: what the desktop tells of a notification; `gone`: the connection ended, and with it each of them. */
  private constructor(
    socket: string,
    heard: (signal: string, id: number, action: string | null) => void,
    gone: () => void,
  ) {
    this.#heard = heard;
    this.#socket = connect(socket);
    this.#socket.on("data", (bytes: Buffer) => this.#take(bytes));
    this.#socket.on("error", () => this.#socket.destroy());
    this.#socket.on("close", () => {
      const ended = new Error("the session bus is gone");
      this.#signedIn.reject(ended);
      for (const { reject } of this.#waiting.values()) reject(ended);
      this.#waiting.clear();
      gone();
    });
    const user = Buffer.from(String(process.getuid?.() ?? 0)).toString("hex");
    this.#socket.write(`\0AUTH EXTERNAL ${user}\r\n`);
  }

  static async open(
    socket: string,
    heard: (signal: string, id: number, action: string | null) => void,
    gone: () => void,
  ): Promise<Notifications> {
    const bus = new Notifications(socket, heard, gone);
    await bus.#signedIn.promise;
    const on = { service: BUS, path: "/org/freedesktop/DBus" };
    await bus.#call(on, "Hello", "", new Values());
    const rule = new Values().text(`type='signal',interface='${SERVICE}'`);
    await bus.#call(on, "AddMatch", "s", rule);
    return bus;
  }

  /** Shows one that stays until it is taken away; the action of a click on it is `default`. Answers its number. */
  show(summary: string, body: string, click: string): Promise<number> {
    const hint = (values: Values, name: string, type: string) =>
      values.align(8).text(name).type(type);
    const args = new Values().text(brand.name).number(0).text("").text(summary).text(body);
    args.list(4, (actions) => actions.text("default").text(click));
    args.list(8, (hints) => {
      hint(hints, "urgency", "y").byte(2);
      hint(hints, "resident", "b").number(1);
      hint(hints, "sound-name", "s").text("dialog-question");
      hint(hints, "desktop-entry", "s").text("omp-app-desktop");
    });
    const on = { service: SERVICE, path: PATH };
    return this.#call(on, "Notify", "susssasa{sv}i", args.number(-1));
  }

  takeAway(id: number): Promise<number> {
    const on = { service: SERVICE, path: PATH };
    return this.#call(on, "CloseNotification", "u", new Values().number(id));
  }

  close(): void {
    this.#socket.end();
  }

  #call(
    on: { readonly service: string; readonly path: string },
    member: string,
    types: string,
    args: Values,
  ): Promise<number> {
    if (this.#socket.destroyed) return Promise.reject(new Error("the session bus is gone"));
    this.#serial += 1;
    const answer = Promise.withResolvers<number>();
    this.#waiting.set(this.#serial, answer);
    this.#socket.write(callOf(this.#serial, on, member, types, args));
    return answer.promise;
  }

  #take(bytes: Buffer): void {
    this.#rest = Buffer.concat([this.#rest, bytes]);
    if (!this.#open) {
      const line = this.#rest.indexOf("\r\n");
      if (line === -1) return;
      if (!this.#rest.toString("latin1", 0, line).startsWith("OK ")) {
        this.#socket.destroy();
        return;
      }
      this.#rest = this.#rest.subarray(line + 2);
      this.#open = true;
      this.#socket.write("BEGIN\r\n");
      this.#signedIn.resolve();
    }
    for (let next = messageIn(this.#rest); next !== null; next = messageIn(this.#rest)) {
      this.#rest = this.#rest.subarray(next.size);
      const { kind, member, answers, number, text } = next.message;
      const waiting = answers === null ? undefined : this.#waiting.get(answers);
      if (answers !== null) this.#waiting.delete(answers);
      if (kind === RETURNED) waiting?.resolve(number ?? 0);
      if (kind === FAILED) waiting?.reject(new Error("the desktop refused it"));
      if (kind === SIGNAL && member !== null && number !== null) this.#heard(member, number, text);
    }
  }
}
