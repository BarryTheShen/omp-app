/** What a chat's wake-ups say, and what their form makes of what is typed: for the web and the iPhone app, no DOM. */
import type { SetWakeUpArgs, ThreadId, WakeUp } from "@omp-app/contracts";
import { moment } from "../panels/workbench/etas";
import { wakeWords, zoneHere } from "../standing/words";

export const WAKE_UPS = {
  title: "Wake-ups",
  /** In a chat's menu. */
  menu: "Wake-ups…",
  /** Over one chat's own. */
  aboutChat: "At these times this chat gets to work by itself, also while no app is open.",
  /** In Settings, over those of all chats. */
  aboutAll:
    "Times at which a chat gets to work by itself, also while no app is open. Tell a chat when (“wake up every day at 9:00 and …”), or set it in the chat's menu.",
  none: "None yet.",
  add: "Add a wake-up",
  change: "Change the wake-up",
  text: "What it does then",
  /** Beside the zone of one that goes by another clock than the reader's. */
  zoneHere: "Use this device's time zone",
  /** The name of a chat that has none yet. */
  unnamed: "New chat",
} as const;

/** "Every day at 9:00 AM", with the place whose clock it goes by when that is not the reader's. */
export const wakeUpTime = (wakeUp: WakeUp, here = zoneHere()): string =>
  wakeWords({ ...wakeUp, kind: "time" }, here);

/** How it stands: when it rings next and rang last, or what keeps it from its chat. */
export function wakeUpLine({ on, next, last, waits, by }: WakeUp, now: number): string {
  const stands = !on
    ? "Off"
    : waits
      ? "Waits until the chat is free"
      : // Just set: the server has yet to say when.
        next === null
        ? "On"
        : `Next: ${moment(next, now)}`;
  return [
    stands,
    ...(last === null ? [] : [`Last: ${moment(last, now)}`]),
    ...(by === "chat" ? ["Set by the chat"] : []),
  ].join(" · ");
}

/** The form of one as it is typed. */
export interface WakeUpTyped {
  /** Made as the form opens: saved again after the line broke, it is the same one. */
  readonly id: string;
  readonly days: readonly number[];
  /** "09:00". */
  readonly at: string;
  readonly zone: string;
  readonly text: string;
}

export const wakeUpTyped = (wakeUp?: WakeUp): WakeUpTyped => ({
  id: wakeUp?.id ?? `w${Date.now().toString(36)}`,
  days: wakeUp?.days ?? [0, 1, 2, 3, 4, 5, 6],
  at: wakeUp?.at ?? "09:00",
  zone: wakeUp?.zone ?? zoneHere(),
  text: wakeUp?.text ?? "",
});

/** What the form asks for; or, in words, what is missing. One that was off is on again once it is changed. */
export function wakeUpOf(typed: WakeUpTyped, chat: ThreadId): SetWakeUpArgs | string {
  const text = typed.text.trim();
  if (typed.days.length === 0) return "Pick at least one day.";
  if (text === "") return "Write what it does then.";
  return { ...typed, days: [...typed.days], chat, text, on: true };
}

/** One switched on or off, as the server is asked for it. */
export const wakeUpTurned = (
  { id, chat, days, at, zone, text }: WakeUp,
  on: boolean,
): SetWakeUpArgs => ({ id, chat, days, at, zone, text, on });

/** Each chat that has some, with its own: in the order the chats got their first. */
export function byChat(
  wakeUps: readonly WakeUp[],
): readonly { readonly chat: ThreadId; readonly title: string; readonly its: readonly WakeUp[] }[] {
  const chats = new Map<ThreadId, WakeUp[]>();
  for (const each of wakeUps) {
    const its = chats.get(each.chat);
    if (its === undefined) chats.set(each.chat, [each]);
    else its.push(each);
  }
  return [...chats].map(([chat, its]) => ({
    chat,
    title: its.find(({ title }) => title !== null)?.title ?? WAKE_UPS.unnamed,
    its,
  }));
}
