/** A time as a `datetime-local` field takes it, in this browser's time zone (#14: a task's time). */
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
      ? { label: "Tonight, 11 p.m.", at: tonight }
      : { label: "Tomorrow night, 11 p.m.", at: at(1, 23) },
    { label: "Tomorrow, 9 a.m.", at: at(1, 9) },
  ];
}

/** When a time set in the picker goes, in words: "Mon, Nov 16, 9:15 PM". */
export function timeWords(ms: number): string {
  return new Date(ms).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The minutes a time can be set to, with the one it has. */
export const minutesToChoose = (minute: number): readonly number[] =>
  [...new Set([0, 15, 30, 45, minute])].sort((a, b) => a - b);
