// Settings → App → omp's words and the install-hour dial, as the web app's `OmpSection.tsx` and `HourDial.tsx`, held
// to the web's `OmpSection.test.ts` cases by `tools/omp.test.ts`. ES2016, as QML runs it.

/** What omp is called where it is meant itself, and not the chat. A chat may run on another program. */
export const OMP = "omp";

/** The job's bounds (the contracts' `OMP_UPDATE_NIGHTS`, `OMP_UPDATE_HOURS`). */
export const NIGHTS = { least: 1, most: 14 };
export const HOURS = { least: 0, most: 21 };

/** An hour of the day in words: "midnight", "3 a.m.", "noon", "9 p.m.". */
export function hourWords(hour) {
  if (hour === 0 || hour === 24) return "midnight";
  if (hour === 12) return "noon";
  return hour < 12 ? hour + " a.m." : hour - 12 + " p.m.";
}

/**
 * By how many hours this computer's clock is ahead of the server's, whose clock the job goes by: one in Chicago that
 * installs at 13:00 does so at 3 a.m. in China. Each clock is its minutes ahead of UTC. Null where that is no whole
 * number of hours, or the server's zone is not known here (NaN): the hours are then the server's, and are said to be.
 */
export function hoursAhead(minutesThere, minutesHere) {
  const ahead = (minutesHere - minutesThere) / 60;
  return Number.isInteger(ahead) ? ahead : null;
}

/** An hour of the server's clock on this computer's. */
export function hourHere(hour, ahead) {
  return (((hour + (ahead || 0)) % 24) + 24) % 24;
}

/** Whether the install may start at an hour of this computer's clock. */
export function mayInstallFrom(hour, ahead) {
  const there = hourHere(hour, -(ahead || 0));
  return there >= HOURS.least && there <= HOURS.most;
}

/**
 * The install's two hours in words, on this computer's clock: "between 3 and 5 a.m.", "between 11 a.m. and 1 p.m.". The
 * job itself says them the same way, on the server's clock.
 */
export function windowWords(installHour, ahead) {
  const from = hourHere(installHour, ahead);
  const end = from + 2;
  const to = hourWords(end % 24);
  const whose = ahead === null ? " on the server's clock" : "";
  if (from >= 1 && end < 12) return "between " + from + " and " + to + whose;
  if (from >= 13 && end < 24) return "between " + (from - 12) + " and " + to + whose;
  return "between " + hourWords(from) + " and " + to + whose;
}

/** The hour the dial's keys move to, over those that are greyed; undefined for none. */
export function nextHour(from, step, allowed) {
  for (let away = 1; away <= 24; away++) {
    const hour = (from + step * away + 48) % 24;
    if (allowed(hour)) return hour;
  }
  return undefined;
}

const ORDINALS = ["", "", "second", "third"];

/** How often the job looks, in words: "Every night", "Every third night", "Every week", "Every 5 nights". */
export function everyWords(nights) {
  if (nights === 1) return "Every night";
  if (nights === 7) return "Every week";
  if (nights === 14) return "Every 2 weeks";
  const ordinal = ORDINALS[nights];
  return ordinal === undefined || ordinal === ""
    ? "Every " + nights + " nights"
    : "Every " + ordinal + " night";
}

/** A sentence's end: a full stop, unless the text already ends with one ("5 a.m."). */
export function ended(text) {
  return text.endsWith(".") ? text : text + ".";
}

/** A menu's row for a number of nights: "Every night", "Every 2 nights", "Every week", "Every 2 weeks". */
export function nightsLabel(nights) {
  return nights === 1
    ? "Every night"
    : nights === 7
      ? "Every week"
      : nights === 14
        ? "Every 2 weeks"
        : "Every " + nights + " nights";
}

/** The menu's usual choices; any other value is set with Custom… at its foot. */
export const NIGHT_PRESETS = [1, 2, 3, 7, 14];

/** The menu's rows: the presets, the value set when it is none of them (in its place by size), and Custom… last. */
export function menuChoices(presets, value, label) {
  const shown = presets.includes(value)
    ? presets.slice()
    : presets.concat([value]).sort((a, b) => a - b);
  return shown
    .map((each) => ({ value: String(each), label: label(each) }))
    .concat([{ value: "custom", label: "Custom…" }]);
}

/** An hour as the dial reads it out: "12 a.m.", "3 a.m.", "12 p.m.", "9 p.m.". */
export function dialHourWords(hour) {
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return twelve + " " + (hour < 12 ? "a.m." : "p.m.");
}

/** The dial on a desk: its size, a.m. hours on the outer ring, p.m. on the inner, and each hour's button. */
export const DIAL = { size: 216, outer: 88, inner: 56, button: 28 };

/** Where an hour sits on the dial: 12 at the top, clockwise, a.m. outside and p.m. inside. */
export function dialPoint(hour) {
  const radius = hour < 12 ? DIAL.outer : DIAL.inner;
  const angle = ((hour % 12) / 12) * 2 * Math.PI - Math.PI / 2;
  const center = DIAL.size / 2;
  return { x: center + radius * Math.cos(angle), y: center + radius * Math.sin(angle) };
}
