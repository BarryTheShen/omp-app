/**
 * Says every few seconds how far a chat on the screen is (`A0.app.reportShown`, `host.shown-check`), and puts right one
 * the server finds behind. The server holds back and leaves out more and more on slow links, and a chat that stopped
 * updating showed nothing wrong: the owner saw no new messages in one while replies came in (Dec 22). A few hundred
 * bytes a minute for each chat in view, none for one nobody can see. Shared by the web and the phone.
 */
import type { AppClient } from "@omp-app/client";
import { AppPort, type ShownWhere, type ThreadId } from "@omp-app/contracts";

const SAY_EVERY_MS = 15_000;
/** A chat read again and still behind is not read again before this long: reading it is no help then. */
const CATCH_UP_EVERY_MS = 60_000;
/** A chat that rests is read once its person has had it before them for so long. */
const READ_AFTER_MS = 2_000;

export interface ShownChat {
  readonly client: AppClient;
  /** The device's kind, as in its times (`browser-gecko`, `iphone`). */
  readonly device: string;
  /** The chat and the newest event that reached it; null while it is not live. */
  readonly now: () => { readonly threadId: ThreadId; readonly arrived: number } | null;
  /** The view has drawn everything the chat holds. */
  readonly drawn: () => boolean;
  /** The chat rests: no reply is on its way. */
  readonly rests: () => boolean;
  /** Reads or draws the chat again, as fits where its missing events are. */
  readonly catchUp: (where: Exclude<ShownWhere, "waiting" | "on-the-way">) => void;
}

export class ShownSaid {
  readonly #chat: ShownChat;
  #shown = 0;
  #of: ThreadId | null = null;
  #caughtUpAt = Number.NEGATIVE_INFINITY;

  constructor(chat: ShownChat) {
    this.#chat = chat;
  }

  /** The view drew: with nothing waiting to be drawn, all that has arrived is on the screen. */
  note(): void {
    const now = this.#chat.now();
    if (now === null) return;
    if (this.#of !== now.threadId) {
      this.#of = now.threadId;
      this.#shown = 0;
    }
    if (this.#chat.drawn()) this.#shown = now.arrived;
  }

  /**
   * Says it from now on, whenever its person can see the chat (`visible`); returns the stop. Not in the turn after one
   * that was away or late: a phone taken out again runs this before what came meanwhile is drawn, and said a chat was
   * 95 s behind that showed everything half a second later (Dec 24).
   */
  start(visible: () => boolean): () => void {
    let last = Date.now();
    let seen = visible();
    const timer = setInterval(() => {
      const now = Date.now();
      const stayed = seen && now - last < 2 * SAY_EVERY_MS;
      last = now;
      seen = visible();
      if (seen && stayed) void this.say();
    }, SAY_EVERY_MS);
    return () => clearInterval(timer);
  }

  /**
   * Says that the chat is read, once for each end of a reply, when it stands before its person (`looks`): "Done" goes from
   * their other devices then. Not one passed over on the way to another. Returns the stop.
   */
  startRead(looks: () => boolean): () => void {
    let told = "";
    let before = "";
    const timer = setInterval(() => {
      const { client, rests } = this.#chat;
      const now = looks() && rests() ? this.#chat.now() : null;
      if (now !== null) this.note();
      const read = now === null ? "" : `${now.threadId} ${now.arrived}`;
      const stayed = read !== "" && read === before && this.#shown === now?.arrived;
      before = read;
      if (!stayed || read === told || client.connectionState !== "open") return;
      if (now === null || !client.hasCapability("host.read-chats")) return;
      told = read;
      client
        .port(AppPort)
        .reportRead({ threadId: now.threadId, shown: now.arrived })
        .catch(() => {
          told = "";
        });
    }, READ_AFTER_MS);
    return () => clearInterval(timer);
  }

  async say(): Promise<void> {
    const { client, device } = this.#chat;
    const now = this.#chat.now();
    if (now === null || client.connectionState !== "open") return;
    if (!client.hasCapability("host.shown-check")) return;
    this.note();
    const { threadId, arrived } = now;
    const chats = [{ threadId, shown: Math.min(this.#shown, arrived), arrived }];
    // Not answered: the link is gone, which its own checks see.
    const answer = await client
      .port(AppPort)
      .reportShown({ device, chats })
      .catch(() => null);
    const behind = answer?.behind.find((one) => one.threadId === threadId);
    if (behind === undefined || behind.where === "waiting" || behind.where === "on-the-way") return;
    if (performance.now() - this.#caughtUpAt < CATCH_UP_EVERY_MS) return;
    this.#caughtUpAt = performance.now();
    this.#chat.catchUp(behind.where);
  }
}
