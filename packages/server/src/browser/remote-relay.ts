/**
 * A browser relay on another computer, reached through its carrier (omp 19.1 and later). There, omp's native host serves
 * the browser's relay on a port of its own while the browser runs; the extension links only to that host, never to a
 * port another program holds, so the carrier cannot bring the extension here as it did up to omp 19.0. It brings the
 * relay's other side instead: what the chats' door (`door.ts`) asks of the relay goes over the carrier's control link, an
 * HTTP request as a message answered there, a connection (`/cdp`) as a channel the carrier opens back to the app's
 * `/browser-relay?channel=<id>` and joins to the relay's own socket.
 */
import { randomBytes } from "node:crypto";
import type { Logger } from "../logging";
import type { CarriedLink, CarrierEnd } from "./edge-relay";
import type { Data, ListedTab, RelayEar, RelayLine, RelayLook, RelaySide } from "./relay-side";
import { textOf } from "./relay-side";

/** The app's messages to the carrier on the control link. */
export type ToCarrier =
  | {
      readonly t: "http";
      readonly id: string;
      readonly method: string;
      readonly path: string;
      readonly host: string;
    }
  | { readonly t: "open"; readonly id: string; readonly path: string; readonly host: string };

/** The carrier's answer to an `http` message. */
export interface HttpAnswer {
  readonly t: "http";
  readonly id: string;
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

/** How long the carrier has to answer a request, or to open a connection's channel. */
const ANSWER_MS = 10_000;
/** Who asks, as the relay there reads it: it answers only what names this computer's own address. */
const HOST = "127.0.0.1";

/** A connection of the door's, until and while the carrier's channel for it is open. */
interface Line {
  readonly ear: RelayEar;
  channel: CarrierEnd | null;
  readonly waiting: Data[];
}

function isHttpAnswer(value: unknown): value is HttpAnswer {
  if (typeof value !== "object" || value === null) return false;
  const answer = value as Record<string, unknown>;
  return (
    answer.t === "http" &&
    typeof answer.id === "string" &&
    typeof answer.status === "number" &&
    typeof answer.contentType === "string" &&
    typeof answer.body === "string"
  );
}

export class RemoteRelay implements RelaySide {
  readonly #control: CarrierEnd;
  readonly #logger: Logger | undefined;
  readonly #answers = new Map<string, (answer: HttpAnswer | null) => void>();
  readonly #lines = new Map<string, Line>();

  constructor(control: CarrierEnd, logger?: Logger) {
    this.#control = control;
    this.#logger = logger;
  }

  /** A message from the carrier on the control link. */
  receive(data: Data): void {
    let message: unknown;
    try {
      message = JSON.parse(textOf(data));
    } catch {
      return;
    }
    if (!isHttpAnswer(message)) return;
    const answer = this.#answers.get(message.id);
    this.#answers.delete(message.id);
    answer?.(message);
  }

  /** Joins the carrier's channel `id` to the connection that waits for it; why not, in plain words. */
  join(id: string, channel: CarrierEnd): CarriedLink | string {
    const line = this.#lines.get(id);
    if (line === undefined || line.channel !== null) return "No socket waits for this channel.";
    line.channel = channel;
    for (const data of line.waiting.splice(0)) channel.send(data);
    return {
      receive: (data) => {
        if (this.#lines.has(id)) line.ear.receive(data);
      },
      close: () => this.#end(id),
    };
  }

  /** The link is gone: its connections end, and what was asked gets no answer. */
  close(): void {
    for (const answer of this.#answers.values()) answer(null);
    this.#answers.clear();
    for (const id of [...this.#lines.keys()]) this.#end(id);
  }

  async look(): Promise<RelayLook> {
    const answer = await this.#ask("/json/version");
    if (answer === null) return { running: false, info: null };
    return {
      running: true,
      info: answer.status === 200 ? (parsed(answer) as RelayLook["info"]) : null,
    };
  }

  async tabs(): Promise<readonly ListedTab[]> {
    const answer = await this.#ask("/json/list");
    const tabs = answer?.status === 200 ? parsed(answer) : null;
    return Array.isArray(tabs) ? (tabs as readonly ListedTab[]) : [];
  }

  open(query: string, ear: RelayEar): RelayLine {
    const id = newId();
    const line: Line = { ear, channel: null, waiting: [] };
    this.#lines.set(id, line);
    this.#send({ t: "open", id, path: `/cdp${query}`, host: HOST });
    setTimeout(() => {
      if (this.#lines.get(id) !== line || line.channel !== null) return;
      this.#logger?.warn("remote_relay.channel_timeout", {});
      this.#end(id);
    }, ANSWER_MS);
    return {
      send: (data) => {
        if (line.channel !== null) line.channel.send(data);
        else line.waiting.push(data);
      },
      close: () => {
        if (this.#lines.delete(id)) line.channel?.close(1000, "");
      },
    };
  }

  #end(id: string): void {
    const line = this.#lines.get(id);
    if (line === undefined) return;
    this.#lines.delete(id);
    line.channel?.close(1000, "");
    line.ear.ended();
  }

  #ask(path: string): Promise<HttpAnswer | null> {
    const id = newId();
    const answered = new Promise<HttpAnswer | null>((resolve) => {
      this.#answers.set(id, resolve);
      setTimeout(() => {
        if (this.#answers.delete(id)) resolve(null);
      }, ANSWER_MS);
    });
    this.#send({ t: "http", id, method: "GET", path, host: HOST });
    return answered;
  }

  #send(message: ToCarrier): void {
    this.#control.send(JSON.stringify(message));
  }
}

function parsed(answer: HttpAnswer): unknown {
  try {
    return JSON.parse(answer.body);
  } catch {
    return null;
  }
}

function newId(): string {
  return randomBytes(12).toString("base64url");
}
