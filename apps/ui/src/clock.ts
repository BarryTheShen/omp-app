/**
 * The time of day and the day, as everything the person reads writes them: the web app and the iPhone app. What is
 * written for an agent or into a log has its own.
 */
type Time = number | string | Date;

/** Whether the device writes 13:04 and not 1:04 PM; asked once, and told by the phone, whose setting Intl does not know. */
let hours24: boolean | null = null;
export const setHours24 = (on: boolean | null): void => {
  hours24 = on;
};
const writes24 = (): boolean => {
  hours24 ??=
    new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === false;
  return hours24;
};

const two = (value: number): string => String(value).padStart(2, "0");

/** An hour and a minute of any day: "1:04 PM", or "13:04" where the device writes it so. */
export const clockAt = (hour: number, minute = 0): string =>
  writes24()
    ? `${two(hour)}:${two(minute)}`
    : `${hour % 12 === 0 ? 12 : hour % 12}:${two(minute)} ${hour < 12 ? "AM" : "PM"}`;

/** The time of day alone: for what is of today, or whose day stands beside it. */
export function clock(at: Time): string {
  const when = new Date(at);
  return clockAt(when.getHours(), when.getMinutes());
}

const WEEKDAY = new Intl.DateTimeFormat("en", { weekday: "short" });
const DAY = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const DAY_AND_YEAR = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** A day of the week: "Fri". */
export const weekday = (at: Time): string => WEEKDAY.format(new Date(at));

/** A day alone: "Nov 3", with its year where it is over half a year away. */
export const day = (at: Time, now: number = Date.now()): string =>
  (Math.abs(daysTo(at, now)) > 183 ? DAY_AND_YEAR : DAY).format(new Date(at));

/** Calendar days from `now` to `at`, where the reader is. */
export function daysTo(at: Time, now: number): number {
  const midnight = (time: Time): number => new Date(time).setHours(0, 0, 0, 0);
  return Math.round((midnight(at) - midnight(now)) / 86_400_000);
}

/**
 * A moment in the fewest words that name it from today: "1:04 PM", "yesterday 1:04 PM", "tomorrow 1:04 PM",
 * "Fri 1:04 PM" within six days, else "Nov 3, 1:04 PM".
 */
export function moment(at: Time, now: number = Date.now()): string {
  const days = daysTo(at, now);
  const time = clock(at);
  if (days === 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  if (days === -1) return `yesterday ${time}`;
  return Math.abs(days) < 7 ? `${weekday(at)} ${time}` : `${day(at, now)}, ${time}`;
}

/** A moment in a sentence: "at 1:04 PM", "tomorrow 1:04 PM". */
export function atMoment(at: Time, now: number = Date.now()): string {
  const words = moment(at, now);
  return daysTo(at, now) === 0 ? `at ${words}` : words;
}

/** Words that stand alone, or begin a sentence: "Yesterday 1:04 PM". */
export const begun = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
