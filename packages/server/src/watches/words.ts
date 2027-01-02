import type { Watch } from "@omp-app/contracts";

/** A length of time: "40 s", "10 min", "3 h 20 min", "2 d 4 h". */
export function everyWords(ms: number): string {
  const seconds = Math.round(ms / 1_000);
  if (seconds < 120 && seconds !== 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  const parts = [
    [Math.floor(minutes / 1440), "d"],
    [Math.floor((minutes % 1440) / 60), "h"],
    [minutes % 60, "min"],
  ] as const;
  return parts
    .filter(([count]) => count > 0)
    .slice(0, 2)
    .map(([count, unit]) => `${count} ${unit}`)
    .join(" ");
}

const named = ({ name, about }: Watch): string => `The watch "${name}" (${about})`;

/** What a watch's thread is told as it is over; `how`: how its last run ended. */
export function overWords(
  watch: Watch,
  over: "well" | "badly" | "time" | "stopped",
  how?: string,
  at?: number,
): string {
  const ran =
    at === undefined || watch.startedAt === null
      ? ""
      : ` after ${everyWords(Math.max(1_000, at - watch.startedAt))}`;
  switch (over) {
    case "well":
      return `${named(watch)} ${watch.every === null ? `has ended${ran}` : "found a result"}.`;
    case "badly":
      return `${named(watch)} ended with an error${ran} (${how ?? "unknown cause"}).`;
    case "time":
      return `${named(watch)} has ended because its time expired.`;
    case "stopped":
      return `${named(watch)} was stopped in Settings.`;
  }
}

/** What its thread is told once as a watch that is kept ends with an error again and again, or one cannot look at all. */
export function troubledWords(watch: Watch, how: string, again: string): string {
  if (!watch.keep) return `${named(watch)} could not run (${how}). It tries again every ${again}.`;
  return `${named(watch)} ended with an error ${watch.bad + 1} times in a row (${how}). It restarts after at most ${again}.`;
}

const moment = (at: number): string => `${new Date(at).toISOString().slice(0, 16)}Z`;

/** A watch as `omp-app watch list` shows it. */
export function watchLine(watch: Watch): string {
  const { every, keep, running, startedAt, next, bad, over, until, thread } = watch;
  const does =
    over !== null
      ? `ended ${moment(over.at)} (${{ well: every === null ? "completed" : "found a result", badly: "error", time: "time expired" }[over.how]})`
      : every !== null
        ? `every ${everyWords(every)}${keep ? ", continuously" : ""}, last ${moment(startedAt ?? 0)}`
        : running
          ? `running since ${moment(startedAt ?? 0)}`
          : `restarts ${moment(next ?? 0)}`;
  return [
    `${watch.name}: ${does}`,
    ...(bad > 0 ? [`${bad} errors in a row`] : []),
    ...(until === null || over !== null ? [] : [`until ${moment(until)}`]),
    ...(thread === null ? [] : [`thread ${thread}`]),
    watch.about,
  ].join("; ");
}
