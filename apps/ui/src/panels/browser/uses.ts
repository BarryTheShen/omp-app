/**
 * The chats in the person's own browser, for the Browser panel and the iPhone app's Browser tab: what each card says, what
 * the person can do there, and how both follow the server (`A0.browser.uses`).
 */
import type { AppClient } from "@omp-app/client";
import {
  type BrowserFrame,
  BrowserPort,
  type BrowserTab,
  type BrowserUse,
  type BrowserUseDoes,
  BrowserUses,
  pictureOfChat,
  type ThreadId,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock } from "../../clock";
import { afterOutage, follow } from "../../follow";
import { checkedBy, lastSeen, useLastSeen } from "../../lastSeen";
import type { Press } from "../../pressed";
import { usePresses } from "../../useAtPress";

/** What a card says of a chat, and what can be done there. */
export interface UseCard {
  /** The side it is marked with: it waits for the person, it is at work in the browser, or neither. */
  readonly tone: "waits" | "works" | "rests";
  readonly title: string;
  readonly lines: readonly string[];
  /** The tab it is in is shown live, with what the chat does there. */
  readonly live: boolean;
  /** What stands over its tabs; they are folded away unless they were kept for the person. */
  readonly tabs: { readonly title: string; readonly folded: boolean } | null;
  /** The first stands apart from the rest. */
  readonly does: readonly BrowserUseDoes[];
}

export const DOES: Record<BrowserUseDoes, string> = {
  allow: "Allow",
  always: "Always allow",
  deny: "Deny",
  take: "Take over",
  give: "Continue",
  stop: "Stop",
  end: "End access",
  close: "Close tabs",
};

const tabs = (count: number): string => `${count} tab${count === 1 ? "" : "s"}`;
/** A sentence of what a chat wrote about itself. */
const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** A tab by its title, or its address while the page has none. */
export const nameOf = ({ title, url }: BrowserTab): string => title || url;
export const siteOf = ({ url }: BrowserTab): string => /^\w+:\/\/([^/?#]+)/.exec(url)?.[1] ?? url;

/** `where`: the browser as the person knows it ("Edge on laptop"); null while it is not connected. */
export function cardOf(use: BrowserUse, where: string | null): UseCard {
  const { state, always, doing, finished } = use;
  const title = `“${use.title}”`;
  if (state === "asked") {
    const reason = doing === null ? "" : ` Reason: ${sentence(doing)}`;
    return {
      tone: "waits",
      title: `${title} requests access to your browser`,
      lines: [
        `${where === null ? "Your browser is not connected now. The chat continues when you open it." : `${where}.`}${reason}`,
        "It can use every open tab that no other chat uses, with your sign-ins. Allow is for this task, 8 hours at most.",
      ],
      live: false,
      tabs: null,
      does: ["deny", "always", "allow"],
    };
  }
  const access = always ? "Always allowed" : "Allowed for this task";
  const at = where === null ? access : `${where} · ${access}`;
  const open =
    use.tabs.length === 0 ? null : { title: `${tabs(use.tabs.length)} open`, folded: true };
  if (state === "paused")
    return {
      tone: "waits",
      title,
      lines: [at, "You have taken over. The chat waits until you continue."],
      live: true,
      tabs: open,
      does: ["give", "stop"],
    };
  if (state === "works" && doing !== null)
    return { tone: "works", title, lines: [at], live: true, tabs: open, does: ["take", "stop"] };
  const rests = { tone: "rests", title, live: false } as const;
  if (state === "stopped")
    return {
      ...rests,
      lines: [access, "Stopped until you write in the chat."],
      tabs: null,
      does: ["end"],
    };
  if (finished === null) return { ...rests, lines: [at], tabs: open, does: ["end"] };
  const closed = finished.closed === 0 ? "" : ` ${tabs(finished.closed)} closed.`;
  const kept = use.tabs.length > 0;
  return {
    ...rests,
    lines: [at, `Finished at ${clock(finished.at)}.${closed}`],
    tabs: kept ? { title: "Kept for you", folded: false } : null,
    does: kept ? ["close", "end"] : ["end"],
  };
}

export const awakeWords = (computer: string): string =>
  `${computer} stays awake until the chat is finished.`;

/** A chat in the browser as the person pressed it, while the server's answer is on its way; null: it is gone. */
function asPressed(use: BrowserUse, does: BrowserUseDoes): BrowserUse | null {
  switch (does) {
    case "deny":
    case "end":
      return null;
    case "stop":
      return use.always ? { ...use, state: "stopped", tabs: [], at: null, doing: null } : null;
    case "allow":
    case "always":
      return { ...use, state: "works", always: does === "always", doing: null };
    case "take":
      return { ...use, state: "paused" };
    case "give":
      return { ...use, state: "works" };
    case "close":
      return { ...use, state: "rests", tabs: [], finished: null };
  }
}

/** What needs the person comes first, then what happens now, what is finished, and who may come back. */
const ORDER = { asked: 0, paused: 1, works: 2, finished: 3, rests: 4, stopped: 4 } as const;
const placeOf = ({ state, doing }: BrowserUse): number =>
  state === "works" && doing === null ? ORDER.rests : ORDER[state];

/** The chats in the order of their cards, each as it was pressed last. */
export function shownUses(
  uses: readonly BrowserUse[],
  presses: readonly Press<ThreadId, BrowserUseDoes>[],
): readonly BrowserUse[] {
  return uses
    .flatMap((use) => {
      const press = presses.findLast(({ on }) => on === use.chat);
      return press === undefined ? [use] : (asPressed(use, press.as) ?? []);
    })
    .sort((a, b) => placeOf(a) - placeOf(b));
}

const KEPT = lastSeen<BrowserUses>("browser-uses", checkedBy(BrowserUses));

export interface ChatsInOwnBrowser {
  readonly where: string | null;
  /** The computer that stays awake for them. */
  readonly awake: string | null;
  readonly uses: readonly BrowserUse[];
  /** Does what the person pressed on a chat's card; rejects with the card as it was. */
  readonly press: (chat: ThreadId, does: BrowserUseDoes) => Promise<void>;
}

/** The chats in the person's own browser as they are now; null while it is not known, and with a server from before. */
export function useChatsInOwnBrowser(client: AppClient): ChatsInOwnBrowser | null {
  const [now, take] = useLastSeen(KEPT);
  /** What the server told since a read was asked is newer than its answer. */
  const news = useRef(0);
  const read = useCallback(async () => {
    const before = ++news.current;
    const next = await client.port(BrowserPort).uses({});
    if (before === news.current) take(next);
  }, [client, take]);
  useEffect(() => {
    const reads = (): void => void read().catch(() => undefined);
    reads();
    const stopNews = follow(client.subscribe(BrowserPort, "uses"), (next) => {
      news.current += 1;
      take(next);
    });
    const stopOutages = afterOutage(client, reads);
    return () => {
      stopNews();
      stopOutages();
    };
  }, [client, read, take]);
  const [pressed, presses] = usePresses<ThreadId, BrowserUseDoes>();
  const press = useCallback(
    (chat: ThreadId, does: BrowserUseDoes) =>
      pressed.press(chat, does, async () => {
        await client.port(BrowserPort).use({ chat, does });
        await read();
      }),
    [client, pressed, read],
  );
  return useMemo(
    () => now && { ...now, uses: shownUses(now.uses, presses), press },
    [now, presses, press],
  );
}

/** The small picture of the tab a chat is in, a new one every few seconds while `watched`; the last one stays. */
export function useChatPicture(
  client: AppClient,
  chat: ThreadId,
  watched: boolean,
): BrowserFrame | null {
  const [picture, setPicture] = useState<BrowserFrame | null>(null);
  useEffect(
    () =>
      watched
        ? follow(client.subscribe(BrowserPort, "frame", { scope: pictureOfChat(chat) }), setPicture)
        : undefined,
    [client, chat, watched],
  );
  return picture;
}
