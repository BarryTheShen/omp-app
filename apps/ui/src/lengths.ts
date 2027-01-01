/** How long something took or goes on, as the person reads it; a tool's card says it in omp's own words. */

/** In a row or a figure: "<1m", "39m", "1h 5m", "2d 3h". */
export const shortLength = (ms: number): string => length(ms, "<1m", "", ["m", "h", "d"]);

/** In a sentence: "less than a minute", "39 min", "1 h 5 min", "2 d 3 h". */
export const longLength = (ms: number): string =>
  length(ms, "less than a minute", " ", ["min", "h", "d"]);

function length(
  ms: number,
  none: string,
  space: string,
  [min, hour, day]: readonly [string, string, string],
): string {
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const two = (whole: number, unit: string, rest: number, part: string): string =>
    `${whole}${space}${unit}${rest === 0 ? "" : ` ${rest}${space}${part}`}`;
  if (minutes < 1) return none;
  if (minutes < 60) return `${minutes}${space}${min}`;
  if (hours < 24) return two(hours, hour, minutes % 60, min);
  return two(Math.floor(hours / 24), day, hours % 24, hour);
}
