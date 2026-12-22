import type { Page, WebSocketRoute } from "@playwright/test";

/** A call the page makes, as its link carries it. */
interface CallSeen {
  readonly port: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
}

/**
 * A link whose answers come late, as over the owner's link from China (10 to 25 s, Dec 22): the calls `late` picks reach
 * the server at once, and their answers wait until `release`. Everything else goes as usual, events included.
 */
export class LateAnswers {
  #late: ((call: CallSeen) => boolean) | null = null;
  #stalled = false;
  #losing = false;
  readonly #ids = new Set<string>();
  #waiting: (() => void)[] = [];

  /** Puts the link between the page and its server; give it as `beforeLoad`. */
  readonly attach = (page: Page): Promise<void> =>
    page.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        const frame = frameOf(message);
        if (frame?.type === "call" && this.#late?.(frame as unknown as CallSeen) === true)
          this.#ids.add(String(frame.id));
        server.send(message);
      });
      server.onMessage((message) => {
        const frame = frameOf(message);
        if (this.#losing && frame?.type === "event" && isChatEvent(frame)) return;
        const late =
          frame?.type === "result" && this.#late !== null && this.#ids.has(String(frame.id));
        if (this.#stalled || late) this.#waiting.push(() => socket.send(message));
        else socket.send(message);
      });
    });

  /** From now on the answers of the calls `late` picks wait. */
  hold(late: (call: CallSeen) => boolean): void {
    this.#late = late;
  }

  /** From now on nothing the server says arrives, events included; what the page says still goes. */
  stall(): void {
    this.#stalled = true;
  }

  /** From now on what the chats say is lost on the way, with nothing to show for it; everything else arrives. */
  loseChatEvents(): void {
    this.#losing = true;
  }

  /** How many answers wait. */
  get waiting(): number {
    return this.#waiting.length;
  }

  /** Lets every waiting answer through, and those to come. */
  release(): void {
    this.#late = null;
    this.#stalled = false;
    for (const send of this.#waiting.splice(0)) send();
  }
}

const isChatEvent = (frame: Record<string, unknown>): boolean =>
  String(frame.stream).startsWith("A0.chatSession/event/");

function frameOf(message: string | Buffer): Record<string, unknown> | null {
  if (typeof message !== "string") return null;
  try {
    return JSON.parse(message) as Record<string, unknown>;
  } catch {
    return null;
  }
}
