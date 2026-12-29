/**
 * Settings → App → omp: the words of the nightly omp update job (how often, when it installs, its last run), shared
 * by the web app's section and the iPhone app's. No React, no DOM.
 */

import { OMP_UPDATE_HOURS } from "@omp-app/contracts";
import { OMP } from "../ompName";

/** "Nov 13": the day a night's run began, in this device's time. */
export const dayOf = (at: string): string =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** "2:14 PM": when Update now was asked, in this device's time. */
export const timeOf = (at: string): string =>
  new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** What omp's section begins with; `others`: chats run on other programs too. */
export const ompRunsOn = (version: string, others: boolean): string =>
  others
    ? `Chats on ${OMP} run on its version ${version}.`
    : `Your chats run on ${OMP} ${version}.`;

/** An hour of the day in words: "midnight", "3 a.m.", "noon", "9 p.m.". */
export function hourWords(hour: number): string {
  if (hour === 0 || hour === 24) return "midnight";
  if (hour === 12) return "noon";
  return hour < 12 ? `${hour} a.m.` : `${hour - 12} p.m.`;
}

/**
 * By how many hours this device's clock is ahead of the server's (`zone`), whose clock the job goes by: one in Chicago
 * that installs at 13:00 does so at 3 a.m. in China. Null where that is no whole number of hours, or `zone` is not known
 * here: the hours are then the server's, and are said to be.
 */
export function hoursAhead(
  zone: string | null,
  now: Date = new Date(),
  minutesHere: number = -now.getTimezoneOffset(),
): number | null {
  if (zone === null) return null;
  let there: string;
  try {
    there = now.toLocaleString("en-US", {
      timeZone: zone,
      hour12: false,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    });
  } catch {
    return null;
  }
  const [month = 0, day = 0, year = 0, hour = 0, minute = 0] = (there.match(/\d+/g) ?? []).map(
    Number,
  );
  // (Midnight is 24 to some.)
  const minutesThere =
    Date.UTC(year, month - 1, day, hour % 24, minute) / 60_000 - Math.floor(now.getTime() / 60_000);
  const ahead = (minutesHere - minutesThere) / 60;
  return Number.isInteger(ahead) ? ahead : null;
}

/** An hour of the server's clock on this device's. */
export const hourHere = (hour: number, ahead: number | null): number =>
  (((hour + (ahead ?? 0)) % 24) + 24) % 24;

/**
 * The install's two hours in words, on this device's clock: "between 3 and 5 a.m.", "between 11 a.m. and 1 p.m.". The
 * job itself says them the same way, on the server's clock.
 */
export function windowWords(installHour: number, ahead: number | null = 0): string {
  const from = hourHere(installHour, ahead);
  const end = from + 2;
  const to = hourWords(end % 24);
  const whose = ahead === null ? " on the server's clock" : "";
  if (from >= 1 && end < 12) return `between ${from} and ${to}${whose}`;
  if (from >= 13 && end < 24) return `between ${from - 12} and ${to}${whose}`;
  return `between ${hourWords(from)} and ${to}${whose}`;
}

/** The hours the move may start at, in the day's order here. */
export const installHours = (ahead: number | null): { value: number; label: string }[] =>
  Array.from({ length: OMP_UPDATE_HOURS.most - OMP_UPDATE_HOURS.least + 1 }, (_, at) => at)
    .map((at) => OMP_UPDATE_HOURS.least + at)
    .sort((one, other) => hourHere(one, ahead) - hourHere(other, ahead))
    .map((value) => ({ value, label: windowWords(value, ahead) }));

const ORDINALS = ["", "", "second", "third"] as const;

/** How often the job looks, in words: "Every night", "Every third night", "Every week", "Every 5 nights". */
export function everyWords(nights: number): string {
  if (nights === 1) return "Every night";
  if (nights === 7) return "Every week";
  if (nights === 14) return "Every 2 weeks";
  const ordinal = ORDINALS[nights];
  return ordinal === undefined || ordinal === ""
    ? `Every ${nights} nights`
    : `Every ${ordinal} night`;
}

/** A sentence's end: a full stop, unless the text already ends with one ("5 a.m."). */
export const ended = (text: string): string => (text.endsWith(".") ? text : `${text}.`);

/** A menu's row for a number of nights: "Every night", "Every 2 nights", "Every week", "Every 2 weeks". */
export const nightsLabel = (nights: number): string =>
  nights === 1
    ? "Every night"
    : nights === 7
      ? "Every week"
      : nights === 14
        ? "Every 2 weeks"
        : `Every ${nights} nights`;

/** A menu's few usual choices; any other value is set with Custom… at its foot. */
export const NIGHT_PRESETS = [1, 2, 3, 7, 14] as const;

/** The value of the menu's Custom… row, which opens a field for any value in the range. */
export const CUSTOM = "custom";

/**
 * A menu's rows: the presets, the value now set when it is none of them (in its place by size), and Custom… last.
 */
export function menuChoices(
  presets: readonly number[],
  value: number,
  label: (value: number) => string,
): { readonly value: string; readonly label: string }[] {
  const shown = presets.includes(value) ? [...presets] : [...presets, value].sort((a, b) => a - b);
  return [
    ...shown.map((each) => ({ value: String(each), label: label(each) })),
    { value: CUSTOM, label: "Custom…" },
  ];
}
