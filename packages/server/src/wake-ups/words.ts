/** What a chat reads of its wake-ups: the notice of one that rings, and the answers of its `wake_up` tool. */
import { splitAppNotice, withAppNotice } from "@omp-app/contracts";
import { WAKE_UP_DAYS } from "@omp-app/contracts/chat-host";
import { timeIn } from "../agents/words";
import { goingOn, setIn } from "../threads/words";
import type { KeptWakeUp } from "./book";

/** The source of the notice a wake-up comes as. */
export const WAKE_UP_NOTICE_SOURCE = "wake-up";
/** From this long after its time a wake-up says that it is late. */
const LATE_MS = 5 * 60_000;

const DAY_NAMES = [
  "Sundays",
  "Mondays",
  "Tuesdays",
  "Wednesdays",
  "Thursdays",
  "Fridays",
  "Saturdays",
];

export function daysWords(days: readonly number[]): string {
  // Monday first, as a week is read.
  const on = [1, 2, 3, 4, 5, 6, 0].filter((day) => days.includes(day));
  if (on.length === 7) return "every day";
  if (on.join() === "1,2,3,4,5") return "on weekdays";
  return `on ${on.map((day) => DAY_NAMES[day]).join(", ")}`;
}

/** "every day at 09:00 (Asia/Shanghai)". */
export const timeWords = ({ days, at, zone }: Pick<KeptWakeUp, "days" | "at" | "zone">): string =>
  `${daysWords(days)} at ${at} (${zone})`;

/** The mark by which a notice is known as this wake-up's. */
export const markOf = ({ id }: Pick<KeptWakeUp, "id">): string => `id ${id})`;

/** The notice of a wake-up that rings for the time `at`. Its first line is the app's, and is read by the apps. */
export function ringWords(wakeUp: KeptWakeUp, at: number): string {
  const when = `${timeIn(wakeUp.zone, at)}, ${wakeUp.zone} (${new Date(at).toISOString().slice(0, 16)}Z, ${markOf(wakeUp)}`;
  const who = wakeUp.by === "user" ? "The user set it" : "This chat set it itself";
  return withAppNotice(
    WAKE_UP_NOTICE_SOURCE,
    `This chat's wake-up for ${when}. ${who}; the wake_up tool changes it.\n\n${setIn(wakeUp.text)}`,
  );
}

/** "4 h 30 min". */
export const spanWords = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h${minutes % 60 === 0 ? "" : ` ${minutes % 60} min`}`;
  return `${Math.floor(hours / 24)} days`;
};

/**
 * A notice as it goes into its chat: a wake-up that waited (the chat was paused or held, the app was not running) says how
 * late it comes. Every other one goes as it is.
 */
export function asItGoes(text: string, now: number): string {
  const notice = splitAppNotice(text);
  if (notice?.source !== WAKE_UP_NOTICE_SOURCE) return text;
  const at = Date.parse(/ \((\d{4}-\d\d-\d\dT\d\d:\d\dZ), id /.exec(notice.text)?.[1] ?? "");
  if (!(now - at >= LATE_MS)) return text;
  return withAppNotice(
    WAKE_UP_NOTICE_SOURCE,
    `${notice.text}\n\nIt comes ${spanWords(now - at)} late; any that were due in between are left out.`,
  );
}

/** One of them in the tool's answers. */
export function lineOf(wakeUp: KeptWakeUp, next: number | null): string {
  const { id, zone, last, on, by, problem, text } = wakeUp;
  const parts = [
    timeWords(wakeUp),
    on && next !== null ? `next ${timeIn(zone, next)}` : "off",
    ...(last === null ? [] : [`last ${timeIn(zone, last)}`]),
    by === "user" ? "set by the user" : "set by this chat",
    ...(problem === null ? [] : [problem]),
  ];
  return `- ${id}: ${parts.join(", ")}: ${goingOn(text)}`;
}

export const dayNumbers = (days: readonly (typeof WAKE_UP_DAYS)[number][]): number[] => [
  ...new Set(days.map((day) => WAKE_UP_DAYS.indexOf(day))),
];
