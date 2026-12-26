/** What a watch's row says, on the web and in the iPhone app: no DOM. */
import { WATCH_BAD_TOLD, type Watch } from "@omp-app/contracts";
import { moment } from "../panels/workbench/etas";

export const WATCHES = {
  about:
    "Programs on the server's computer that chats had look after something. They go on after their chat's turn, and after a restart.",
  none: "Nothing is watched.",
  /** Takes one off the list: its program stops with it, when it is not over yet. */
  stop: "Stop",
  remove: "Remove",
} as const;

/** A length of time as it was chosen: "30 s", "10 min", "6 h", "2 days". */
export function everyWords(ms: number): string {
  for (const [unit, name] of [
    [86_400_000, "day"],
    [3_600_000, "h"],
    [60_000, "min"],
  ] as const)
    if (ms % unit === 0) {
      const count = ms / unit;
      return `${count} ${name}${name === "day" && count > 1 ? "s" : ""}`;
    }
  return `${Math.round(ms / 1_000)} s`;
}

function overWords({ every, over }: Watch, now: number): string {
  if (over === null) return "";
  const when = moment(over.at, now);
  switch (over.how) {
    case "well":
      return every === null ? `Ended ${when}` : `Found what it looked for ${when}`;
    case "badly":
      return `Ended with an error ${when}`;
    case "time":
      return `Its time was up ${when}`;
  }
}

/** What it does now, or how it ended. */
export function watchWords(watch: Watch, now: number): string {
  const { every, running, startedAt, next, bad, over, until } = watch;
  if (over !== null) return overWords(watch, now);
  const at = moment(startedAt ?? now, now);
  const does =
    every !== null
      ? `Looks every ${everyWords(every)}, last ${at}`
      : running
        ? `Runs since ${at}`
        : `Starts again ${moment(next ?? now, now)}`;
  return [
    does,
    ...(bad >= WATCH_BAD_TOLD ? [`${bad} errors in a row`] : []),
    ...(until === null ? [] : [`until ${moment(until, now)}`]),
  ].join(" · ");
}
