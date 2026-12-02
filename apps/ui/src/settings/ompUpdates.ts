/**
 * Settings → App → omp: the words of the nightly omp update job (how often, when it installs, its last run), shared
 * by the web app's section and the iPhone app's. No React, no DOM.
 */

/** "Nov 13": the day a night's run began, in this device's time. */
export const dayOf = (at: string): string =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** "2:14 PM": when Update now was asked, in this device's time. */
export const timeOf = (at: string): string =>
  new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** An hour of the day in words: "midnight", "3 a.m.", "noon", "9 p.m.". */
export function hourWords(hour: number): string {
  if (hour === 0 || hour === 24) return "midnight";
  if (hour === 12) return "noon";
  return hour < 12 ? `${hour} a.m.` : `${hour - 12} p.m.`;
}

/** The install's two hours in words, as the job says them: "between 3 and 5 a.m.", "between 11 a.m. and 1 p.m.". */
export function windowWords(installHour: number): string {
  const end = installHour + 2;
  const to = hourWords(end);
  if (installHour >= 1 && end < 12) return `between ${installHour} and ${to}`;
  if (installHour >= 13 && end < 24) return `between ${installHour - 12} and ${to}`;
  return `between ${hourWords(installHour)} and ${to}`;
}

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
