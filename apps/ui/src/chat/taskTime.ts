/** A time as a `datetime-local` field takes it, in this browser's time zone (#14: a task's time). */
import { clockAt } from "../clock";
export function localInput(ms: number): string {
  const at = new Date(ms);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** A `datetime-local` field's value as epoch ms, or null when it holds no time. */
export function fromLocalInput(value: string): number | null {
  if (value.trim() === "") return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

const QUARTER_MS = 15 * 60_000;

/** An hour from `now`, to the next quarter: the time a message for later starts at, and the first quick time. */
export const inAnHour = (now: number): number =>
  Math.ceil((now + 60 * 60_000) / QUARTER_MS) * QUARTER_MS;

/** The quick choices above the picker, from `now`: in an hour (to the next quarter), tonight at 11 p.m., tomorrow at 9. */
export function quickTimes(now: number): { readonly label: string; readonly at: number }[] {
  const at = (days: number, hour: number): number => {
    const day = new Date(now);
    day.setDate(day.getDate() + days);
    day.setHours(hour, 0, 0, 0);
    return day.getTime();
  };
  const tonight = at(0, 23);
  return [
    { label: "In an hour", at: inAnHour(now) },
    tonight > now
      ? { label: `Tonight, ${clockAt(23)}`, at: tonight }
      : { label: `Tomorrow night, ${clockAt(23)}`, at: at(1, 23) },
    { label: `Tomorrow, ${clockAt(9)}`, at: at(1, 9) },
  ];
}

/** The minutes a time can be set to, with the one it has. */
export const minutesToChoose = (minute: number): readonly number[] =>
  [...new Set([0, 15, 30, 45, minute])].sort((a, b) => a - b);
