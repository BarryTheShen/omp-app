// What a watch's row says, as the web's `watches/words.ts`: the programs on the server's computer that chats had look after
// something.
import { momentText } from "./threads.mjs";

export const WATCHES = {
  about:
    "Programs on the server's computer that chats had look after something. They go on after their chat's turn, and after a restart.",
  none: "Nothing is watched.",
  stop: "Stop",
  remove: "Remove",
};
/** How many runs in a row that end with an error are told of. */
const BAD_TOLD = 5;

/** A length of time as it was chosen: "30 s", "10 min", "6 h", "2 days". */
export function everyWords(ms) {
  for (const [unit, name] of [
    [86400000, "day"],
    [3600000, "h"],
    [60000, "min"],
  ])
    if (ms % unit === 0) {
      const count = ms / unit;
      return `${count} ${name}${name === "day" && count > 1 ? "s" : ""}`;
    }
  return `${Math.round(ms / 1000)} s`;
}

function overWords(watch, now) {
  const when = momentText(watch.over.at, now);
  switch (watch.over.how) {
    case "well":
      return watch.every === null ? `Ended ${when}` : `Found what it looked for ${when}`;
    case "badly":
      return `Ended with an error ${when}`;
    default:
      return `Its time was up ${when}`;
  }
}

/** What it does now, or how it ended. */
export function watchWords(watch, now) {
  if (watch.over !== null) return overWords(watch, now);
  const at = momentText(watch.startedAt ?? now, now);
  const does =
    watch.every !== null
      ? `Looks every ${everyWords(watch.every)}, last ${at}`
      : watch.running
        ? `Runs since ${at}`
        : `Starts again ${momentText(watch.next ?? now, now)}`;
  return [does]
    .concat(watch.bad >= BAD_TOLD ? [`${watch.bad} errors in a row`] : [])
    .concat(watch.until === null ? [] : [`until ${momentText(watch.until, now)}`])
    .join(" · ");
}
